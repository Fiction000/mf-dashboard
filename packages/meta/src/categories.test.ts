import { describe, test, expect } from "vitest";
import {
  INCOME_LARGE_CATEGORIES,
  EXPENSE_LARGE_CATEGORIES,
  ALL_LARGE_CATEGORIES,
  LARGE_CATEGORY_NAME_BY_ID,
  LARGE_CATEGORY_ID_BY_NAME,
  TRANSFER_CATEGORY,
  TRANSFER_SUBCATEGORIES,
  isTransferCategory,
  isEffectiveTransfer,
  isTransferLikeDescription,
  suggestTransferSubCategory,
} from "./categories";

describe("INCOME_LARGE_CATEGORIES", () => {
  test("2つの収入カテゴリが定義されている", () => {
    expect(INCOME_LARGE_CATEGORIES).toHaveLength(2);
  });

  test("未分類(id=0)と収入(id=1)が含まれる", () => {
    expect(INCOME_LARGE_CATEGORIES[0]).toEqual({ id: 0, name: "未分類" });
    expect(INCOME_LARGE_CATEGORIES[1]).toEqual({ id: 1, name: "収入" });
  });
});

describe("EXPENSE_LARGE_CATEGORIES", () => {
  test("17個の支出カテゴリが定義されている", () => {
    expect(EXPENSE_LARGE_CATEGORIES).toHaveLength(17);
  });

  test("ID が一意", () => {
    const ids = EXPENSE_LARGE_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(17);
  });

  test("食費(id=11)が含まれる", () => {
    const food = EXPENSE_LARGE_CATEGORIES.find((c) => c.id === 11);
    expect(food).toEqual({ id: 11, name: "食費" });
  });
});

describe("ALL_LARGE_CATEGORIES", () => {
  test("収入+支出の合計19個", () => {
    expect(ALL_LARGE_CATEGORIES).toHaveLength(19);
  });

  test("全IDが一意", () => {
    const ids = ALL_LARGE_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(19);
  });
});

describe("LARGE_CATEGORY_NAME_BY_ID", () => {
  test("ID から名前を引ける", () => {
    expect(LARGE_CATEGORY_NAME_BY_ID[0]).toBe("未分類");
    expect(LARGE_CATEGORY_NAME_BY_ID[1]).toBe("収入");
    expect(LARGE_CATEGORY_NAME_BY_ID[11]).toBe("食費");
    expect(LARGE_CATEGORY_NAME_BY_ID[20]).toBe("交通費");
  });
});

describe("LARGE_CATEGORY_ID_BY_NAME", () => {
  test("名前から ID を引ける", () => {
    expect(LARGE_CATEGORY_ID_BY_NAME["未分類"]).toBe(0);
    expect(LARGE_CATEGORY_ID_BY_NAME["収入"]).toBe(1);
    expect(LARGE_CATEGORY_ID_BY_NAME["食費"]).toBe(11);
    expect(LARGE_CATEGORY_ID_BY_NAME["交通費"]).toBe(20);
  });
});

describe("TRANSFER_CATEGORY helpers", () => {
  test("defines 振替 category and standard subcategories", () => {
    expect(TRANSFER_CATEGORY).toBe("振替");
    expect(TRANSFER_SUBCATEGORIES).toEqual(["カード返済・口座移動", "家族精算", "その他振替"]);
  });

  test("identifies transfer category and effective transfer transactions", () => {
    expect(isTransferCategory("振替")).toBe(true);
    expect(isTransferCategory(" 振替 ")).toBe(true);
    expect(isTransferCategory("食費")).toBe(false);
    expect(isTransferCategory(null)).toBe(false);

    expect(isEffectiveTransfer({ isTransfer: true, type: "transfer", category: null })).toBe(true);
    expect(isEffectiveTransfer({ isTransfer: false, type: "expense", category: "振替" })).toBe(
      true,
    );
    expect(isEffectiveTransfer({ isTransfer: false, type: "income", category: "振替" })).toBe(true);
    expect(isEffectiveTransfer({ isTransfer: false, type: "expense", category: "住宅" })).toBe(
      false,
    );
  });

  test("detects transfer-like descriptions and suggests subcategories", () => {
    expect(isTransferLikeDescription("口座振替 PayPayカード")).toBe(true);
    expect(isTransferLikeDescription("フリカエ メルペイ")).toBe(true);
    expect(isTransferLikeDescription("ことら送金 User A")).toBe(true);
    expect(isTransferLikeDescription("振込*User B")).toBe(true);
    expect(isTransferLikeDescription("CT User A")).toBe(true);
    expect(isTransferLikeDescription("スーパーマーケット")).toBe(false);

    expect(suggestTransferSubCategory("口座振替 PayPayカード")).toBe("カード返済・口座移動");
    expect(suggestTransferSubCategory("フリカエ メルペイ")).toBe("カード返済・口座移動");
    expect(suggestTransferSubCategory("ことら送金 User B")).toBe("家族精算");
    expect(suggestTransferSubCategory("振込*User B", "住宅")).toBe("家族精算");
    expect(suggestTransferSubCategory("振込*User A")).toBe("カード返済・口座移動");
    expect(suggestTransferSubCategory("その他メモ")).toBe("その他振替");
  });
});
