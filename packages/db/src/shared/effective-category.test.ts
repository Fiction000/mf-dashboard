import { describe, expect, test } from "vitest";
import {
  createCategoryResolutionContext,
  resolveEffectiveCategory,
  type ResolvableTransaction,
} from "./effective-category";

function makeTx(overrides: Partial<ResolvableTransaction> = {}): ResolvableTransaction {
  return {
    mfId: "tx-1",
    description: "Store A/iD",
    type: "expense",
    isTransfer: false,
    category: "未分類",
    subCategory: "未分類",
    ...overrides,
  };
}

describe("resolveEffectiveCategory", () => {
  test("enforces strict precedence: override > rule > applied AI > raw", () => {
    const context = createCategoryResolutionContext({
      overrides: [{ mfId: "tx-override", category: "交際費", subCategory: "プレゼント" }],
      rules: [
        {
          id: 1,
          matchType: "exact_normalized",
          pattern: "store a",
          txType: "expense",
          category: "食費",
          subCategory: "食料品",
          priority: 10,
          enabled: true,
        },
        {
          id: 2,
          matchType: "exact_normalized",
          pattern: "store a",
          txType: "expense",
          category: "日用品",
          subCategory: "日用品",
          priority: 50,
          enabled: true,
        },
      ],
      aiClassifications: [
        {
          normalizedMerchant: "store a",
          txType: "expense",
          category: "趣味・娯楽",
          subCategory: "その他趣味・娯楽",
          status: "applied",
          isOpaque: false,
        },
        {
          normalizedMerchant: "store b",
          txType: "expense",
          category: "通信費",
          subCategory: "情報サービス",
          status: "applied",
          isOpaque: false,
        },
      ],
    });

    // 1) Override wins over rule and AI
    expect(resolveEffectiveCategory(makeTx({ mfId: "tx-override" }), context)).toEqual({
      category: "交際費",
      subCategory: "プレゼント",
      source: "override",
    });

    // 2) Highest-priority rule wins over lower-priority rule and AI
    expect(resolveEffectiveCategory(makeTx({ mfId: "tx-rule" }), context)).toEqual({
      category: "日用品",
      subCategory: "日用品",
      source: "rule",
    });

    // 3) Applied AI wins over raw
    expect(
      resolveEffectiveCategory(makeTx({ mfId: "tx-ai", description: "Store B/NFC" }), context),
    ).toEqual({
      category: "通信費",
      subCategory: "情報サービス",
      source: "ai",
    });

    // 4) Fallback to raw MF category
    expect(
      resolveEffectiveCategory(makeTx({ mfId: "tx-raw", description: "Unknown Shop" }), context),
    ).toEqual({
      category: "未分類",
      subCategory: "未分類",
      source: "raw",
    });
  });

  test("ignores disabled rules and non-applied or opaque AI classifications", () => {
    const context = createCategoryResolutionContext({
      overrides: [],
      rules: [
        {
          id: 1,
          matchType: "exact_normalized",
          pattern: "store a",
          txType: "expense",
          category: "食費",
          subCategory: "食料品",
          priority: 100,
          enabled: false,
        },
      ],
      aiClassifications: [
        {
          normalizedMerchant: "store a",
          txType: "expense",
          category: "食費",
          subCategory: "外食",
          status: "needs_review",
          isOpaque: false,
        },
        {
          normalizedMerchant: "opaque mall",
          txType: "expense",
          category: "教養・教育",
          subCategory: "書籍",
          status: "applied",
          isOpaque: true,
        },
      ],
    });

    expect(resolveEffectiveCategory(makeTx({ description: "Store A" }), context)).toEqual({
      category: "未分類",
      subCategory: "未分類",
      source: "raw",
    });

    expect(resolveEffectiveCategory(makeTx({ description: "Opaque Mall" }), context)).toEqual({
      category: "未分類",
      subCategory: "未分類",
      source: "raw",
    });
  });

  test("supports paypal_merchant and regex rules respecting txType", () => {
    const context = createCategoryResolutionContext({
      overrides: [],
      rules: [
        {
          id: 1,
          matchType: "paypal_merchant",
          pattern: "service alpha",
          txType: "expense",
          category: "通信費",
          subCategory: "情報サービス",
          priority: 20,
          enabled: true,
        },
        {
          id: 2,
          matchType: "regex",
          pattern: "^cafe\\s+chain",
          txType: "any",
          category: "食費",
          subCategory: "カフェ",
          priority: 10,
          enabled: true,
        },
      ],
      aiClassifications: [],
    });

    expect(
      resolveEffectiveCategory(
        makeTx({ description: "ＰＡＹＰＡＬ　＊ＳＥＲＶＩＣＥ　ＡＬＰＨＡ", type: "expense" }),
        context,
      ),
    ).toEqual({
      category: "通信費",
      subCategory: "情報サービス",
      source: "rule",
    });

    // Wrong txType does not match expense-only PayPal rule
    expect(
      resolveEffectiveCategory(
        makeTx({ description: "PAYPAL *SERVICE ALPHA", type: "income" }),
        context,
      ),
    ).toEqual({
      category: "未分類",
      subCategory: "未分類",
      source: "raw",
    });

    expect(
      resolveEffectiveCategory(makeTx({ description: "Cafe Chain Branch 1/NFC" }), context),
    ).toEqual({
      category: "食費",
      subCategory: "カフェ",
      source: "rule",
    });
  });

  test("preserves raw category for transfer transactions without mf_id override", () => {
    const context = createCategoryResolutionContext({
      overrides: [],
      rules: [
        {
          id: 1,
          matchType: "regex",
          pattern: ".*",
          txType: "any",
          category: "食費",
          subCategory: "食料品",
          priority: 100,
          enabled: true,
        },
      ],
      aiClassifications: [],
    });

    expect(
      resolveEffectiveCategory(
        makeTx({
          type: "transfer",
          isTransfer: true,
          category: null,
          subCategory: null,
          description: "Transfer A",
        }),
        context,
      ),
    ).toEqual({
      category: null,
      subCategory: null,
      source: "raw",
    });
  });
});
