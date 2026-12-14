import { and, asc, desc, eq } from "drizzle-orm";
import type { DbExecutor } from "../index";
import * as schema from "../schema/schema";
import { normalizeMerchantKey } from "../shared/merchant-normalization";
import { now } from "../utils";

// ============================================================================
// 1. transaction_category_overrides
// ============================================================================

export interface UpsertTransactionCategoryOverrideInput {
  mfId: string;
  category: string;
  subCategory: string;
  note?: string | null;
}

export async function upsertTransactionCategoryOverride(
  db: DbExecutor,
  input: UpsertTransactionCategoryOverrideInput,
) {
  const timestamp = now();
  await db
    .insert(schema.transactionCategoryOverrides)
    .values({
      mfId: input.mfId,
      category: input.category,
      subCategory: input.subCategory,
      note: input.note ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoUpdate({
      target: schema.transactionCategoryOverrides.mfId,
      set: {
        category: input.category,
        subCategory: input.subCategory,
        note: input.note ?? null,
        updatedAt: timestamp,
      },
    })
    .run();

  return getTransactionCategoryOverrideByMfId(db, input.mfId);
}

export async function getTransactionCategoryOverrideByMfId(db: DbExecutor, mfId: string) {
  return (
    (await db
      .select()
      .from(schema.transactionCategoryOverrides)
      .where(eq(schema.transactionCategoryOverrides.mfId, mfId))
      .get()) ?? null
  );
}

export async function listTransactionCategoryOverrides(db: DbExecutor) {
  return db
    .select()
    .from(schema.transactionCategoryOverrides)
    .orderBy(desc(schema.transactionCategoryOverrides.updatedAt))
    .all();
}

export async function deleteTransactionCategoryOverride(
  db: DbExecutor,
  mfId: string,
): Promise<boolean> {
  const result = await db
    .delete(schema.transactionCategoryOverrides)
    .where(eq(schema.transactionCategoryOverrides.mfId, mfId))
    .run();
  return result.rowsAffected > 0;
}

// ============================================================================
// 2. merchant_category_rules
// ============================================================================

export type MerchantRuleMatchType = "exact_normalized" | "regex" | "paypal_merchant";
export type MerchantRuleTxType = "expense" | "income" | "any";

export interface CreateMerchantCategoryRuleInput {
  matchType: MerchantRuleMatchType;
  pattern: string;
  txType?: MerchantRuleTxType;
  category: string;
  subCategory: string;
  priority?: number;
  enabled?: boolean;
  source: string;
}

export async function createMerchantCategoryRule(
  db: DbExecutor,
  input: CreateMerchantCategoryRuleInput,
) {
  const timestamp = now();
  const storedPattern =
    input.matchType === "regex" ? input.pattern : normalizeMerchantKey(input.pattern);

  const inserted = await db
    .insert(schema.merchantCategoryRules)
    .values({
      matchType: input.matchType,
      pattern: storedPattern,
      txType: input.txType ?? "any",
      category: input.category,
      subCategory: input.subCategory,
      priority: input.priority ?? 0,
      enabled: input.enabled ?? true,
      source: input.source,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .returning()
    .get();

  return inserted;
}

export async function listMerchantCategoryRules(
  db: DbExecutor,
  options?: { enabledOnly?: boolean },
) {
  const baseQuery = db.select().from(schema.merchantCategoryRules);
  if (options?.enabledOnly) {
    return baseQuery
      .where(eq(schema.merchantCategoryRules.enabled, true))
      .orderBy(desc(schema.merchantCategoryRules.priority), asc(schema.merchantCategoryRules.id))
      .all();
  }
  return baseQuery
    .orderBy(desc(schema.merchantCategoryRules.priority), asc(schema.merchantCategoryRules.id))
    .all();
}

export async function updateMerchantCategoryRule(
  db: DbExecutor,
  id: number,
  patch: Partial<CreateMerchantCategoryRuleInput>,
) {
  const timestamp = now();
  const updateValues: Partial<typeof schema.merchantCategoryRules.$inferInsert> = {
    updatedAt: timestamp,
  };
  if (patch.matchType !== undefined) updateValues.matchType = patch.matchType;
  if (patch.pattern !== undefined) {
    updateValues.pattern =
      patch.matchType === "regex" ? patch.pattern : normalizeMerchantKey(patch.pattern);
  }
  if (patch.txType !== undefined) updateValues.txType = patch.txType;
  if (patch.category !== undefined) updateValues.category = patch.category;
  if (patch.subCategory !== undefined) updateValues.subCategory = patch.subCategory;
  if (patch.priority !== undefined) updateValues.priority = patch.priority;
  if (patch.enabled !== undefined) updateValues.enabled = patch.enabled;
  if (patch.source !== undefined) updateValues.source = patch.source;

  return (
    (await db
      .update(schema.merchantCategoryRules)
      .set(updateValues)
      .where(eq(schema.merchantCategoryRules.id, id))
      .returning()
      .get()) ?? null
  );
}

export async function deleteMerchantCategoryRule(db: DbExecutor, id: number): Promise<boolean> {
  const result = await db
    .delete(schema.merchantCategoryRules)
    .where(eq(schema.merchantCategoryRules.id, id))
    .run();
  return result.rowsAffected > 0;
}

// ============================================================================
// 3. merchant_ai_classifications
// ============================================================================

export type MerchantAiStatus = "applied" | "needs_review" | "abstained" | "opaque" | "error";

export interface UpsertMerchantAiClassificationInput {
  normalizedMerchant: string;
  txType: "expense" | "income";
  category: string | null;
  subCategory: string | null;
  status: MerchantAiStatus;
  confidence: number | null;
  probabilitiesJson: string | null;
  isOpaque: boolean;
  model: string;
  promptVersion: string;
  classifiedAt?: string;
}

export async function upsertMerchantAiClassification(
  db: DbExecutor,
  input: UpsertMerchantAiClassificationInput,
) {
  const timestamp = now();
  const classifiedAt = input.classifiedAt ?? timestamp;
  const normalizedMerchant = normalizeMerchantKey(input.normalizedMerchant);

  await db
    .insert(schema.merchantAiClassifications)
    .values({
      normalizedMerchant,
      txType: input.txType,
      category: input.category,
      subCategory: input.subCategory,
      status: input.status,
      confidence: input.confidence,
      probabilitiesJson: input.probabilitiesJson,
      isOpaque: input.isOpaque,
      model: input.model,
      promptVersion: input.promptVersion,
      classifiedAt,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoUpdate({
      target: [
        schema.merchantAiClassifications.normalizedMerchant,
        schema.merchantAiClassifications.txType,
      ],
      set: {
        category: input.category,
        subCategory: input.subCategory,
        status: input.status,
        confidence: input.confidence,
        probabilitiesJson: input.probabilitiesJson,
        isOpaque: input.isOpaque,
        model: input.model,
        promptVersion: input.promptVersion,
        classifiedAt,
        updatedAt: timestamp,
      },
    })
    .run();

  return getMerchantAiClassification(db, normalizedMerchant, input.txType);
}

export async function getMerchantAiClassification(
  db: DbExecutor,
  normalizedMerchant: string,
  txType: "expense" | "income",
) {
  const key = normalizeMerchantKey(normalizedMerchant);
  return (
    (await db
      .select()
      .from(schema.merchantAiClassifications)
      .where(
        and(
          eq(schema.merchantAiClassifications.normalizedMerchant, key),
          eq(schema.merchantAiClassifications.txType, txType),
        ),
      )
      .get()) ?? null
  );
}

export async function listMerchantAiClassifications(
  db: DbExecutor,
  options?: { status?: MerchantAiStatus },
) {
  const baseQuery = db.select().from(schema.merchantAiClassifications);
  if (options?.status) {
    return baseQuery
      .where(eq(schema.merchantAiClassifications.status, options.status))
      .orderBy(desc(schema.merchantAiClassifications.classifiedAt))
      .all();
  }
  return baseQuery.orderBy(desc(schema.merchantAiClassifications.classifiedAt)).all();
}
