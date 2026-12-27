import { asc, desc, eq } from "drizzle-orm";
import type { Db } from "../index";
import * as schema from "../schema/schema";
import { extractPaypalMerchant, normalizeMerchantKey } from "./merchant-normalization";

export type CategoryResolutionSource = "override" | "rule" | "ai" | "raw";

export const TRANSFER_CATEGORY_NAME = "振替" as const;

export const TRANSFER_SUBCATEGORIES = ["カード返済・口座移動", "家族精算", "その他振替"] as const;

export type TransferSubCategory = (typeof TRANSFER_SUBCATEGORIES)[number];

export function isTransferCategory(category: string | null | undefined): boolean {
  return category?.trim() === TRANSFER_CATEGORY_NAME;
}

export function isEffectiveTransfer(tx: {
  isTransfer?: boolean | null;
  type?: string | null;
  category?: string | null;
}): boolean {
  return Boolean(tx.isTransfer || tx.type === "transfer" || isTransferCategory(tx.category));
}

const TRANSFER_LIKE_PATTERNS: readonly RegExp[] = [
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
  /^(?:ライフカ-ド\s*\(カ)/,
];

const CARD_OR_ACCOUNT_TRANSFER_PATTERNS: readonly RegExp[] = [
  /^口座振替/,
  /^フリカエ(?:\s|$)/,
  /^atm(?:\s|$)/,
  /カ-ド|クレジット|メルペイ|paypay|セゾン|ライフカ-ド|オリコ|ジャックス|エポス|楽天kc/,
];

/**
 * Detect descriptions that commonly represent card repayments, inter-account transfers,
 * or person-to-person remittances (without storing any personal names).
 */
export function isTransferLikeDescription(description: string | null | undefined): boolean {
  const normalized = normalizeMerchantKey(description);
  if (!normalized) return false;
  return TRANSFER_LIKE_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Suggest a default transfer subcategory for 1-click UI actions.
 */
export function suggestTransferSubCategory(
  description: string | null | undefined,
  currentCategory?: string | null,
): TransferSubCategory {
  const normalized = normalizeMerchantKey(description);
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

export interface EffectiveCategoryResult {
  category: string | null;
  subCategory: string | null;
  source: CategoryResolutionSource;
}

interface CompiledMerchantRule {
  id: number;
  matchType: "exact_normalized" | "regex" | "paypal_merchant";
  pattern: string;
  txType: "expense" | "income" | "any";
  category: string;
  subCategory: string;
  priority: number;
  regex: RegExp | null;
}

export interface CategoryResolutionContext {
  overridesByMfId: Map<string, { category: string; subCategory: string }>;
  rules: CompiledMerchantRule[];
  aiByMerchantAndType: Map<string, { category: string; subCategory: string | null }>;
}

export interface ResolvableTransaction {
  mfId: string;
  description: string | null;
  type: string;
  isTransfer: boolean;
  category: string | null;
  subCategory: string | null;
}

function makeAiKey(normalizedMerchant: string, txType: "expense" | "income"): string {
  return `${normalizedMerchant}\0${txType}`;
}

function compileRuleRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, "i");
  } catch {
    return null;
  }
}

export function createCategoryResolutionContext(input: {
  overrides: Array<{ mfId: string; category: string; subCategory: string }>;
  rules: Array<{
    id: number;
    matchType: "exact_normalized" | "regex" | "paypal_merchant";
    pattern: string;
    txType: "expense" | "income" | "any";
    category: string;
    subCategory: string;
    priority: number;
    enabled: boolean;
  }>;
  aiClassifications: Array<{
    normalizedMerchant: string;
    txType: "expense" | "income";
    category: string | null;
    subCategory: string | null;
    status: "applied" | "needs_review" | "abstained" | "opaque" | "error";
    isOpaque: boolean;
  }>;
}): CategoryResolutionContext {
  const overridesByMfId = new Map<string, { category: string; subCategory: string }>();
  for (const row of input.overrides) {
    overridesByMfId.set(row.mfId, { category: row.category, subCategory: row.subCategory });
  }

  const rules: CompiledMerchantRule[] = input.rules
    .filter((rule) => rule.enabled)
    .sort((a, b) => b.priority - a.priority || a.id - b.id)
    .map((rule) => ({
      id: rule.id,
      matchType: rule.matchType,
      pattern: rule.matchType === "regex" ? rule.pattern : normalizeMerchantKey(rule.pattern),
      txType: rule.txType,
      category: rule.category,
      subCategory: rule.subCategory,
      priority: rule.priority,
      regex: rule.matchType === "regex" ? compileRuleRegex(rule.pattern) : null,
    }));

  const aiByMerchantAndType = new Map<string, { category: string; subCategory: string | null }>();
  for (const row of input.aiClassifications) {
    if (row.status !== "applied" || row.isOpaque || !row.category) continue;
    const key = makeAiKey(row.normalizedMerchant, row.txType);
    aiByMerchantAndType.set(key, { category: row.category, subCategory: row.subCategory });
  }

  return { overridesByMfId, rules, aiByMerchantAndType };
}

