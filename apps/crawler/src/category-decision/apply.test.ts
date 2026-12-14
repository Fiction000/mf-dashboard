import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { describe, expect, test, vi } from "vitest";
import { applyCategoryDecisions } from "./apply.js";
import type { ResolvedCategoryDecision } from "./types.js";

function decision(mfId: string): ResolvedCategoryDecision {
  return {
    transaction: {
      mfId,
      date: "2026-06-01",
      amount: 1200,
      type: "expense",
      accountName: "カードA",
      description: "Service A",
      category: "未分類",
      subCategory: null,
      isTransfer: false,
      isExcludedFromCalculation: false,
    },
    decision: {
      source: "rule",
      category: "食費",
      subCategory: "食料品",
      confidence: 1,
      reason: "matched",
    },
    candidate: {
      largeCategoryId: "11",
      largeCategoryName: "食費",
      middleCategoryId: "41",
      middleCategoryName: "食料品",
      isIncome: false,
    },
  };
}

describe("applyCategoryDecisions (MF write-back blockade)", () => {
  test("PUT /cf/update への書き戻しを完全に遮断し、updater も page.evaluate も呼ばない", async () => {
    const evaluate = vi.fn<() => Promise<unknown>>();
    const updater = vi.fn<() => Promise<{ ok: boolean; status: number }>>();
    const warn = vi.fn<(...args: unknown[]) => void>();
    const resolvedDecision = decision("tx-1");

    const result = await applyCategoryDecisions({
      page: { evaluate } as unknown as Page,
      csrfToken: "csrf",
      decisions: [resolvedDecision],
      updater,
      warn,
    });

    expect(result).toEqual({
      appliedCount: 0,
      appliedDecisions: [],
      remoteWriteBlocked: true,
    });
    expect(updater).not.toHaveBeenCalled();
    expect(evaluate).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "Blocked remote Money Forward category write-back (/cf/update is disabled; 1 decision(s) not sent).",
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("tx-1");
  });

  test("決定が空の場合は warn せずに 0 件で返却する", async () => {
    const evaluate = vi.fn<() => Promise<unknown>>();
    const warn = vi.fn<(...args: unknown[]) => void>();

    const result = await applyCategoryDecisions({
      page: { evaluate } as unknown as Page,
      decisions: [],
      warn,
    });

    expect(result).toEqual({
      appliedCount: 0,
      appliedDecisions: [],
      remoteWriteBlocked: true,
    });
    expect(evaluate).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("apply.ts および hooks/helpers.ts に /cf/update 書き戻しコードが存在しない", () => {
    const applySource = readFileSync(new URL("./apply.ts", import.meta.url), "utf8");
    const helpersSource = readFileSync(new URL("../hooks/helpers.ts", import.meta.url), "utf8");
    expect(applySource).not.toContain("updateTransactionCategory");
    expect(applySource).not.toContain("hooks/helpers");
    expect(helpersSource).not.toContain("updateTransactionCategory");
    expect(helpersSource).not.toContain("/cf/update");
  });
});
