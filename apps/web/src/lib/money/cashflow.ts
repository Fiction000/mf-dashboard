import type { Budget, CashBufferEntry, DebitConfigEntry, IncomeEntry } from "./config";

export interface CashflowStartingBalance {
  amount: number;
  source: "manual" | "mf" | "none";
  asOf: string | null;
  note?: string;
  bankAccountId: number | null;
  bankAccountName?: string;
  mfBalance: number | null;
  mfUpdatedDate?: string;
  apiSuspended: boolean;
  manualBalance: number | null;
  manualBalanceAsOf?: string;
  manualBalanceNote?: string;
}

export interface CashflowIncomeItem extends IncomeEntry {
  index: number;
  key: string;
}

export interface CashflowDebitItem extends DebitConfigEntry {
  index: number;
  key: string;
}

export interface CashflowBufferItem extends CashBufferEntry {
  index: number;
  key: string;
}

export interface CashflowPageData {
  configured: boolean;
  isDemo: boolean;
  readOnly: boolean;
  today: string;
  defaultWindow: {
    startDate: string;
    endDate: string;
  };
  startingBalance: CashflowStartingBalance;
  incomes: CashflowIncomeItem[];
  debits: CashflowDebitItem[];
  cashBuffers: CashflowBufferItem[];
}

export interface CashflowTimelineRow {
  key: string;
  kind: "income" | "debit";
  id?: string;
  index: number;
  date: string;
  name: string;
  status: "confirmed" | "estimated";
  amount: number;
  pointOffset: number;
  effectiveAmount: number;
  delta: number;
  paid: boolean;
  projectedBalance: number;
  isNegative: boolean;
  note?: string;
}

export interface CashflowProjection {
  startDate: string;
  endDate: string;
  startingBalance: number;
  totalIncomes: number;
  incomeCount: number;
  totalDebits: number;
  unpaidDebitCount: number;
  paidDebitCount: number;
  totalPointOffsets: number;
  endingBalance: number;
  lowestBalance: number;
  lowestBalanceDate: string;
  status: "safe" | "warning";
  cashBuffersTotal: number;
  rows: CashflowTimelineRow[];
}

export interface CardSpendSuggestions {
  familyCardSpend?: number | null;
  saisonCardSpend?: number | null;
}

export interface GeneratedMonthTemplate {
  targetMonth: string;
  incomes: IncomeEntry[];
  debits: DebitConfigEntry[];
  skipped: string[];
  prefilled: {
    familyCardHalf: number | null;
    saisonCardSpend: number | null;
  };
}

export function getJstToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
}

export function getOffsetMonth(month: string, offsetMonths: number): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1 + offsetMonths, 1)).toISOString().slice(0, 7);
}

function getLastDayOfMonth(month: string): number {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 0)).getUTCDate();
}

export function getMonthRange(month: string): { startDate: string; endDate: string } {
  const lastDay = String(getLastDayOfMonth(month)).padStart(2, "0");
  return {
    startDate: `${month}-01`,
    endDate: `${month}-${lastDay}`,
  };
}

export function getDefaultCashflowWindow(
  today: string,
  balanceAsOf?: string | null,
): { startDate: string; endDate: string } {
  const [year, month] = today.split("-").map(Number);
  const endDate = new Date(Date.UTC(year, month, 10)).toISOString().slice(0, 10);
  const startDate = balanceAsOf && balanceAsOf <= endDate ? balanceAsOf : today;
  return { startDate, endDate };
}

export function getCardBillingWindows(targetMonth: string): {
  prevMonth: string;
  followingMonth: string;
  family: { startDate: string; endDate: string };
  saison: { startDate: string; endDate: string };
} {
  const prevMonth = getOffsetMonth(targetMonth, -1);
  const followingMonth = getOffsetMonth(targetMonth, 1);
  return {
    prevMonth,
    followingMonth,
    family: getMonthRange(prevMonth),
    saison: {
      startDate: `${prevMonth}-11`,
      endDate: `${targetMonth}-10`,
    },
  };
}

function makeItemKey(prefix: string, id: string | undefined, index: number): string {
  return id ? `${prefix}:${id}` : `${prefix}:idx:${index}`;
}

