import { expect, it } from "vitest";
import { budgetSchema, markdownBudget, monthlyReport } from "./config";
import { cardExpenses, renewals, summarize, type Transaction, type Statement } from "./summary";

const md = `## 確定済みの月予算
| 家族カード（MF口座81）日常枠 | **9,999円** | 旅行・家電など2万円超、未反映バッファ（約350円） |
| メルカード（MF口座82） | **8,888円** | 保険 455円を予約控除 |
| PayPay 一括利用 | 7,777円 |
| 横断 AI・SaaS | 3,333円 |
| コンビニ目標 | 月4回・555円以下 |
## 履歴
| メルカード | 1円 |`;
const budget = budgetSchema.parse({ ...markdownBudget(md), bank_account: 83 });
const date = "2025-01-20";
const tx: Transaction = {
  accountId: 81,
  merchant: "ＡＭＡＺＯＮ",
  type: "expense",
  date,
  amount: 111,
  excluded: false,
  tags: "",
  isTransfer: false,
};
const statement: Statement = {
  date,
  merchant: "Amazon",
  amount: 123,
  terms: "1回",
  method: "one_time",
  payment: 123,
  due: "2025-01-28",
  future: null,
};
const input: Parameters<typeof summarize>[0] = {
  budget,
  now: new Date(date + "T12:00:00+09:00"),
  register: null,
  loans: null,
  report: null,
  transactions: [tx],
  statements: null,
  statuses: [
    { id: 81, status: "ok", updated: date },
    { id: 82, status: "ok", updated: date },
    { id: 83, status: "error", updated: "2025-01-18T12:00:00" },
  ],
};
const report = {
  schema_version: 1,
  month: "2025-01",
  reported_amount: 321,
  reported_at: "2025-01-20T10:00:00+09:00",
  as_of_date: date,
  source: "heimdal_user_report",
  note: "",
};

it("reads confirmed caps, skips historical text and rejects incomplete markdown", () => {
  expect(budget.family).toMatchObject({
    account: 81,
    cap: 9999,
    buffer: 350,
    special_threshold: 20001,
  });
  expect(budget.personal).toMatchObject({ account: 82, cap: 8888, insurance: 455 });
  expect(budget.clusters).toEqual({ digital: 3333, convenience: 555, visits: 4 });
  expect(markdownBudget(md.replace("455", "未設定"))).toBeNull();
});

it("excludes mirrored and standalone settlements without hiding normal purchases", () => {
  const transfer = {
    ...tx,
    type: "transfer",
    isTransfer: true,
    accountId: 84,
    transferTargetAccountId: 81,
  };
  expect(
    cardExpenses([tx, transfer, { ...transfer, amount: 444 }, { ...tx, excluded: true }]),
  ).toEqual([tx]);
});
it("requires a special tag or a marked large purchase, retains negative balances", () => {
  const transactions = [
    tx,
    { ...tx, tags: "特別費" },
    { ...tx, tags: "旅行", amount: 20000 },
    { ...tx, tags: "家電", amount: 20001 },
    { ...tx, amount: 20002 },
  ];
  expect(summarize({ ...input, transactions }).family).toMatchObject({
    ordinary: 40113,
    special: 20112,
    balance: -30464,
  });
});
it("reserves once from day one until the insurance posts", () => {
  const old = { ...tx, accountId: 82, date: "2024-12-31", merchant: "保険", amount: 455 };
  const a = summarize({ ...input, transactions: [old], now: new Date("2024-12-31T15:00:00Z") });
  expect(a.remainingDays).toBe(31);
  expect(a.personal).toMatchObject({ posted: false, balance: 8433 });
  expect(summarize({ ...input, transactions: [old, { ...old, date }] }).personal).toMatchObject({
    posted: true,
    balance: 8433,
  });
});
it("computes current and prior months across cards and counts only first installments", () => {
  const statements = [
    statement,
    { ...statement, method: "installment", terms: "均等 1／3" },
    { ...statement, method: "installment", terms: "均等 11／12" },
  ];
  const result = summarize({
    ...input,
    transactions: [tx, { ...tx, accountId: 82 }, { ...tx, date: "2024-12-31" }],
    statements,
  });
  expect(result.clusters.find((c) => c.key === "amazon")).toMatchObject({
    amount: 468,
    count: 4,
    previous: 111,
  });
  expect(result.pay).toMatchObject({ spent: 123, additions: 1 });
  expect(result.commitments).toMatchObject({ total: 369, days: 8 });
});
it("keeps stale coverage visible and never allocates missing amounts as zero", () => {
  const snapshot = {
    ...input,
    transactions: [],
    statuses: [],
    statements: [{ ...statement, date: "2024-12-31" }],
  };
  expect(summarize(snapshot)).toMatchObject({
    missing: 3,
    family: { balance: null },
    personal: { balance: null },
    pay: { partial: true, spent: null, lag: 20 },
  });
  expect(summarize({ ...snapshot, report }).pay).toMatchObject({
    partial: true,
    spent: 321,
    reported: date,
    lag: 20,
  });
  expect(summarize({ ...input, report: { ...report, reported_amount: 0 } }).pay.spent).toBe(0);
});
it.each([-1, NaN, Infinity, "0", null])("ignores invalid reports (%s)", (amount) => {
  expect(monthlyReport({ ...report, reported_amount: amount }, "2025-01")).toBeNull();
});
it("ignores a valid previous report on month rollover", () => {
  expect(monthlyReport(report, "2025-02")).toBeNull();
  expect(summarize({ ...input, now: new Date("2025-01-31T14:59:59Z") }).remainingDays).toBe(1);
});
it("warns only after 48 hours, interpreting offsetless MF timestamps in JST", () => {
  expect(summarize(input).urgent).toBe(false);
  expect(summarize({ ...input, now: new Date(input.now.getTime() + 1) })).toMatchObject({
    urgent: true,
    payWeek: true,
    errors: 1,
  });
});
it.each([null, "", "invalid"])("warns on a bank error with unknown last update %s", (updated) => {
  const bank = { id: 83, status: "error", updated };
  expect(summarize({ ...input, statuses: [bank] })).toMatchObject({
    urgent: true,
    bankDate: undefined,
  });
  expect(summarize({ ...input, statuses: [{ ...bank, status: "ok" }] }).urgent).toBe(false);
});

