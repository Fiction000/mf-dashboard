// ============================================================================
// 大項目 (Large Categories) — MF の固定定義
// ============================================================================

export interface LargeCategory {
  id: number;
  name: string;
}

export const INCOME_LARGE_CATEGORIES = [
  { id: 0, name: "未分類" },
  { id: 1, name: "収入" },
] as const satisfies readonly LargeCategory[];

export const EXPENSE_LARGE_CATEGORIES = [
  { id: 3, name: "現金・カード" },
  { id: 4, name: "住宅" },
  { id: 5, name: "水道・光熱費" },
  { id: 6, name: "通信費" },
  { id: 7, name: "自動車" },
  { id: 8, name: "保険" },
  { id: 9, name: "税・社会保障" },
  { id: 10, name: "日用品" },
  { id: 11, name: "食費" },
  { id: 12, name: "教養・教育" },
  { id: 13, name: "趣味・娯楽" },
  { id: 14, name: "衣服・美容" },
  { id: 15, name: "健康・医療" },
  { id: 16, name: "特別な支出" },
  { id: 18, name: "その他" },
  { id: 20, name: "交通費" },
  { id: 21, name: "交際費" },
] as const satisfies readonly LargeCategory[];

/** 資産カテゴリ名 */
export const ASSET_CATEGORIES = [
  "預金・現金",
  "暗号資産",
  "電子マネー・プリペイド",
  "株式(現物)",
  "投資信託",
  "保険",
  "年金",
  "ポイント・マイル",
  "ポイント",
] as const;

/** 振替カテゴリ（アプリ側の実効分類で実支出から除外する） */
export const TRANSFER_CATEGORY = "振替" as const;

export const TRANSFER_SUBCATEGORIES = ["カード返済・口座移動", "家族精算", "その他振替"] as const;

/** 全大項目（収入+支出） */
export const ALL_LARGE_CATEGORIES: readonly LargeCategory[] = [
  ...INCOME_LARGE_CATEGORIES,
  ...EXPENSE_LARGE_CATEGORIES,
];

/** ID → 大項目の名前ルックアップ */
export const LARGE_CATEGORY_NAME_BY_ID: Record<number, string> = Object.fromEntries(
  ALL_LARGE_CATEGORIES.map((c) => [c.id, c.name]),
) as Record<number, string>;

/** 名前 → 大項目 ID のルックアップ */
export const LARGE_CATEGORY_ID_BY_NAME: Record<string, number> = Object.fromEntries(
  ALL_LARGE_CATEGORIES.map((c) => [c.name, c.id]),
) as Record<string, number>;

// ============================================================================
// カテゴリ名のユニオン型
// ============================================================================

export type IncomeCategoryName = (typeof INCOME_LARGE_CATEGORIES)[number]["name"];
export type ExpenseCategoryName = (typeof EXPENSE_LARGE_CATEGORIES)[number]["name"];
export type AssetCategoryName = (typeof ASSET_CATEGORIES)[number];
export type TransferCategoryName = typeof TRANSFER_CATEGORY;
export type TransferSubCategoryName = (typeof TRANSFER_SUBCATEGORIES)[number];

/** 全カテゴリ名（収入+支出+資産+振替） */
export type CategoryName =
  | IncomeCategoryName
  | ExpenseCategoryName
  | AssetCategoryName
  | TransferCategoryName;

// ============================================================================
// 振替カテゴリ判定ヘルパー（ブラウザ・サーバー共用）
// ============================================================================

export function isTransferCategory(category: string | null | undefined): boolean {
  return category?.trim() === TRANSFER_CATEGORY;
}

export function isEffectiveTransfer(tx: {
  isTransfer?: boolean | null;
  type?: string | null;
  category?: string | null;
}): boolean {
  return Boolean(tx.isTransfer || tx.type === "transfer" || isTransferCategory(tx.category));
}

const DASH_VARIANT_PATTERN = /[\uFF0D\u30FC\u2212\u2010-\u2015\uFE63\uFF70]/g;

function normalizeDescriptorForTransferCheck(description: string | null | undefined): string {
  return (description ?? "")
    .normalize("NFKC")
    .replace(DASH_VARIANT_PATTERN, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const TRANSFER_LIKE_DESCRIPTOR_PATTERNS: readonly RegExp[] = [
  /振込/,
  /フリコミ/,
  /ふりこみ/,
  /^ct[\s-]/,
  /ことら|コトラ/,
  /送金/,
  /^フリカエ(?:\s|$)/,
  /^口座振替/,
  /^atm(?:\s|$)/,
  /^カ-ド引(?:き)?落(?:とし)?/,
  /^クレジット引(?:き)?落(?:とし)?/,
  /^自振(?:\s|$)/,
  /^ライフカ-ド\s*\(カ/,
];

const CARD_OR_ACCOUNT_TRANSFER_PATTERNS: readonly RegExp[] = [
  /^口座振替/,
  /^フリカエ(?:\s|$)/,
  /^atm(?:\s|$)/,
  /カ-ド|クレジット|メルペイ|paypay|セゾン|ライフカ-ド|オリコ|ジャックス|エポス|楽天kc/,
];

export function isTransferLikeDescription(description: string | null | undefined): boolean {
  const normalized = normalizeDescriptorForTransferCheck(description);
  if (!normalized) return false;
  return TRANSFER_LIKE_DESCRIPTOR_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function suggestTransferSubCategory(
  description: string | null | undefined,
  currentCategory?: string | null,
): TransferSubCategoryName {
  const normalized = normalizeDescriptorForTransferCheck(description);
  if (normalized && CARD_OR_ACCOUNT_TRANSFER_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "カード返済・口座移動";
  }
  if (currentCategory === "住宅" || (normalized && /ことら|コトラ/.test(normalized))) {
    return "家族精算";
  }
  if (normalized && (/^ct[\s-]/.test(normalized) || /振込|フリコミ|ふりこみ/.test(normalized))) {
    return "カード返済・口座移動";
  }
  return "その他振替";
}