export function attachItemKeys(budget: Pick<Budget, "incomes" | "debits" | "cash_buffers">): {
  incomes: CashflowIncomeItem[];
  debits: CashflowDebitItem[];
  cashBuffers: CashflowBufferItem[];
} {
  return {
    incomes: budget.incomes.map((item, index) => ({
      ...item,
      index,
      key: makeItemKey("inc", item.id, index),
    })),
    debits: budget.debits.map((item, index) => ({
      ...item,
      index,
      key: makeItemKey("deb", item.id, index),
    })),
    cashBuffers: budget.cash_buffers.map((item, index) => ({
      ...item,
      index,
      key: makeItemKey("buf", item.id, index),
    })),
  };
}

export function resolveStartingBalance({
  budget,
  mfBank,
}: {
  budget: Pick<Budget, "bank_account" | "account_overrides">;
  mfBank?: {
    name?: string | null;
    totalAssets?: number | null;
    updated?: string | null;
  } | null;
}): CashflowStartingBalance {
  const bankAccountId = budget.bank_account ?? null;
  const override = bankAccountId
    ? budget.account_overrides.find((item) => item.account === bankAccountId)
    : undefined;
  const mfBalance = typeof mfBank?.totalAssets === "number" ? mfBank.totalAssets : null;
  const mfUpdatedDate = mfBank?.updated ? mfBank.updated.slice(0, 10) : undefined;
  const manualBalance = override?.manual_balance ?? null;
  const apiSuspended = Boolean(override?.api_suspended);

  if (manualBalance !== null) {
    return {
      amount: manualBalance,
      source: "manual",
      asOf: override?.manual_balance_as_of ?? null,
      note: override?.manual_balance_note,
      bankAccountId,
      bankAccountName: mfBank?.name ?? undefined,
      mfBalance,
      mfUpdatedDate,
      apiSuspended,
      manualBalance,
      manualBalanceAsOf: override?.manual_balance_as_of,
      manualBalanceNote: override?.manual_balance_note,
    };
  }

  if (mfBalance !== null) {
    return {
      amount: mfBalance,
      source: "mf",
      asOf: mfUpdatedDate ?? null,
      note: apiSuspended ? override?.reason : undefined,
      bankAccountId,
      bankAccountName: mfBank?.name ?? undefined,
      mfBalance,
      mfUpdatedDate,
      apiSuspended,
      manualBalance: null,
      manualBalanceAsOf: override?.manual_balance_as_of,
      manualBalanceNote: override?.manual_balance_note,
    };
  }

  return {
    amount: 0,
    source: "none",
    asOf: null,
    note: override?.reason,
    bankAccountId,
    bankAccountName: mfBank?.name ?? undefined,
    mfBalance: null,
    mfUpdatedDate,
    apiSuspended,
    manualBalance: null,
    manualBalanceAsOf: override?.manual_balance_as_of,
    manualBalanceNote: override?.manual_balance_note,
  };
}