it("includes days 0 to 30 and unresolved items, with urgency through day 7", () => {
  const base = { service: "Service", status_group: "契約中" };
  const rows = renewals(
    {
      items: [
        { ...base, nearest_due: date },
        { ...base, next_renewal: "2025-01-27" },
        { ...base, access_until: "2025-02-19" },
        { ...base, next_renewal: "2025-02-20" },
        { ...base, action: "確認する" },
        { ...base, status_group: "要確認" },
      ],
    },
    date,
  );
  expect(rows).toHaveLength(5);
  expect(
    renewals({ items: [{ ...base, decision: "継続", action: "請求額は要確認" }] }, date),
  ).toHaveLength(1);
  expect(rows?.filter((r) => r.soon)).toHaveLength(2);
  expect(rows?.filter((r) => r.unresolved)).toHaveLength(2);
});
it("prefers declared balances and scheduled amounts to old estimates", () => {
  const loans = {
    reported_on: "2024-12-01",
    items: [{ name: "A", balance: 345, minimum_payment: 34, due_day: 26 }],
  };
  const result = summarize({
    ...input,
    loans,
    budget: {
      ...budget,
      balances: [{ name: "A", amount: 99, as_of: date }],
      debits: [{ name: "A", amount: 32, date: "2025-01-25" }],
    },
  });
  expect(result.commitments).toMatchObject({
    days: 5,
    total: 32,
    balances: [{ name: "A", amount: 99 }],
  });
});

it.each([
  ["2025-01-25", null],
  ["2024-12-25", 157],
] as const)(
  "only this month's declarations suppress later loan and PayPay estimates (%s)",
  (paid, total) => {
    const result = summarize({
      ...input,
      now: new Date("2025-01-26T00:00:00+09:00"),
      budget: {
        ...budget,
        debits: ["A", "PayPay"].map((name) => ({ name, amount: 32, date: paid })),
      },
      loans: {
        reported_on: date,
        items: [{ name: "A", balance: 345, minimum_payment: 34, due_day: 26 }],
      },
      statements: [{ ...statement, due: "2025-01-26" }],
    });
    expect(result.commitments.total).toBe(total);
    expect(result.commitments.due.map((row) => row.name)).toEqual(
      total === null ? [] : ["A", "PayPay"],
    );
  },
);

it.each([
  [date, false],
  ["2024-12-31", true],
] as const)("checks for missing installment terms in the current month (%s)", (used, confirmed) => {
  const result = summarize({
    ...input,
    budget: { ...budget, additions: [{ month: "2025-01", count: 0 }] },
    statements: [statement, { ...statement, date: used, method: "installment", terms: "" }],
  });
  expect(result.pay).toMatchObject({ additions: 0, confirmed });
});

