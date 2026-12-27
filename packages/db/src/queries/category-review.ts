import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, type Db, schema } from "../index";
import {
  deleteMerchantCategoryRule,
  listMerchantCategoryRules,
  upsertTransactionCategoryOverride,
  upsertUserMerchantCategoryRule,
  type UpsertTransactionCategoryOverrideInput,
  type UpsertUserMerchantCategoryRuleInput,
} from "../repositories/category-classifications";
import {
  loadCategoryResolutionContext,
  resolveEffectiveCategory,
  TRANSFER_CATEGORY_NAME,
  TRANSFER_SUBCATEGORIES,
} from "../shared/effective-category";
import { getAccountIdsForGroup, resolveGroupId } from "../shared/group-filter";
import { normalizeMerchantKey } from "../shared/merchant-normalization";

export type ReviewQueueStatus = "needs_review" | "opaque" | "abstained";

export interface ReviewCategoryCandidate {
  category: string;
  subCategory: string;
  probability: number;
}

export interface CategoryTaxonomyOption {
  category: string;
  subCategory: string;
}

export interface CategoryTaxonomyByType {
  expense: CategoryTaxonomyOption[];
  income: CategoryTaxonomyOption[];
}

export interface CategoryReviewQueueItem {
  mfId: string;
  date: string;
  amount: number;
  type: "expense" | "income";
  description: string;
  normalizedMerchant: string;
  accountName: string | null;
  rawCategory: string | null;
  rawSubCategory: string | null;
  status: ReviewQueueStatus;
  isOpaque: boolean;
  confidence: number | null;
  topCandidates: ReviewCategoryCandidate[];
  merchantTransactionCount: number;
}

export interface CategoryReviewQueueCounts {
  all: number;
  needs_review: number;
  opaque: number;
  abstained: number;
}

export interface CategoryReviewQueueResult {
  items: CategoryReviewQueueItem[];
  counts: CategoryReviewQueueCounts;
  taxonomy: CategoryTaxonomyByType;
}

const TRANSFER_TAXONOMY: readonly CategoryTaxonomyOption[] = TRANSFER_SUBCATEGORIES.map(
  (subCategory) => ({
    category: TRANSFER_CATEGORY_NAME,
    subCategory,
  }),
);

const DEFAULT_EXPENSE_TAXONOMY: readonly CategoryTaxonomyOption[] = [
  { category: "食費", subCategory: "食料品" },
  { category: "食費", subCategory: "外食" },
  { category: "食費", subCategory: "カフェ" },
  { category: "日用品", subCategory: "日用品" },
  { category: "日用品", subCategory: "ドラッグストア" },
  { category: "通信費", subCategory: "情報サービス" },
  { category: "デジタル", subCategory: "アプリ課金" },
  { category: "通信費", subCategory: "携帯電話" },
  { category: "通信費", subCategory: "インターネット" },
  { category: "通信費", subCategory: "放送視聴料" },
  { category: "教養・教育", subCategory: "書籍" },
  { category: "教養・教育", subCategory: "習い事" },
  { category: "教養・教育", subCategory: "学費" },
  { category: "教養・教育", subCategory: "新聞" },
  { category: "趣味・娯楽", subCategory: "映画・音楽・ゲーム" },
  { category: "趣味・娯楽", subCategory: "旅行" },
  { category: "趣味・娯楽", subCategory: "レジャー" },
  { category: "趣味・娯楽", subCategory: "趣味" },
  { category: "交通費", subCategory: "電車" },
  { category: "交通費", subCategory: "タクシー" },
  { category: "交通費", subCategory: "バス" },
  { category: "交通費", subCategory: "飛行機" },
  { category: "自動車", subCategory: "駐車場" },
  { category: "自動車", subCategory: "ガソリン" },
  { category: "衣服・美容", subCategory: "衣服" },
  { category: "衣服・美容", subCategory: "美容院・理髪" },
  { category: "健康・医療", subCategory: "医療費" },
  { category: "健康・医療", subCategory: "薬" },
  { category: "健康・医療", subCategory: "ボディケア" },
  { category: "特別な支出", subCategory: "家具・家電" },
  { category: "水道・光熱費", subCategory: "電気代" },
  { category: "水道・光熱費", subCategory: "ガス代" },
  { category: "水道・光熱費", subCategory: "水道代" },
  { category: "住宅", subCategory: "家賃・地代" },
  { category: "交際費", subCategory: "交際費" },
  { category: "交際費", subCategory: "プレゼント" },
  { category: "保険", subCategory: "生命保険" },
  { category: "税・社会保障", subCategory: "その他税・社会保障" },
  { category: "現金・カード", subCategory: "ATM引き出し" },
  { category: "その他", subCategory: "雑費" },
  ...TRANSFER_TAXONOMY,
];

