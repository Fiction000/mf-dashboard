import { isEffectiveTransfer, isTransferCategory } from "@mf-dashboard/meta/categories";
import type { z } from "zod";
import type { Budget, loansSchema, subscriptionsSchema, TransactionAdjustment } from "./config";
import { monthlyReport } from "./config";

export type Purchase = { date: string; merchant: string; amount: number };
export type Transaction = Purchase & {
  mfId?: string;
  accountId: number | null;
  type: string;
  isTransfer: boolean;
  excluded: boolean;
  category?: string | null;
  subCategory?: string | null;
  tags: string;
};
export type Status = {
  id: number;
  name?: string | null;
  status: string | null;
  updated: string | null;
  totalAssets?: number | null;
  errorMessage?: string | null;
};
export type Statement = Purchase & {
  method: string;
  terms: string;
  due: string;
  payment: number | null;
  future: number | null;
};
export type AdjustedItem = {
  date: string;
  label: string;
  merchant: string;
  amount: number;
};
export type BalanceEntry = {
  name: string;
  amount: number;
  as_of: string;
  priority?: number;
  apr?: number;
  category?: "priority" | "separate";
  note?: string;
};
export type DebitEntry = {
  id?: string;
  name: string;
  amount: number;
  date: string;
  status?: "confirmed" | "estimated";
  paid?: boolean;
  point_offset?: number;
  note?: string;
};
type Loans = z.infer<typeof loansSchema>;
type Register = z.infer<typeof subscriptionsSchema>;

const patterns = {
  digital:
    /openai|chatgpt|anthropic|claude|google.*(?:ai|one|gemini|cloud|goog)|tutanota|starlink|kobo|readwise|grok|x\.ai|x corp|x dev|midjourney|cloudflare|envato|adobe|openrouter|cursor|elevenlabs|github|vercel|figma|notion|superdesign|perplexity|replicate|canva|copilot|linear\.app|runway|replit/i,
  amazon: /amazon|アマゾン|amzn/i,
  convenience:
    /セブン[・\s-]*イレブン|ファミリーマート|ファミマ|ローソン|ミニストップ|デイリーヤマザキ|7-eleven|familymart|lawson/i,
  apple: /apple[.\s/]*(?:com|services|bill|itunes)|itunes|アップルサービス|apple サービス/i,
  grocery:
    /スーパー|生協|ヨークベニマル|ヨークマート|明治屋|トモズ|ドラッグ|イオン|まいばすけっと|マルエツ|西友|サミット|ライフストア|オーケー|ウエルシア|ウェルシア|マツモトキヨシ|スギ薬局|ツルハ|ココカラファイン|クリエイトエス|イトーヨーカドー|マックスバリュ|薬局|aeon/i,
};
function sum(rows: Purchase[]) {
  return rows.reduce((n, row) => n + row.amount, 0);
}
function latest(rows: Purchase[]) {
  return (
    rows
      .map((row) => row.date)
      .sort()
      .at(-1) ?? null
  );
}
function days(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86400000;
}
function matches(text: string, words: string[]) {
  const key = text.normalize("NFKC").toLowerCase();
  return words.some((word) => key.includes(word.normalize("NFKC").toLowerCase()));
}
function matchesAdjustment(tx: Transaction, rule: TransactionAdjustment) {
  if (rule.mf_id !== undefined && tx.mfId !== rule.mf_id) return false;
  if (rule.account !== undefined && tx.accountId !== rule.account) return false;
  if (rule.date !== undefined && tx.date !== rule.date) return false;
  if (rule.amount !== undefined && tx.amount !== rule.amount) return false;
  if (rule.merchant !== undefined && !matches(tx.merchant, [rule.merchant])) return false;
  return true;
}
function isPayPayInstallmentName(name: string) {
  return name === "PayPay分割" || name === "PayPay分割繰越";
}

export function cardExpenses(rows: Transaction[]) {
  // Card limits count purchases only. Both raw transfers and transactions categorized as 振替 are excluded.
  return rows.filter((row) => !isEffectiveTransfer(row) && !row.excluded && row.type === "expense");
}