export function calculateCashflowProjection({
  startingBalance,
  startDate,
  endDate,
  startingDate,
  incomes,
  debits,
  cashBuffers,
}: {
  startingBalance: number;
  startDate: string;
  endDate: string;
  startingDate?: string;
  incomes: CashflowIncomeItem[];
  debits: CashflowDebitItem[];
  cashBuffers: CashflowBufferItem[];
}): CashflowProjection {
  const inRange = (value: string) =>
    (!startDate || value >= startDate) && (!endDate || value <= endDate);

  type RawEvent = {
    key: string;
    kind: "income" | "debit";
    id?: string;
    index: number;
    date: string;
    name: string;
    status: "confirmed" | "estimated";
    amount: number;
    pointOffset: number;
    effectiveAmount: number;
    delta: number;
    paid: boolean;
    note?: string;
  };

  const events: RawEvent[] = [];

  for (const item of incomes) {
    if (!inRange(item.date)) continue;
    events.push({
      key: item.key,
      kind: "income",
      id: item.id,
      index: item.index,
      date: item.date,
      name: item.name,
      status: item.status,
      amount: item.amount,
      pointOffset: 0,
      effectiveAmount: item.amount,
      delta: item.amount,
      paid: false,
      note: item.note,
    });
  }

  for (const item of debits) {
    if (!inRange(item.date)) continue;
    const pointOffset = item.point_offset ?? 0;
    const effectiveAmount = Math.max(0, item.amount - pointOffset);
    const paid = Boolean(item.paid);
    events.push({
      key: item.key,
      kind: "debit",
      id: item.id,
      index: item.index,
      date: item.date,
      name: item.name,
      status: item.status ?? "confirmed",
      amount: item.amount,
      pointOffset,
      effectiveAmount,
      delta: paid ? 0 : -effectiveAmount,
      paid,
      note: item.note,
    });
  }

  // On the same date, order incomes before debits so same-day salary covers same-day debits.
  events.sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    if (a.kind !== b.kind) return a.kind === "income" ? -1 : 1;
    return a.index - b.index;
  });

  let running = startingBalance;
  let totalIncomes = 0;
  let incomeCount = 0;
  let totalDebits = 0;
  let unpaidDebitCount = 0;
  let paidDebitCount = 0;
  let totalPointOffsets = 0;
  let lowestBalance = startingBalance;
  let lowestBalanceDate = startingDate || startDate || events[0]?.date || "";

  const rows: CashflowTimelineRow[] = events.map((event) => {
    running += event.delta;
    if (event.kind === "income") {
      totalIncomes += event.amount;
      incomeCount += 1;
    } else if (event.paid) {
      paidDebitCount += 1;
    } else {
      totalDebits += event.effectiveAmount;
      unpaidDebitCount += 1;
      totalPointOffsets += event.pointOffset;
    }
    if (running < lowestBalance) {
      lowestBalance = running;
      lowestBalanceDate = event.date;
    }
    return {
      ...event,
      projectedBalance: running,
      isNegative: running < 0,
    };
  });

  const cashBuffersTotal = cashBuffers.reduce((sum, item) => sum + item.amount, 0);

  return {
    startDate,
    endDate,
    startingBalance,
    totalIncomes,
    incomeCount,
    totalDebits,
    unpaidDebitCount,
    paidDebitCount,
    totalPointOffsets,
    endingBalance: running,
    lowestBalance,
    lowestBalanceDate,
    status: lowestBalance >= 0 ? "safe" : "warning",
    cashBuffersTotal,
    rows,
  };
}

function normalizeEntryName(name: string): string {
  return name.normalize("NFKC").trim().toLowerCase();
}

function entryDedupKey(name: string, date: string): string {
  return `${normalizeEntryName(name)}::${date.slice(0, 7)}`;
}

function findLatestAmountByName(
  entries: Array<{ name: string; amount: number; date: string }>,
  targetName: string,
): number | null {
  const normalized = normalizeEntryName(targetName);
  const matches = entries
    .filter((item) => normalizeEntryName(item.name) === normalized)
    .sort((a, b) => a.date.localeCompare(b.date));
  return matches.at(-1)?.amount ?? null;
}