const DEFAULT_INCOME_TAXONOMY: readonly CategoryTaxonomyOption[] = [
  { category: "収入", subCategory: "給与" },
  { category: "収入", subCategory: "事業所得" },
  { category: "収入", subCategory: "利息" },
  { category: "収入", subCategory: "配当金" },
  { category: "収入", subCategory: "その他入金" },
  ...TRANSFER_TAXONOMY,
];

const STATUS_PRIORITY: Record<ReviewQueueStatus, number> = {
  needs_review: 1,
  opaque: 2,
  abstained: 3,
};

/**
 * Parse top-2 `(category, subCategory, probability)` candidates from stored `probabilities_json`.
 * Ignores `opaque_or_unknown` and malformed entries.
 */
export function parseTopCandidatesFromProbabilitiesJson(
  probabilitiesJson: string | null | undefined,
  fallback?: {
    category: string | null;
    subCategory: string | null;
    confidence: number | null;
    isOpaque: boolean;
  },
  limit = 2,
): ReviewCategoryCandidate[] {
  const candidates: ReviewCategoryCandidate[] = [];

  if (probabilitiesJson) {
    try {
      const parsed: unknown = JSON.parse(probabilitiesJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, rawProb] of Object.entries(parsed as Record<string, unknown>)) {
          if (key === "opaque_or_unknown") continue;
          if (typeof rawProb !== "number" || !Number.isFinite(rawProb) || rawProb <= 0) continue;
          const slashIdx = key.indexOf("/");
          if (slashIdx <= 0 || slashIdx === key.length - 1) continue;
          const category = key.slice(0, slashIdx).trim();
          const subCategory = key.slice(slashIdx + 1).trim();
          if (!category || !subCategory || category === "未分類") continue;
          candidates.push({ category, subCategory, probability: rawProb });
        }
      }
    } catch {
      // Ignore malformed JSON and fall back cleanly.
    }
  }

  if (candidates.length > 0) {
    return candidates
      .sort((a, b) => b.probability - a.probability || a.category.localeCompare(b.category, "ja"))
      .slice(0, limit);
  }

  if (
    fallback &&
    !fallback.isOpaque &&
    fallback.category &&
    fallback.category !== "未分類" &&
    fallback.subCategory
  ) {
    return [
      {
        category: fallback.category,
        subCategory: fallback.subCategory,
        probability: fallback.confidence ?? 0,
      },
    ];
  }

  return [];
}

function buildTaxonomy(
  txRows: ReadonlyArray<{
    type: string;
    category: string | null;
    subCategory: string | null;
  }>,
): CategoryTaxonomyByType {
  const expenseMap = new Map<string, CategoryTaxonomyOption>();
  const incomeMap = new Map<string, CategoryTaxonomyOption>();

  for (const pair of DEFAULT_EXPENSE_TAXONOMY) {
    expenseMap.set(`${pair.category}\0${pair.subCategory}`, pair);
  }
  for (const pair of DEFAULT_INCOME_TAXONOMY) {
    incomeMap.set(`${pair.category}\0${pair.subCategory}`, pair);
  }

  for (const row of txRows) {
    if (!row.category || row.category === "未分類" || !row.subCategory) continue;
    const key = `${row.category}\0${row.subCategory}`;
    if (row.type === "income") {
      if (!incomeMap.has(key)) {
        incomeMap.set(key, { category: row.category, subCategory: row.subCategory });
      }
    } else if (row.type === "expense") {
      if (!expenseMap.has(key)) {
        expenseMap.set(key, { category: row.category, subCategory: row.subCategory });
      }
    }
  }

  return {
    expense: Array.from(expenseMap.values()),
    income: Array.from(incomeMap.values()),
  };
}