export function renewals(register: Register | null, today: string) {
  if (!register) return null;
  return register.items
    .flatMap((item) => {
      const dates = [item.next_renewal, item.nearest_due, item.access_until]
        .filter(
          (d): d is string => !!d && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)),
        )
        .sort();
      const date = dates.find((d) => d >= today) ?? dates.at(-1);
      const remaining = date ? days(today, date) : null;
      const unresolved =
        item.status_group === "要確認" ||
        item.decision === "未判断" ||
        /要確認|未解決|未対応/.test(item.action ?? "") ||
        (!item.decision && !!item.action && !/完了|不要|解決済/.test(item.action));
      if (!unresolved && (remaining === null || remaining < 0 || remaining > 30)) return [];
      return [
        {
          service: item.service,
          price: item.price_evidence,
          source: item.payment_sources?.join("・"),
          date,
          unresolved,
          soon: remaining !== null && remaining >= 0 && remaining <= 7,
          action: item.action,
        },
      ];
    })
    .sort(
      (a, b) => Number(b.soon) - Number(a.soon) || (a.date ?? "z").localeCompare(b.date ?? "z"),
    );
}

function commitments(
  today: string,
  budget: Budget,
  loans: Loans | null,
  statements: Statement[] | null,
) {
  const [year, month] = today.split("-").map(Number);
  const start = today.slice(0, 7);
  const end = new Date(Date.UTC(year, month, 0));
  const lastDay = end.getUTCDate();
  const monthEnd = end.toISOString().slice(0, 10);
  const nextMonthKey = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
  const inWindow = (date: string) => date >= today && date >= start + "-25" && date <= monthEnd;
  const declaredNames = new Set(
    budget.debits.filter((d) => d.date.startsWith(start)).map((d) => d.name),
  );
  const due: DebitEntry[] = budget.debits.filter((row) => inWindow(row.date));
  const nextMonthDue: DebitEntry[] = budget.debits
    .filter((row) => row.date.startsWith(nextMonthKey))
    .sort((a, b) => a.date.localeCompare(b.date));
  const balances: BalanceEntry[] = [...budget.balances];
  for (const item of loans?.items ?? []) {
    if (!balances.some((b) => b.name === item.name))
      balances.push({ name: item.name, amount: item.balance, as_of: loans!.reported_on });
    if (declaredNames.has(item.name)) continue;
    const date = start + "-" + String(Math.min(item.due_day, lastDay)).padStart(2, "0");
    if (inWindow(date) && !due.some((d) => d.name === item.name))
      due.push({ date, amount: item.minimum_payment, name: item.name });
  }
  const paypay = loans?.paypay_balances;
  if (paypay) {
    const totals = new Map<string, number>();
    for (const item of paypay.items) {
      const name =
        item.kind === "revolving"
          ? "PayPayリボ"
          : item.kind === "installment"
            ? "PayPay分割"
            : item.name;
      totals.set(name, (totals.get(name) ?? 0) + item.balance);
    }
    for (const [name, amount] of totals) {
      const exists =
        name === "PayPay分割"
          ? balances.some((b) => isPayPayInstallmentName(b.name))
          : balances.some((b) => b.name === name);
      if (!exists) balances.push({ name, amount, as_of: paypay.reported_on });
    }
  }
  const latestDue = statements
    ?.map((r) => r.due)
    .sort()
    .at(-1);
  const installment = statements?.filter(
    (s) => s.due === latestDue && s.method === "installment" && s.future !== null,
  );
  if (latestDue && installment?.length) {
    const existing = balances.find((b) => isPayPayInstallmentName(b.name));
    const as_of = latestDue.slice(0, 7);
    if (!existing || existing.as_of.slice(0, 7) < as_of) {
      if (existing) balances.splice(balances.indexOf(existing), 1);
      balances.push({
        name: "PayPay分割",
        amount: installment.reduce((n, row) => n + (row.future ?? 0), 0),
        as_of,
      });
    }
  }
  const orderedBalances = balances
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const sepA = a.entry.category === "separate" ? 1 : 0;
      const sepB = b.entry.category === "separate" ? 1 : 0;
      if (sepA !== sepB) return sepA - sepB;
      const prioA = a.entry.priority ?? Number.POSITIVE_INFINITY;
      const prioB = b.entry.priority ?? Number.POSITIVE_INFINITY;
      if (prioA !== prioB) return prioA - prioB;
      return a.index - b.index;
    })
    .map(({ entry }) => entry);

  const bills = statements?.filter((s) => inWindow(s.due)) ?? [];
  for (const date of new Set(bills.map((s) => s.due))) {
    const known = bills.filter((s) => s.due === date && s.payment !== null);
    if (
      known.length &&
      !declaredNames.has("PayPay") &&
      !due.some((d) => d.name === "PayPay" && d.date === date)
    )
      due.push({
        date,
        name: "PayPay",
        amount: known.reduce((n, row) => n + (row.payment ?? 0), 0),
      });
  }
  due.sort((a, b) => a.date.localeCompare(b.date));
  const date = due[0]?.date ?? (today > start + "-25" ? today : start + "-25");
  const totalDebt = orderedBalances.reduce((n, b) => n + b.amount, 0);
  const separateDebt = orderedBalances
    .filter((b) => b.category === "separate")
    .reduce((n, b) => n + b.amount, 0);
  return {
    due,
    date,
    days: days(today, date),
    total: due.length ? due.reduce((n, d) => n + d.amount, 0) : null,
    nextMonth: {
      month: nextMonthKey,
      due: nextMonthDue,
      total: nextMonthDue.length ? nextMonthDue.reduce((n, d) => n + d.amount, 0) : null,
    },
    balances: orderedBalances,
    debtTotals: {
      total: totalDebt,
      priority: totalDebt - separateDebt,
      separate: separateDebt,
    },
    unknown: bills.filter((s) => s.payment === null).length,
    hasBill: bills.length > 0,
    loanDate: loans?.reported_on,
  };
}

