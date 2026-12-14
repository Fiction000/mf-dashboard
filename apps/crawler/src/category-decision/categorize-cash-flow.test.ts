import { readFileSync } from "node:fs";
import { findExistingTransactionMfIds } from "@mf-dashboard/db/repository/transactions";
import type { CashFlowItem, CashFlowSummary } from "@mf-dashboard/db/types";
import type { Page } from "playwright";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { info, warn } from "../logger.js";
import { scrapeCategoryCandidates } from "../scrapers/category-candidates.js";
import { categorizeCashFlowMonth } from "./categorize-cash-flow.js";
import type { NormalizedCategoryDecisionConfig } from "./types.js";

vi.mock("@mf-dashboard/analytics/categorization", () => ({
  generateCategoryDecisionWithLLM: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("@mf-dashboard/db/repository/transactions", () => ({
  findExistingTransactionMfIds: vi.fn<() => Promise<Set<string>>>(),
}));

vi.mock("../logger.js", () => ({
  info: vi.fn<(...args: unknown[]) => void>(),
  warn: vi.fn<(...args: unknown[]) => void>(),
}));

vi.mock("../scrapers/category-candidates.js", () => ({
  scrapeCategoryCandidates: vi.fn<() => Promise<unknown[]>>(),
}));

const config: NormalizedCategoryDecisionConfig = {
  llm: { enabled: false, maxPerRun: 5, minConfidence: 0.65 },
  rules: [{ descriptionContains: "Service A", category: "食費", subCategory: "食料品" }],
};

function cashFlow(month: string, items: CashFlowItem[]): CashFlowSummary {
  return {
    month,
    totalIncome: 0,
    totalExpense: 0,
    balance: 0,
    items,
  };
}

function item(mfId: string, description = "Service A"): CashFlowItem {
  return {
    mfId,
    date: "2026-06-01",
    amount: 1200,
    type: "expense",
    accountName: "Account A",
    description,
    category: "未分類",
    subCategory: null,
    isTransfer: false,
    isExcludedFromCalculation: false,
  };
}

describe("categorizeCashFlowMonth", () => {
  beforeEach(() => {
    vi.mocked(findExistingTransactionMfIds).mockReset();
    vi.mocked(scrapeCategoryCandidates).mockReset();
    vi.mocked(info).mockReset();
    vi.mocked(warn).mockReset();

    vi.mocked(scrapeCategoryCandidates).mockResolvedValue([
      {
        largeCategoryId: "11",
        largeCategoryName: "食費",
        middleCategoryId: "41",
        middleCategoryName: "食料品",
        isIncome: false,
      },
    ]);
  });

  test("MF 本番 (/cf/update) への書き戻しを一切行わず、元の raw cashFlow を保持して返す", async () => {
    const db = {} as Parameters<typeof categorizeCashFlowMonth>[0]["db"];
    const evaluate = vi.fn<() => Promise<unknown>>(() => {
      throw new Error("Unexpected page.evaluate call (/cf/update must never be called)");
    });
    const locator = vi.fn<() => unknown>(() => {
      throw new Error("Unexpected CSRF token lookup");
    });
    const initialCashFlow = {
      ...cashFlow("2026-08", [item("existing"), item("new")]),
      periodStart: "2026-07-26",
      periodEnd: "2026-08-25",
    };
    vi.mocked(findExistingTransactionMfIds).mockResolvedValue(new Set(["existing"]));

    const result = await categorizeCashFlowMonth({
      page: { evaluate, locator } as unknown as Page,
      db,
      cashFlow: initialCashFlow,
      config,
      usage: { llmCallsUsed: 0 },
    });

    expect(findExistingTransactionMfIds).toHaveBeenCalledOnce();
    expect(findExistingTransactionMfIds).toHaveBeenCalledWith(db, ["existing", "new"]);
    expect(evaluate).not.toHaveBeenCalled();
    expect(locator).not.toHaveBeenCalled();
    expect(result).toBe(initialCashFlow);
    expect(result.items[1]?.category).toBe("未分類");
    expect(result.items[1]?.subCategory).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "Blocked remote Money Forward category write-back (/cf/update is disabled; 1 decision(s) not sent).",
    );
    expect(info).toHaveBeenCalledWith(
      "Skipped remote MF category write-back (0/1 applied remotely) for 2026-08; preserving raw scraped cash flow.",
    );
  });

  test("カテゴリ判定前の失敗時は履歴取得済みの取引を返す", async () => {
    const initialCashFlow = cashFlow("2026-06", [item("initial-new")]);
    vi.mocked(findExistingTransactionMfIds).mockResolvedValue(new Set());
    vi.mocked(scrapeCategoryCandidates).mockRejectedValue(new Error("candidate scrape failed"));

    const result = await categorizeCashFlowMonth({
      page: {} as Page,
      db: {} as Parameters<typeof categorizeCashFlowMonth>[0]["db"],
      cashFlow: initialCashFlow,
      config,
      usage: { llmCallsUsed: 0 },
    });

    expect(result).toBe(initialCashFlow);
    expect(warn).toHaveBeenCalledWith(
      "Category decision failed for 2026-06; saving scraped cash flow (code: CATEGORY_DECISION_PIPELINE_FAILED).",
    );
    expect(JSON.stringify(vi.mocked(warn).mock.calls)).not.toContain("candidate scrape failed");
  });

  test("categorize-cash-flow.ts は CSRF トークン取得や updateTransactionCategory を参照しない", () => {
    const source = readFileSync(new URL("./categorize-cash-flow.ts", import.meta.url), "utf8");
    expect(source).not.toContain("getCsrfToken");
    expect(source).not.toContain("updateTransactionCategory");
    expect(source).not.toContain("hooks/helpers");
  });
});