export function generateMonthTemplate({
  targetMonth,
  budget,
  cardSpends,
  createId,
}: {
  targetMonth: string;
  budget: Pick<Budget, "incomes" | "debits">;
  cardSpends?: CardSpendSuggestions;
  createId?: (prefix: string) => string;
}): GeneratedMonthTemplate {
  const { prevMonth, followingMonth } = getCardBillingWindows(targetMonth);
  const targetLastDay = getLastDayOfMonth(targetMonth);
  const prevLastDay = getLastDayOfMonth(prevMonth);
  const formatDay = (month: string, day: number) =>
    `${month}-${String(Math.min(day, getLastDayOfMonth(month))).padStart(2, "0")}`;

  let seq = 0;
  const nextId = (prefix: string) => {
    seq += 1;
    return createId ? createId(prefix) : `tpl-${prefix}-${targetMonth}-${seq}`;
  };

  const existingIncomeKeys = new Set(
    budget.incomes.map((item) => entryDedupKey(item.name, item.date)),
  );
  const existingDebitKeys = new Set(
    budget.debits.map((item) => entryDedupKey(item.name, item.date)),
  );

  const draftedIncomes: IncomeEntry[] = [];
  const draftedDebits: DebitConfigEntry[] = [];
  const skipped: string[] = [];

  const pushIncome = (entry: Omit<IncomeEntry, "id">, idPrefix: string) => {
    const key = entryDedupKey(entry.name, entry.date);
    if (existingIncomeKeys.has(key)) {
      skipped.push(`${entry.name} (${entry.date.slice(0, 7)})`);
      return;
    }
    existingIncomeKeys.add(key);
    draftedIncomes.push({
      id: nextId(idPrefix),
      ...entry,
    });
  };

  const pushDebit = (entry: Omit<DebitConfigEntry, "id">, idPrefix: string) => {
    const key = entryDedupKey(entry.name, entry.date);
    if (existingDebitKeys.has(key)) {
      skipped.push(`${entry.name} (${entry.date.slice(0, 7)})`);
      return;
    }
    existingDebitKeys.add(key);
    draftedDebits.push({
      id: nextId(idPrefix),
      ...entry,
    });
  };

  // 1. Salary on 25th
  const priorSalary = findLatestAmountByName(budget.incomes, "給与");
  pushIncome(
    {
      name: "給与",
      amount: priorSalary ?? 0,
      date: formatDay(targetMonth, 25),
      status: "estimated",
      note: priorSalary !== null ? "前月実績をもとに自動下書き" : "予定額を入力してください",
    },
    "inc-salary",
  );

  // 2. Rent / family settlement on 25th
  const familyCardSpend =
    typeof cardSpends?.familyCardSpend === "number" && cardSpends.familyCardSpend > 0
      ? cardSpends.familyCardSpend
      : null;
  const familyCardHalf = familyCardSpend !== null ? Math.ceil(familyCardSpend / 2) : null;
  const priorRent = findLatestAmountByName(budget.debits, "家賃・家族精算");
  pushDebit(
    {
      name: "家賃・家族精算",
      amount: familyCardHalf ?? priorRent ?? 0,
      date: formatDay(targetMonth, 25),
      status: "estimated",
      note:
        familyCardSpend !== null && familyCardHalf !== null
          ? `家族カード利用 ${familyCardSpend.toLocaleString("ja-JP")}円の半額切上げ目安（${prevMonth}）`
          : priorRent !== null
            ? "前月実績をもとに自動下書き"
            : "25日精算予定",
    },
    "deb-family",
  );

  // 3. Recurring loans / subscriptions / cards on 26th / 27th / month-end
  const priorRecurring = budget.debits.filter((item) => {
    if (!item.date.startsWith(prevMonth)) return false;
    const day = Number(item.date.slice(8, 10));
    const normalized = normalizeEntryName(item.name);
    if (normalized === normalizeEntryName("家賃・家族精算")) return false;
    if (normalized === normalizeEntryName("セゾンカード")) return false;
    return day === 26 || day === 27 || day >= 28;
  });

  const coveredSlots = new Set<"26" | "27" | "end">();
  for (const item of priorRecurring) {
    const priorDay = Number(item.date.slice(8, 10));
    let targetDay: number;
    if (priorDay === 26) {
      coveredSlots.add("26");
      targetDay = 26;
    } else if (priorDay === 27) {
      coveredSlots.add("27");
      targetDay = 27;
    } else {
      coveredSlots.add("end");
      targetDay = priorDay === prevLastDay ? targetLastDay : Math.min(priorDay, targetLastDay);
    }

    pushDebit(
      {
        name: item.name,
        amount: item.amount,
        date: formatDay(targetMonth, targetDay),
        status: "estimated",
        note: `前月（${prevMonth}）から自動下書き`,
      },
      "deb-rec",
    );
  }

  if (!coveredSlots.has("26")) {
    pushDebit(
      {
        name: "ローン返済",
        amount: findLatestAmountByName(budget.debits, "ローン返済") ?? 0,
        date: formatDay(targetMonth, 26),
        status: "estimated",
        note: "26日引き落とし予定",
      },
      "deb-26",
    );
  }

  if (!coveredSlots.has("27")) {
    pushDebit(
      {
        name: "クレジットカード・サブスク",
        amount: findLatestAmountByName(budget.debits, "クレジットカード・サブスク") ?? 0,
        date: formatDay(targetMonth, 27),
        status: "estimated",
        note: "27日引き落とし予定",
      },
      "deb-27",
    );
  }

  if (!coveredSlots.has("end")) {
    pushDebit(
      {
        name: "月末引き落とし",
        amount: findLatestAmountByName(budget.debits, "月末引き落とし") ?? 0,
        date: formatDay(targetMonth, targetLastDay),
        status: "estimated",
        note: "月末引き落とし予定",
      },
      "deb-end",
    );
  }

  // 4. Next-month 4th card debit (Saison card, account 771)
  const saisonCardSpend =
    typeof cardSpends?.saisonCardSpend === "number" && cardSpends.saisonCardSpend > 0
      ? cardSpends.saisonCardSpend
      : null;
  const priorSaison = findLatestAmountByName(budget.debits, "セゾンカード");
  pushDebit(
    {
      name: "セゾンカード",
      amount: saisonCardSpend ?? priorSaison ?? 0,
      date: `${followingMonth}-04`,
      status: "estimated",
      note:
        saisonCardSpend !== null
          ? `セゾンカード利用額目安（${prevMonth}-11〜${targetMonth}-10）`
          : priorSaison !== null
            ? "前月実績をもとに自動下書き"
            : "翌月4日引き落とし予定",
    },
    "deb-saison",
  );

  return {
    targetMonth,
    incomes: draftedIncomes,
    debits: draftedDebits,
    skipped,
    prefilled: {
      familyCardHalf,
      saisonCardSpend,
    },
  };
}

