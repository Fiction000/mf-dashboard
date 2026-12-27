// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getDbPath } from "@mf-dashboard/db/db-path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as money from "../lib/money/read";
import * as summary from "../lib/money/summary";
import { MoneyDashboard } from "./money-dashboard";

vi.mock("@mf-dashboard/db/db-path", () => ({ getDbPath: vi.fn<typeof getDbPath>() }));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "money-dashboard-"));
  vi.stubEnv("DEMO_MODE", "false");
  for (const name of [
    "PAYPAY_DB_PATH",
    "SUBSCRIPTIONS_REGISTER_PATH",
    "LOANS_JSON_PATH",
    "PAYPAY_MIDMONTH_OVERRIDE_PATH",
  ])
    vi.stubEnv(name, undefined);
  vi.stubEnv("BUDGET_JSON_PATH", join(dir, "budget.json"));
  vi.stubEnv("BUDGET_MD_PATH", join(dir, "Budget.md"));
  writeFileSync(
    join(dir, "Budget.md"),
    `## 確定済みの月予算
| 家族カード（MF口座81）日常枠 | 9,999円 | 2万円超、未反映バッファ（約350円） |
| メルカード（MF口座82） | 8,888円 | 保険 455円 |
| PayPay 一括利用 | 7,777円 |
| 横断 AI・SaaS | 3,333円 |
| コンビニ目標 | 月4回・555円以下 |`,
  );
  const path = join(dir, "demo.db");
  vi.mocked(getDbPath).mockReturnValue(path);
  const fixture = new DatabaseSync(path);
  try {
    fixture.exec(`
      CREATE TABLE accounts(id, is_active);
      CREATE TABLE account_statuses(account_id, status, last_updated);
      CREATE TABLE transaction_category_overrides(mf_id, category, sub_category, note);
      CREATE TABLE merchant_category_rules(id, match_type, pattern, tx_type, category, sub_category, priority, enabled);
      CREATE TABLE merchant_ai_classifications(normalized_merchant, tx_type, category, sub_category, status, is_opaque);
      CREATE TABLE transactions(date, account_id, type, amount, mf_id, description, category, sub_category, is_transfer, is_excluded_from_calculation);
    `);
  } finally {
    fixture.close();
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it("renders the unavailable warning when resolving the database path throws", () => {
  vi.mocked(getDbPath).mockImplementationOnce(() => {
    throw new Error("path unavailable");
  });
  expect(renderToStaticMarkup(<MoneyDashboard />)).toContain("残額は未確認です");
});

it.each(["{", '{"schema_version":2}'])(
  "warns on invalid budget JSON %s while showing markdown caps",
  (text) => {
    writeFileSync(join(dir, "budget.json"), text);
    const html = renderToStaticMarkup(<MoneyDashboard />);
    expect(html).toContain("9,999円");
    expect(html).toMatch(/role="alert"[^>]*>[^<]*budget\.json[^<]*Budget\.md/);
  },
);

it("allows markdown alone when the optional JSON file is absent", () => {
  const html = renderToStaticMarkup(<MoneyDashboard />);
  expect(html).toContain("9,999円");
  expect(html).not.toContain('role="alert"');
  expect(html).toContain("25日〜月末の引き落とし予定額");
});

it("shows an unknown update time without claiming that 48 hours have elapsed", () => {
  const snapshot = money.readMoney();
  if (!snapshot) throw new Error("missing test budget");
  vi.spyOn(money, "readMoney").mockReturnValueOnce({
    ...snapshot,
    urgent: true,
    bankDate: undefined,
  });
  const html = renderToStaticMarkup(<MoneyDashboard />);
  expect(html).toContain("最終更新日時を確認できません");
  expect(html).not.toContain("48時間");
});

it("reads active PayPay rows with nullable text without losing known purchases", () => {
  const path = join(dir, "statement.db");
  vi.stubEnv("PAYPAY_DB_PATH", path);
  const fixture = new DatabaseSync(path);
  try {
    fixture.exec(`
      CREATE TABLE sources(id, state);
      CREATE TABLE statement_rows(source_id, use_cancel_date, merchant_raw, payment_class, payment_class_raw, usage_amount_yen, current_payment_yen, due_date, future_balance_yen);
      INSERT INTO sources VALUES (1, 'active'), (2, 'archived');
      INSERT INTO statement_rows VALUES
        (1, date('now','+9 hours'), NULL, 'one_time', NULL, 117, NULL, NULL, NULL),
        (1, date('now','+9 hours'), 'Amazon', 'one_time', NULL, 31, NULL, NULL, NULL),
        (1, date('now','+9 hours'), NULL, 'installment', NULL, 91, NULL, NULL, NULL),
        (1, NULL, NULL, NULL, NULL, 55, NULL, NULL, NULL),
        (2, date('now','+9 hours'), 'Amazon', 'one_time', NULL, 999, NULL, NULL, NULL);
    `);
  } finally {
    fixture.close();
  }
  const data = money.readMoney();
  expect(data?.pay).toMatchObject({ spent: 148, additions: 0 });
  expect(data?.clusters.find((c) => c.key === "amazon")).toMatchObject({ amount: 31, count: 1 });
});

it("shows the unavailable warning if summarization fails", () => {
  vi.spyOn(summary, "summarize").mockImplementationOnce(() => {
    throw new Error("unavailable");
  });
  expect(renderToStaticMarkup(<MoneyDashboard />)).toContain("残額は未確認です");
});

it("renders API-suspended bank badge, defense fund progress, priority debt list, and next month debits", () => {
  const path = join(dir, "rich.db");
  vi.mocked(getDbPath).mockReturnValue(path);
  const fixture = new DatabaseSync(path);
  try {
    fixture.exec(`
      CREATE TABLE accounts(id, name, is_active);
      CREATE TABLE account_statuses(account_id, status, last_updated, total_assets, error_message);
      CREATE TABLE transaction_category_overrides(mf_id, category, sub_category, note);
      CREATE TABLE merchant_category_rules(id, match_type, pattern, tx_type, category, sub_category, priority, enabled);
      CREATE TABLE merchant_ai_classifications(normalized_merchant, tx_type, category, sub_category, status, is_opaque);
      CREATE TABLE transactions(date, account_id, type, amount, mf_id, description, category, sub_category, is_transfer, is_excluded_from_calculation);
      INSERT INTO accounts VALUES (83, 'Bank A', 1), (81, 'Family Card', 1), (82, 'Personal Card', 1);
      INSERT INTO account_statuses VALUES
        (83, 'error', '2025-01-14T21:00:00', 12345, '一時停止中'),
        (81, 'ok', date('now','+9 hours'), 0, NULL),
        (82, 'ok', date('now','+9 hours'), 0, NULL);
    `);
  } finally {
    fixture.close();
  }
  const now = new Date();
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
  const [y, m] = today.split("-").map(Number);
  const nextMonth = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  writeFileSync(
    join(dir, "budget.json"),
    JSON.stringify({
      schema_version: 1,
      family: {
        account: 81,
        cap: 9999,
        buffer: 350,
        special_threshold: 20001,
        special_tags: ["特別費"],
        large_purchase_tags: ["旅行"],
      },
      personal: {
        account: 82,
        cap: 8888,
        insurance: 455,
        keywords: ["保険"],
      },
      paypay_cap: 7777,
      clusters: { digital: 3333, convenience: 555, visits: 4 },
      bank_account: 83,
      balances: [
        { name: "Loan A", amount: 100000, as_of: today, priority: 1, apr: 15 },
        { name: "PayPay分割繰越", amount: 15000, as_of: today, category: "separate" },
      ],
      debits: [{ name: "Next Bill", amount: 4400, date: `${nextMonth}-27`, status: "estimated" }],
      account_overrides: [
        {
          account: 83,
          api_suspended: true,
          suspended_since: "2025-01-15",
          reason: "銀行都合でAPI停止中",
        },
      ],
      defense_fund: { target: 50000, current: 32500, as_of: today, note: "第1段階目標" },
    }),
  );
  const html = renderToStaticMarkup(<MoneyDashboard />);
  expect(html).toContain("API停止中");
  expect(html).toContain("12,345円");
  expect(html).toContain("生活防衛資金の進捗");
  expect(html).toContain("65%");
  expect(html).toContain("借入残高・返済優先順");
  expect(html).toContain("優先1");
  expect(html).toContain("別枠");
  expect(html).toContain(`${nextMonth} の引き落とし見込み`);
  expect(html).toContain("見込み");
  expect(html).not.toContain("48時間");

  const overrides = money.readAccountOverrides();
  expect(overrides.get(83)?.api_suspended).toBe(true);
  vi.stubEnv("DEMO_MODE", "true");
  expect(money.readAccountOverrides().size).toBe(0);
});

it("excludes rule-classified 振替 expenses from budgets and displays a transparent exclusion note", () => {
  const path = join(dir, "transfer.db");
  vi.mocked(getDbPath).mockReturnValue(path);
  const fixture = new DatabaseSync(path);
  try {
    fixture.exec(`
      CREATE TABLE accounts(id, name, is_active);
      CREATE TABLE account_statuses(account_id, status, last_updated, total_assets, error_message);
      CREATE TABLE transaction_category_overrides(mf_id, category, sub_category, note);
      CREATE TABLE merchant_category_rules(id, match_type, pattern, tx_type, category, sub_category, priority, enabled);
      CREATE TABLE merchant_ai_classifications(normalized_merchant, tx_type, category, sub_category, status, is_opaque);
      CREATE TABLE transactions(date, account_id, type, amount, mf_id, description, category, sub_category, is_transfer, is_excluded_from_calculation);
      INSERT INTO accounts VALUES (83, 'Bank A', 1), (81, 'Family Card', 1), (82, 'Personal Card', 1);
      INSERT INTO account_statuses VALUES
        (83, 'ok', date('now','+9 hours'), 100000, NULL),
        (81, 'ok', date('now','+9 hours'), 0, NULL),
        (82, 'ok', date('now','+9 hours'), 0, NULL);
      INSERT INTO merchant_category_rules VALUES
        (1, 'regex', '^口座振替\\s+paypayカ-ド', 'expense', '振替', 'カード返済・口座移動', 130, 1);
      INSERT INTO transactions VALUES
        (date('now','+9 hours'), 81, 'expense', 1000, 'tx-1', 'Supermarket A', '食費', '食料品', 0, 0),
        (date('now','+9 hours'), 81, 'expense', 40000, 'tx-2', '口座振替 PayPayカード', '現金・カード', 'カード引き落とし', 0, 0);
    `);
  } finally {
    fixture.close();
  }

  const data = money.readMoney();
  expect(data?.family.ordinary).toBe(1000);
  expect(data?.transferExcluded).toMatchObject({
    total: 40000,
    count: 1,
  });

  const html = renderToStaticMarkup(<MoneyDashboard />);
  expect(html).toContain("振替カテゴリとして今月の実支出から除外");
  expect(html).toContain("40,000円");
  expect(html).toContain("口座振替 PayPayカード");
});