function makeMerchantTypeKey(normalizedMerchant: string, txType: "expense" | "income"): string {
  return `${normalizedMerchant}\0${txType}`;
}

export async function getCategoryReviewQueue(
  options?: { groupId?: string },
  db: Db = getDb(),
): Promise<CategoryReviewQueueResult> {
  const groupId = await resolveGroupId(db, options?.groupId);
  const accountIds = groupId ? await getAccountIdsForGroup(db, groupId) : [];

  if (groupId && accountIds.length === 0) {
    return {
      items: [],
      counts: { all: 0, needs_review: 0, opaque: 0, abstained: 0 },
      taxonomy: buildTaxonomy([]),
    };
  }

  const [txRows, categoryContext, aiRows] = await Promise.all([
    groupId
      ? db
          .select({
            mfId: schema.transactions.mfId,
            date: schema.transactions.date,
            amount: schema.transactions.amount,
            type: schema.transactions.type,
            description: schema.transactions.description,
            category: schema.transactions.category,
            subCategory: schema.transactions.subCategory,
            isTransfer: schema.transactions.isTransfer,
            accountName: schema.accounts.name,
          })
          .from(schema.transactions)
          .leftJoin(schema.accounts, eq(schema.accounts.id, schema.transactions.accountId))
          .where(
            and(
              inArray(schema.transactions.accountId, accountIds),
              eq(schema.transactions.isTransfer, false),
            ),
          )
          .orderBy(desc(schema.transactions.date))
          .all()
      : db
          .select({
            mfId: schema.transactions.mfId,
            date: schema.transactions.date,
            amount: schema.transactions.amount,
            type: schema.transactions.type,
            description: schema.transactions.description,
            category: schema.transactions.category,
            subCategory: schema.transactions.subCategory,
            isTransfer: schema.transactions.isTransfer,
            accountName: schema.accounts.name,
          })
          .from(schema.transactions)
          .leftJoin(schema.accounts, eq(schema.accounts.id, schema.transactions.accountId))
          .where(eq(schema.transactions.isTransfer, false))
          .orderBy(desc(schema.transactions.date))
          .all(),
    loadCategoryResolutionContext(db),
    db.select().from(schema.merchantAiClassifications).all(),
  ]);

  const taxonomy = buildTaxonomy(txRows);

  const aiByKey = new Map<string, (typeof aiRows)[number]>();
  for (const row of aiRows) {
    aiByKey.set(makeMerchantTypeKey(row.normalizedMerchant, row.txType), row);
  }

  // First pass: collect unresolved items and count occurrences per (normalizedMerchant, txType)
  const pendingEntries: Array<{
    tx: (typeof txRows)[number];
    txType: "expense" | "income";
    normalizedMerchant: string;
    status: ReviewQueueStatus;
    isOpaque: boolean;
    confidence: number | null;
    topCandidates: ReviewCategoryCandidate[];
  }> = [];
  const merchantCounts = new Map<string, number>();

  for (const tx of txRows) {
    if (tx.type !== "expense" && tx.type !== "income") continue;
    const txType: "expense" | "income" = tx.type;

    const resolved = resolveEffectiveCategory(tx, categoryContext);
    // Already resolved via explicit per-tx override, deterministic/user rule, or applied AI
    if (resolved.source !== "raw") continue;

    const normalizedMerchant = normalizeMerchantKey(tx.description);
    const key = makeMerchantTypeKey(normalizedMerchant, txType);
    const aiRow = normalizedMerchant ? aiByKey.get(key) : undefined;

    let status: ReviewQueueStatus | null = null;
    let isOpaque = false;

    if (aiRow?.status === "opaque" || aiRow?.isOpaque) {
      status = "opaque";
      isOpaque = true;
    } else if (aiRow?.status === "needs_review") {
      status = "needs_review";
    } else if (aiRow?.status === "abstained" || aiRow?.status === "error") {
      status = "abstained";
    } else if (!tx.category || tx.category === "未分類") {
      status = "abstained";
    }

    if (!status) continue;

    merchantCounts.set(key, (merchantCounts.get(key) ?? 0) + 1);
    const topCandidates = aiRow
      ? parseTopCandidatesFromProbabilitiesJson(aiRow.probabilitiesJson, {
          category: aiRow.category,
          subCategory: aiRow.subCategory,
          confidence: aiRow.confidence,
          isOpaque,
        })
      : [];

    pendingEntries.push({
      tx,
      txType,
      normalizedMerchant,
      status,
      isOpaque,
      confidence: aiRow?.confidence ?? null,
      topCandidates,
    });
  }

  const counts: CategoryReviewQueueCounts = {
    all: pendingEntries.length,
    needs_review: 0,
    opaque: 0,
    abstained: 0,
  };

  const items: CategoryReviewQueueItem[] = pendingEntries.map((entry) => {
    counts[entry.status] += 1;
    const key = makeMerchantTypeKey(entry.normalizedMerchant, entry.txType);
    return {
      mfId: entry.tx.mfId,
      date: entry.tx.date,
      amount: entry.tx.amount,
      type: entry.txType,
      description: entry.tx.description ?? "",
      normalizedMerchant: entry.normalizedMerchant,
      accountName: entry.tx.accountName ?? null,
      rawCategory: entry.tx.category,
      rawSubCategory: entry.tx.subCategory,
      status: entry.status,
      isOpaque: entry.isOpaque,
      confidence: entry.confidence,
      topCandidates: entry.topCandidates,
      merchantTransactionCount: merchantCounts.get(key) ?? 1,
    };
  });

  // Sort by status priority -> merchant occurrence count DESC -> date DESC -> mfId ASC
  items.sort((a, b) => {
    const priDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
    if (priDiff !== 0) return priDiff;
    const countDiff = b.merchantTransactionCount - a.merchantTransactionCount;
    if (countDiff !== 0) return countDiff;
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    return a.mfId.localeCompare(b.mfId);
  });

  return { items, counts, taxonomy };
}

export async function getCategoryReviewQueueCount(
  groupId?: string,
  db: Db = getDb(),
): Promise<number> {
  const result = await getCategoryReviewQueue({ groupId }, db);
  return result.counts.all;
}

export async function resolveCategoryReviewTransaction(
  input: UpsertTransactionCategoryOverrideInput,
  db: Db = getDb(),
) {
  return upsertTransactionCategoryOverride(db, input);
}

export async function resolveCategoryReviewTransactionsBulk(
  inputs: ReadonlyArray<UpsertTransactionCategoryOverrideInput>,
  db: Db = getDb(),
) {
  const results = [];
  for (const input of inputs) {
    results.push(await upsertTransactionCategoryOverride(db, input));
  }
  return results;
}

export async function resolveCategoryReviewMerchantRule(
  input: UpsertUserMerchantCategoryRuleInput,
  db: Db = getDb(),
) {
  return upsertUserMerchantCategoryRule(db, input);
}

export async function listCategoryReviewUserRules(db: Db = getDb()) {
  const rules = await listMerchantCategoryRules(db);
  return rules.filter((rule) => rule.source === "user");
}

export async function deleteCategoryReviewMerchantRule(id: number, db: Db = getDb()) {
  return deleteMerchantCategoryRule(db, id);
}