it.each([
  ["2025-01-10", 321, 5000, undefined],
  ["2025-01-10", 5100, 5000, undefined],
  [date, 321, 5000, undefined],
  [date, 5000, 5000, date],
  [date, 5100, 5100, date],
  ["2025-01-21", 321, 5000, undefined],
  ["2025-01-21", 5100, 5100, "2025-01-21"],
  ["2025-01-22", 5100, 5000, undefined],
] as const)(
  "compares report as of %s for %i with actual purchases",
  (as_of_date, reported_amount, spent, reported) => {
    const result = summarize({
      ...input,
      now: new Date("2025-01-21T12:00:00+09:00"),
      statements: [
        { ...statement, amount: 3000 },
        { ...statement, date: "2025-01-09", amount: 2000 },
      ],
      report: { ...report, as_of_date, reported_amount },
    });
    expect(result.pay).toMatchObject({
      spent,
      balance: budget.paypay_cap - spent,
      reported,
      coverage: date,
    });
  },
);

it.each([
  [1, 2],
  [3, 3],
])("does not count %i declared additions twice", (count, expected) => {
  const result = summarize({
    ...input,
    statements: [
      { ...statement, method: "revolving" },
      { ...statement, method: "installment", terms: "1/3" },
    ],
    budget: { ...budget, additions: [{ month: "2025-01", count }] },
  });
  expect(result.pay.additions).toBe(expected);
});

it("aggregates PayPay balances by type or original name before applying declared totals", () => {
  const loans = {
    reported_on: date,
    items: [],
    paypay_balances: {
      reported_on: date,
      items: [
        { kind: "revolving", name: "A", balance: 12 },
        { kind: "revolving", name: "B", balance: 21 },
        { kind: "installment", name: "C", balance: 34 },
        { kind: "installment", name: "D", balance: 43 },
        { kind: "other", name: "E", balance: 56 },
        { kind: "other", name: "E", balance: 65 },
        { kind: "other", name: "F", balance: 78 },
      ],
    },
  };
  const totals = [
    { name: "PayPayリボ", amount: 33, as_of: date },
    { name: "PayPay分割", amount: 77, as_of: date },
    { name: "E", amount: 121, as_of: date },
    { name: "F", amount: 78, as_of: date },
  ];
  expect(summarize({ ...input, loans }).commitments.balances).toEqual(totals);
  const declared = { name: "PayPayリボ", amount: 98, as_of: "2025-01-21" };
  expect(
    summarize({ ...input, loans, budget: { ...budget, balances: [declared] } }).commitments
      .balances,
  ).toEqual([declared, ...totals.slice(1)]);
});

it("includes debits from the 25th through month end across sources and skips past dates", () => {
  const snapshot = {
    ...input,
    budget: {
      ...budget,
      debits: ["2025-01-24", "2025-01-25", "2025-01-29", "2025-02-25"].map((date) => ({
        date,
        name: date,
        amount: 11,
      })),
    },
    statements: [{ ...statement, due: "2025-01-30", payment: 22 }],
    loans: {
      reported_on: date,
      items: [{ name: "A", balance: 99, minimum_payment: 33, due_day: 31 }],
    },
  };
  expect(summarize(snapshot).commitments).toMatchObject({ date: "2025-01-25", total: 77 });
  expect(
    summarize({ ...snapshot, now: new Date("2025-01-29T00:00:00+09:00") }).commitments,
  ).toMatchObject({ date: "2025-01-29", total: 66 });
  expect(
    summarize({ ...snapshot, now: new Date("2025-01-31T23:59:59+09:00") }).commitments,
  ).toMatchObject({ date: "2025-01-31", total: 33, days: 0 });
});

it.each([
  ["2024-02-20", 29],
  ["2025-02-20", 28],
  ["2025-04-20", 30],
] as const)("moves payments beyond the end of the month to its last day for %s", (today, last) => {
  const items = [last, 31].map((due_day) => ({
    name: String(due_day),
    balance: 99,
    minimum_payment: due_day,
    due_day,
  }));
  const result = summarize({
    ...input,
    now: new Date(today),
    loans: { reported_on: today, items },
  });
  const date = today.slice(0, 8) + last;
  expect(result.commitments).toMatchObject({
    date,
    total: last + 31,
    due: [
      { date, amount: last },
      { date, amount: 31 },
    ],
  });
});