export function createDemoCashflowData(today: string = getJstToday()): CashflowPageData {
  const month = today.slice(0, 7);
  const nextMonth = getOffsetMonth(month, 1);
  const lastDay = String(getLastDayOfMonth(month)).padStart(2, "0");
  const defaultWindow = getDefaultCashflowWindow(today, today);

  const incomes: CashflowIncomeItem[] = [
    {
      id: "demo-inc-1",
      key: "inc:demo-inc-1",
      index: 0,
      name: "給与",
      amount: 280000,
      date: `${month}-25`,
      status: "estimated",
      note: "デモ用の見込み給与",
    },
  ];

  const debits: CashflowDebitItem[] = [
    {
      id: "demo-deb-1",
      key: "deb:demo-deb-1",
      index: 0,
      name: "家賃・家族精算",
      amount: 115000,
      date: `${month}-25`,
      status: "confirmed",
      note: "固定費＋家族カード精算",
    },
    {
      id: "demo-deb-2",
      key: "deb:demo-deb-2",
      index: 1,
      name: "ローン返済",
      amount: 25000,
      date: `${month}-26`,
      status: "confirmed",
    },
    {
      id: "demo-deb-3",
      key: "deb:demo-deb-3",
      index: 2,
      name: "カード A",
      amount: 64000,
      date: `${month}-27`,
      status: "estimated",
      point_offset: 4000,
      note: "ポイント充当見込み",
    },
    {
      id: "demo-deb-4",
      key: "deb:demo-deb-4",
      index: 3,
      name: "月末固定費・サブスク",
      amount: 18500,
      date: `${month}-${lastDay}`,
      status: "estimated",
    },
    {
      id: "demo-deb-5",
      key: "deb:demo-deb-5",
      index: 4,
      name: "セゾンカード",
      amount: 32000,
      date: `${nextMonth}-04`,
      status: "estimated",
      note: "翌月4日引き落とし見込み",
    },
  ];

  const cashBuffers: CashflowBufferItem[] = [
    {
      id: "demo-buf-1",
      key: "buf:demo-buf-1",
      index: 0,
      name: "電子マネー残高 A",
      amount: 18500,
      as_of: today,
      note: "日常決済用（銀行残高とは別枠）",
    },
    {
      id: "demo-buf-2",
      key: "buf:demo-buf-2",
      index: 1,
      name: "予備現金",
      amount: 20000,
      as_of: today,
    },
  ];

  return {
    configured: true,
    isDemo: true,
    readOnly: true,
    today,
    defaultWindow,
    startingBalance: {
      amount: 95000,
      source: "manual",
      asOf: today,
      note: "デモ用の銀行口座残高",
      bankAccountId: 1,
      bankAccountName: "銀行口座 A",
      mfBalance: 92000,
      mfUpdatedDate: today,
      apiSuspended: false,
      manualBalance: 95000,
      manualBalanceAsOf: today,
      manualBalanceNote: "デモ用の銀行口座残高",
    },
    incomes,
    debits,
    cashBuffers,
  };
}