export function summarize({
  budget,
  transactions,
  statuses,
  statements,
  report,
  register,
  loans,
  now,
}: {
  budget: Budget;
  transactions: Transaction[];
  statuses: Status[];
  statements: Statement[] | null;
  report: unknown;
  register: Register | null;
  loans: Loans | null;
  now: Date;
}) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
  const month = today.slice(0, 7);
  const [year, m, day] = today.split("-").map(Number);
  const remainingDays = new Date(Date.UTC(year, m, 0)).getUTCDate() - day + 1;
  const previous = new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 7);
  const { family, personal } = budget;
  const excludeRules = budget.transaction_adjustments.filter((r) => r.action === "exclude");
  const specialRules = budget.transaction_adjustments.filter((r) => r.action === "special");

  const transferExcludedItems: AdjustedItem[] = transactions
    .filter(
      (t) =>
        t.date <= today &&
        t.date.startsWith(month) &&
        t.type === "expense" &&
        !t.excluded &&
        !t.isTransfer &&
        isTransferCategory(t.category),
    )
    .map((t) => ({
      date: t.date,
      label: t.subCategory?.trim() || "振替",
      merchant: t.merchant,
      amount: t.amount,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const rawCards = cardExpenses(transactions).filter(
    (t) => t.date <= today && (t.accountId === family.account || t.accountId === personal.account),
  );
  const cards: Transaction[] = [];
  const familyExcluded: AdjustedItem[] = [];
  const personalExcluded: AdjustedItem[] = [];
  for (const t of rawCards) {
    const excludeRule = excludeRules.find((rule) => matchesAdjustment(t, rule));
    if (excludeRule) {
      if (t.date.startsWith(month)) {
        const entry: AdjustedItem = {
          date: t.date,
          label: excludeRule.label,
          merchant: t.merchant,
          amount: t.amount,
        };
        if (t.accountId === family.account) familyExcluded.push(entry);
        else if (t.accountId === personal.account) personalExcluded.push(entry);
      }
      continue;
    }
    cards.push(t);
  }

  const rawCurrent = rawCards.filter((t) => t.date.startsWith(month));
  const rawHousehold = rawCurrent.filter((t) => t.accountId === family.account);
  const rawIndividual = rawCurrent.filter((t) => t.accountId === personal.account);

  const current = cards.filter((t) => t.date.startsWith(month));
  const household = current.filter((t) => t.accountId === family.account);
  const individual = current.filter((t) => t.accountId === personal.account);

  const special: Transaction[] = [];
  const specialItems: AdjustedItem[] = [];
  for (const t of household) {
    const specialRule = specialRules.find((rule) => matchesAdjustment(t, rule));
    const tagMatched =
      matches(t.tags + " " + t.merchant, family.special_tags) ||
      (t.amount >= family.special_threshold &&
        matches(t.tags + " " + t.merchant, family.large_purchase_tags));
    if (specialRule || tagMatched) {
      special.push(t);
      specialItems.push({
        date: t.date,
        label: specialRule?.label ?? t.merchant,
        merchant: t.merchant,
        amount: t.amount,
      });
    }
  }
  specialItems.sort((a, b) => a.date.localeCompare(b.date));

  const posted = individual.some((t) => matches(t.merchant + " " + t.tags, personal.keywords));
  const status = (id: number) => statuses.find((s) => s.id === id);
  const available = (id: number, rows: Transaction[]) =>
    rows.length > 0 || (status(id)?.status === "ok" && status(id)?.updated?.startsWith(month));
  const ordinary = available(family.account, rawHousehold) ? sum(household) - sum(special) : null;
  const balance = ordinary === null ? null : family.cap - ordinary - family.buffer;
  const spent = available(personal.account, rawIndividual) ? sum(individual) : null;
  const active = (statements ?? []).filter((s) => s.date <= today);
  const purchases = active.filter(
    (s) => s.method !== "installment" || /(?:^|\D)1\s*\//.test(s.terms.normalize("NFKC")),
  );
  const pay = purchases.filter((s) => s.date.startsWith(month));
  const coverage = latest(active);
  const actual = pay.length ? sum(pay.filter((s) => s.method === "one_time")) : null;
  const override = monthlyReport(report, month);
  const useReport =
    override &&
    override.as_of_date <= today &&
    (!coverage || override.as_of_date >= coverage) &&
    (actual === null || override.reported_amount >= actual);
  const paySpent = useReport ? override.reported_amount : actual;
  const observed = pay.filter((s) => s.method === "installment" || s.method === "revolving").length;
  const missingTerms = active.some(
    (s) => s.date.startsWith(month) && s.method === "installment" && !s.terms.trim(),
  );
  const declared = budget.additions.find((a) => a.month === month)?.count;
  const bank = budget.bank_account ? status(budget.bank_account) : undefined;
  const bankOverride = budget.bank_account
    ? budget.account_overrides.find((o) => o.account === budget.bank_account)
    : undefined;
  const updated = bank?.updated?.replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)$/, "$1+09:00");
  const updatedAt = Date.parse(updated ?? "");
  const hasUpdate = Number.isFinite(updatedAt);
  const bankSuspended = Boolean(bankOverride?.api_suspended);
  const urgent =
    !bankSuspended &&
    bank?.status === "error" &&
    (!hasUpdate || now.getTime() - updatedAt > 48 * 3600000);
  const mfBankBalance = typeof bank?.totalAssets === "number" ? bank.totalAssets : null;
  const manualBankBalance = bankOverride?.manual_balance ?? null;
  const bankInfo = budget.bank_account
    ? {
        accountId: budget.bank_account,
        name: bank?.name ?? undefined,
        mfStatus: bank?.status ?? null,
        mfBalance: mfBankBalance,
        mfUpdatedDate: hasUpdate ? updated?.slice(0, 10) : undefined,
        apiSuspended: bankSuspended,
        suspendedSince: bankOverride?.suspended_since,
        reason: bankOverride?.reason,
        manualBalance: manualBankBalance,
        manualBalanceAsOf: bankOverride?.manual_balance_as_of,
        manualBalanceNote: bankOverride?.manual_balance_note,
        effectiveBalance:
          manualBankBalance !== null ? manualBankBalance : bankSuspended ? null : mfBankBalance,
      }
    : null;
  const apiSuspendedCount = budget.account_overrides.filter((o) => o.api_suspended).length;

  const all: Purchase[] = [...cards, ...purchases];
  const clusters = (Object.keys(patterns) as Array<keyof typeof patterns>).map((key) => {
    const rows = all.filter((t) => patterns[key].test(t.merchant.normalize("NFKC")));
    const group = rows.filter((t) => t.date.startsWith(month));
    return {
      key,
      cap: budget.clusters[key],
      amount: sum(group),
      count: group.length,
      previous: sum(rows.filter((t) => t.date.startsWith(previous))),
    };
  });

  const commitmentSummary = commitments(today, budget, loans, statements);
  const defenseFund = budget.defense_fund
    ? (() => {
        const target = budget.defense_fund.target;
        const derived =
          manualBankBalance !== null
            ? Math.max(0, manualBankBalance - (commitmentSummary.total ?? 0))
            : null;
        const currentAmount = budget.defense_fund.current ?? derived;
        return {
          target,
          current: currentAmount,
          remaining: currentAmount === null ? null : Math.max(0, target - currentAmount),
          progressPct:
            currentAmount === null
              ? null
              : target === 0
                ? 100
                : Math.min(100, Math.round((currentAmount / target) * 100)),
          asOf: budget.defense_fund.as_of ?? bankOverride?.manual_balance_as_of,
          note:
            budget.defense_fund.note ??
            (budget.defense_fund.current === undefined && manualBankBalance !== null
              ? "手動残高から今月引落予定を控除した目安"
              : undefined),
        };
      })()
    : null;

  return {
    today,
    remainingDays,
    errors: statuses.filter((s) => s.status === "error").length,
    apiSuspendedCount,
    missing:
      statuses.filter((s) => !s.status || !["ok", "error"].includes(s.status)).length +
      [family.account, personal.account, budget.bank_account].filter((id) => id && !status(id))
        .length,
    urgent,
    bankDate: hasUpdate ? updated?.slice(0, 10) : undefined,
    bank: bankInfo,
    payWeek: day >= 20,
    family: {
      cap: family.cap,
      buffer: family.buffer,
      ordinary,
      special: ordinary === null ? null : sum(special),
      specialItems,
      excludedTotal: sum(familyExcluded),
      excludedItems: familyExcluded,
      balance,
      coverage: latest(rawHousehold),
    },
    personal: {
      cap: personal.cap,
      spent,
      posted,
      insurance: personal.insurance,
      excludedTotal: sum(personalExcluded),
      excludedItems: personalExcluded,
      balance: spent === null ? null : personal.cap - spent - (posted ? 0 : personal.insurance),
      coverage: latest(rawIndividual),
    },
    pay: {
      cap: budget.paypay_cap,
      spent: paySpent,
      balance: paySpent === null ? null : budget.paypay_cap - paySpent,
      reported: useReport ? override.as_of_date : undefined,
      coverage,
      lag: coverage ? days(coverage, today) : null,
      partial: !pay.length,
      // Both sources describe the same month-to-date additions.
      additions: Math.max(observed, declared ?? 0),
      confirmed: !!pay.length && declared !== undefined && !missingTerms,
    },
    clusters,
    visits: budget.clusters.visits,
    subscriptions: renewals(register, today),
    commitments: commitmentSummary,
    defenseFund,
    transferExcluded: {
      total: sum(transferExcludedItems),
      count: transferExcludedItems.length,
      items: transferExcludedItems,
    },
  };
}