it("excludes work reimbursements from card totals and clusters and separates explicit special expenses", () => {
  const transactions: Transaction[] = [
    tx,
    {
      ...tx,
      mfId: "tx-special-1",
      date: "2025-01-04",
      merchant: "AMAZON.CO.JP",
      amount: 1500,
      tags: "教養 書籍",
    },
    {
      ...tx,
      mfId: "tx-special-2",
      date: "2025-01-17",
      merchant: "Rail Station",
      amount: 2200,
      tags: "交通費 電車",
    },
    {
      ...tx,
      mfId: "tx-reimburse",
      accountId: 82,
      date: "2025-01-13",
      merchant: "ＰＡＹＰＡＬ　＊ＢＯＯＫＩＮＧ　ＡＭＡＺＯＮ",
      amount: 1800,
      tags: "その他 雑費",
    },
    {
      ...tx,
      mfId: "tx-personal-normal",
      accountId: 82,
      date: "2025-01-15",
      merchant: "Local Shop",
      amount: 500,
      tags: "食費",
    },
  ];
  const result = summarize({
    ...input,
    transactions,
    budget: {
      ...budget,
      transaction_adjustments: [
        {
          action: "exclude",
          mf_id: "tx-reimburse",
          account: 82,
          date: "2025-01-13",
          merchant: "PAYPAL *BOOKING",
          amount: 1800,
          label: "出張立替",
        },
        {
          action: "special",
          mf_id: "tx-special-1",
          account: 81,
          label: "家電（特別費）",
        },
        {
          action: "special",
          account: 81,
          date: "2025-01-17",
          merchant: "rail station",
          amount: 2200,
          label: "小旅行（特別費）",
        },
      ],
    },
  });
  expect(result.family).toMatchObject({
    ordinary: 111,
    special: 3700,
    balance: 9999 - 111 - 350,
    excludedTotal: 0,
  });
  expect(result.family.specialItems).toEqual([
    { date: "2025-01-04", label: "家電（特別費）", merchant: "AMAZON.CO.JP", amount: 1500 },
    { date: "2025-01-17", label: "小旅行（特別費）", merchant: "Rail Station", amount: 2200 },
  ]);
  expect(result.personal).toMatchObject({
    spent: 500,
    excludedTotal: 1800,
    balance: 8888 - 500 - 455,
  });
  expect(result.personal.excludedItems).toEqual([
    {
      date: "2025-01-13",
      label: "出張立替",
      merchant: "ＰＡＹＰＡＬ　＊ＢＯＯＫＩＮＧ　ＡＭＡＺＯＮ",
      amount: 1800,
    },
  ]);
  // Excluded transaction must not be counted in 3-card clusters
  expect(result.clusters.find((c) => c.key === "amazon")).toMatchObject({
    amount: 1611,
    count: 2,
  });
  expect(
    budgetSchema.safeParse({
      ...budget,
      transaction_adjustments: [{ action: "exclude", label: "empty matcher" }],
    }).success,
  ).toBe(false);
});

it("sorts debt balances by priority, keeps separate category last, and deduplicates PayPay installment alias", () => {
  const result = summarize({
    ...input,
    now: new Date("2025-12-27T10:00:00+09:00"),
    loans: {
      reported_on: "2025-09-12",
      items: [{ name: "Loan A", balance: 9999, minimum_payment: 300, due_day: 27 }],
      paypay_balances: {
        reported_on: "2025-09-13",
        items: [
          { name: "Revo", kind: "revolving", balance: 8888 },
          { name: "Inst", kind: "installment", balance: 7777 },
        ],
      },
    },
    statements: [
      { ...statement, date: "2025-11-20", due: "2025-12-28", method: "installment", future: 1500 },
    ],
    budget: {
      ...budget,
      balances: [
        { name: "PayPay分割繰越", amount: 1500, as_of: "2025-12-14", category: "separate" },
        { name: "Loan C", amount: 4000, as_of: "2025-12-06", priority: 3, apr: 18 },
        { name: "Loan A", amount: 1000, as_of: "2025-12-25", priority: 1, apr: 15 },
        { name: "Loan B", amount: 2000, as_of: "2025-09-12", priority: 2, apr: 13 },
        { name: "PayPayリボ", amount: 3000, as_of: "2025-09-13", priority: 3, apr: 18 },
      ],
      debits: [
        { name: "PayPay", amount: 3200, date: "2025-12-28", status: "confirmed" },
        { name: "Loan A", amount: 300, date: "2025-12-28", status: "confirmed" },
        { name: "PayPay", amount: 440, date: "2026-01-27", status: "estimated" },
        { name: "Partner", amount: 1800, date: "2026-01-25", status: "estimated" },
      ],
    },
  });
  expect(result.commitments.balances.map((b) => b.name)).toEqual([
    "Loan A",
    "Loan B",
    "Loan C",
    "PayPayリボ",
    "PayPay分割繰越",
  ]);
  expect(result.commitments.debtTotals).toEqual({
    total: 11500,
    priority: 10000,
    separate: 1500,
  });
  expect(result.commitments.total).toBe(3500);
  expect(result.commitments.nextMonth).toEqual({
    month: "2026-01",
    total: 2240,
    due: [
      { name: "Partner", amount: 1800, date: "2026-01-25", status: "estimated" },
      { name: "PayPay", amount: 440, date: "2026-01-27", status: "estimated" },
    ],
  });
});

