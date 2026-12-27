import { describe, expect, test } from "vitest";
import {
  createCategoryResolutionContext,
  isEffectiveTransfer,
  isTransferCategory,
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

  test("resolves 振替 rules and allows per-transaction override to keep rent as 住宅", () => {
    const context = createCategoryResolutionContext({
      overrides: [{ mfId: "tx-rent", category: "住宅", subCategory: "家賃・地代" }],
      rules: [
        {
          id: 1,
          matchType: "exact_normalized",
          pattern: "振込*user b",
          txType: "any",
          category: "振替",
          subCategory: "家族精算",
          priority: 1000,
          enabled: true,
        },
        {
          id: 2,
          matchType: "regex",
          pattern: "^口座振替\\s+paypayカ-ド",
          txType: "expense",
          category: "振替",
          subCategory: "カード返済・口座移動",
          priority: 130,
          enabled: true,
        },
      ],
      aiClassifications: [],
    });

    const cardRepayment = makeTx({
      mfId: "tx-card-repay",
      description: "口座振替 PayPayカード",
      category: "未分類",
    });
    const resolvedRepayment = resolveEffectiveCategory(cardRepayment, context);
    expect(resolvedRepayment).toEqual({
      category: "振替",
      subCategory: "カード返済・口座移動",
      source: "rule",
    });
    expect(isTransferCategory(resolvedRepayment.category)).toBe(true);
    expect(isEffectiveTransfer({ ...cardRepayment, category: resolvedRepayment.category })).toBe(
      true,
    );

    const settlement = makeTx({
      mfId: "tx-settlement",
      description: "振込*User B",
      category: "未分類",
    });
    const resolvedSettlement = resolveEffectiveCategory(settlement, context);
    expect(resolvedSettlement).toEqual({
      category: "振替",
      subCategory: "家族精算",
      source: "rule",
    });
    expect(isEffectiveTransfer({ ...settlement, category: resolvedSettlement.category })).toBe(
      true,
    );

    // Per-transaction override keeps rent as 住宅 even when a 振替 rule matches the same payee
    const rent = makeTx({
      mfId: "tx-rent",
      description: "振込*User B",
      category: "未分類",
    });
    const resolvedRent = resolveEffectiveCategory(rent, context);
    expect(resolvedRent).toEqual({
      category: "住宅",
      subCategory: "家賃・地代",
      source: "override",
    });
    expect(isEffectiveTransfer({ ...rent, category: resolvedRent.category })).toBe(false);
  });
});
