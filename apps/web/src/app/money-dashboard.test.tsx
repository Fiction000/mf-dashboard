// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDbPath } from "@mf-dashboard/db/db-path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as money from "../lib/money/read";
import { MoneyDashboard } from "./money-dashboard";

vi.mock("@mf-dashboard/db/db-path", () => ({ getDbPath: vi.fn<typeof getDbPath>() }));
vi.mock("node:sqlite", () => ({
  DatabaseSync: class {
    prepare() {
      return { all: () => [] };
    }
    close() {}
  },
}));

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
  vi.mocked(getDbPath).mockReturnValue(join(dir, "demo.db"));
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