export async function loadCategoryResolutionContext(db: Db): Promise<CategoryResolutionContext> {
  const [overrides, rules, aiClassifications] = await Promise.all([
    db
      .select({
        mfId: schema.transactionCategoryOverrides.mfId,
        category: schema.transactionCategoryOverrides.category,
        subCategory: schema.transactionCategoryOverrides.subCategory,
      })
      .from(schema.transactionCategoryOverrides)
      .all(),
    db
      .select({
        id: schema.merchantCategoryRules.id,
        matchType: schema.merchantCategoryRules.matchType,
        pattern: schema.merchantCategoryRules.pattern,
        txType: schema.merchantCategoryRules.txType,
        category: schema.merchantCategoryRules.category,
        subCategory: schema.merchantCategoryRules.subCategory,
        priority: schema.merchantCategoryRules.priority,
        enabled: schema.merchantCategoryRules.enabled,
      })
      .from(schema.merchantCategoryRules)
      .where(eq(schema.merchantCategoryRules.enabled, true))
      .orderBy(desc(schema.merchantCategoryRules.priority), asc(schema.merchantCategoryRules.id))
      .all(),
    db
      .select({
        normalizedMerchant: schema.merchantAiClassifications.normalizedMerchant,
        txType: schema.merchantAiClassifications.txType,
        category: schema.merchantAiClassifications.category,
        subCategory: schema.merchantAiClassifications.subCategory,
        status: schema.merchantAiClassifications.status,
        isOpaque: schema.merchantAiClassifications.isOpaque,
      })
      .from(schema.merchantAiClassifications)
      .where(eq(schema.merchantAiClassifications.status, "applied"))
      .all(),
  ]);

  return createCategoryResolutionContext({ overrides, rules, aiClassifications });
}

/**
 * Resolve effective category following strict precedence:
 * 1) transaction_category_overrides (mf_id)
 * 2) merchant_category_rules (enabled, highest priority)
 * 3) merchant_ai_classifications (status === 'applied', !isOpaque)
 * 4) raw transactions.category / sub_category
 */
export function resolveEffectiveCategory(
  tx: ResolvableTransaction,
  context: CategoryResolutionContext,
): EffectiveCategoryResult {
  // 1) Explicit per-transaction override by mf_id always wins.
  const override = context.overridesByMfId.get(tx.mfId);
  if (override) {
    return {
      category: override.category,
      subCategory: override.subCategory,
      source: "override",
    };
  }

  // Transfers without an explicit mf_id override keep their raw category.
  if (tx.isTransfer || (tx.type !== "expense" && tx.type !== "income")) {
    return {
      category: tx.category,
      subCategory: tx.subCategory,
      source: "raw",
    };
  }

  const normalized = normalizeMerchantKey(tx.description);
  const paypalMerchant = extractPaypalMerchant(tx.description);

  // 2) Enabled merchant rules in priority DESC order.
  if (normalized.length > 0) {
    for (const rule of context.rules) {
      if (rule.txType !== "any" && rule.txType !== tx.type) continue;

      let matched = false;
      if (rule.matchType === "exact_normalized") {
        matched = normalized === rule.pattern;
      } else if (rule.matchType === "paypal_merchant") {
        matched = paypalMerchant !== null && paypalMerchant === rule.pattern;
      } else if (rule.matchType === "regex") {
        matched = rule.regex !== null && rule.regex.test(normalized);
      }

      if (matched) {
        return {
          category: rule.category,
          subCategory: rule.subCategory,
          source: "rule",
        };
      }
    }

    // 3) Applied AI classification for (normalizedMerchant, txType).
    const aiMatch = context.aiByMerchantAndType.get(makeAiKey(normalized, tx.type));
    if (aiMatch) {
      return {
        category: aiMatch.category,
        subCategory: aiMatch.subCategory,
        source: "ai",
      };
    }
  }

  // 4) Raw MF-scraped category.
  return {
    category: tx.category,
    subCategory: tx.subCategory,
    source: "raw",
  };
}
