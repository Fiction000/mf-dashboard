import { describe, expect, test, vi } from "vitest";
import type { FetchLike } from "./gemini-decisions.js";
import { classifyUniqueMerchants, groupUniqueMerchants } from "./pipeline.js";

describe("classifyUniqueMerchants pipeline", () => {
  test("deduplicates by (normalizedMerchant, txType), blocks PII locally, applies Tier 1 rules & opaque routing, and calls Tier 2 only for remaining unique merchants", async () => {
    const fetchSpy = vi.fn<FetchLike>().mockResolvedValue(
      new Response(
        JSON.stringify({
          answers: {
            category_pair: {
              type: "choice",
              choice: "食費/外食",
              confidence: 0.92,
              probabilities: { "食費/外食": 0.92 },
            },
            is_opaque_retailer: { type: "noul", noul: 0.05, confidence: 0.95 },
          },
          usage: { total_input_tokens: 350, total_output_tokens: 0, total_tokens: 350 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const transactions = [
      // Duplicate convenience store variants -> 1 Tier 1 rule group
      {
        description: "セブン－イレブン",
        type: "expense" as const,
        category: "食費",
        subCategory: "食料品",
      },
      {
        description: "セブン-イレブン/iD",
        type: "expense" as const,
        category: "食費",
        subCategory: "食料品",
      },
      // Opaque marketplace -> Tier 1 opaque (0 API calls)
      {
        description: "AMAZON.CO.JP",
        type: "expense" as const,
        category: "教養・教育",
        subCategory: "書籍",
      },
      // PII personal transfer -> Tier 0 blocked (0 API calls)
      {
        description: "振込*ユーザーA",
        type: "expense" as const,
        category: "未分類",
        subCategory: "未分類",
      },
      {
        description: "ことら送金 ユーザーB",
        type: "income" as const,
        category: "未分類",
        subCategory: "未分類",
      },
      // Unmatched merchant appearing twice -> 1 single Tier 2 API call
      {
        description: "Local Diner Alpha/iD",
        type: "expense" as const,
        category: "未分類",
        subCategory: "未分類",
      },
      {
        description: "LOCAL DINER ALPHA/NFC",
        type: "expense" as const,
        category: "未分類",
        subCategory: "未分類",
      },
    ];

    expect(groupUniqueMerchants(transactions)).toHaveLength(5);

    const summary = await classifyUniqueMerchants({
      transactions,
      apiKey: "test-key",
      paidTierConfirmed: true,
      fetchImpl: fetchSpy,
    });

    expect(summary.uniqueMerchantCount).toBe(5);
    expect(summary.totalTransactionCount).toBe(7);
    expect(summary.apiCalls).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(summary.piiBlockedCount).toBe(2);
    expect(summary.piiSentToGeminiCount).toBe(0);
    expect(summary.totalOutputTokens).toBe(0);
    expect(summary.totalInputTokens).toBe(350);
    expect(summary.tierCounts).toEqual({
      tier0_pii_blocked: 2,
      tier1_rule: 1,
      tier1_opaque: 1,
      tier2_gemini: 1,
    });
    expect(summary.statusCounts).toEqual({
      applied: 2,
      needs_review: 0,
      abstained: 2,
      opaque: 1,
      error: 0,
    });

    // Ensure PII strings are redacted in output labels
    const piiResults = summary.results.filter((r) => r.tier === "tier0_pii_blocked");
    expect(piiResults.map((r) => r.redactedLabel).sort()).toEqual([
      "[REDACTED: ことら送金]",
      "[REDACTED: 振込]",
    ]);
  });
});