it("handles API-suspended bank account without stale balance confusion and supports manual balance and defense fund", () => {
  const staleStatuses = [
    ...input.statuses.slice(0, 2),
    {
      id: 83,
      name: "Bank A",
      status: "error",
      updated: "2025-01-14T21:00:00",
      totalAssets: 12345,
    },
  ];
  const suspendedNoManual = summarize({
    ...input,
    statuses: staleStatuses,
    budget: {
      ...budget,
      account_overrides: [
        {
          account: 83,
          api_suspended: true,
          suspended_since: "2025-01-15",
          reason: "API suspended",
        },
      ],
      defense_fund: {
        target: 24000,
        current: 15500,
        as_of: "2025-01-20",
        note: "post-payment estimate",
      },
    },
  });
  expect(suspendedNoManual.urgent).toBe(false);
  expect(suspendedNoManual.apiSuspendedCount).toBe(1);
  expect(suspendedNoManual.bank).toMatchObject({
    accountId: 83,
    name: "Bank A",
    apiSuspended: true,
    mfBalance: 12345,
    manualBalance: null,
    effectiveBalance: null,
  });
  expect(suspendedNoManual.defenseFund).toEqual({
    target: 24000,
    current: 15500,
    remaining: 8500,
    progressPct: 65,
    asOf: "2025-01-20",
    note: "post-payment estimate",
  });

  const suspendedWithManual = summarize({
    ...input,
    statuses: staleStatuses,
    budget: {
      ...budget,
      debits: [{ name: "Bill A", amount: 3000, date: "2025-01-28" }],
      account_overrides: [
        {
          account: 83,
          api_suspended: true,
          suspended_since: "2025-01-15",
          manual_balance: 20000,
          manual_balance_as_of: "2025-01-20",
        },
      ],
      defense_fund: { target: 24000 },
    },
  });
  expect(suspendedWithManual.bank).toMatchObject({
    manualBalance: 20000,
    effectiveBalance: 20000,
  });
  expect(suspendedWithManual.defenseFund).toMatchObject({
    target: 24000,
    current: 17000,
    remaining: 7000,
    progressPct: 71,
    asOf: "2025-01-20",
  });
});

it("excludes effective 振替 expenses from card budgets and clusters and reports transferExcluded totals", () => {
  const transferOnCard: Transaction = {
    ...tx,
    accountId: 81,
    merchant: "口座振替 PayPayカード",
    amount: 50000,
    category: "振替",
    subCategory: "カード返済・口座移動",
    tags: "振替 カード返済・口座移動",
  };
  const transferOnBank: Transaction = {
    ...tx,
    accountId: 83,
    merchant: "ことら送金 User B",
    amount: 12000,
    category: "振替",
    subCategory: "家族精算",
    tags: "振替 家族精算",
  };
  expect(cardExpenses([tx, transferOnCard, transferOnBank])).toEqual([tx]);

  const result = summarize({
    ...input,
    transactions: [tx, transferOnCard, transferOnBank],
  });
  expect(result.family).toMatchObject({
    ordinary: 111,
    balance: 9999 - 111 - 350,
  });
  expect(result.transferExcluded).toEqual({
    total: 62000,
    count: 2,
    items: [
      {
        date,
        label: "カード返済・口座移動",
        merchant: "口座振替 PayPayカード",
        amount: 50000,
      },
      {
        date,
        label: "家族精算",
        merchant: "ことら送金 User B",
        amount: 12000,
      },
    ],
  });
});
