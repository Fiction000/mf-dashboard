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
  transferTargetAccountId: null,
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
