import {
  deleteCategoryReviewMerchantRule,
  resolveCategoryReviewMerchantRule,
  resolveCategoryReviewTransaction,
  resolveCategoryReviewTransactionsBulk,
} from "@mf-dashboard/db/queries/category-review";
import { normalizeMerchantKey } from "@mf-dashboard/db/shared/merchant-normalization";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "../../../../lib/request-security";

const resolveTransactionSchema = z.object({
  mode: z.literal("transaction"),
  mfId: z.string().trim().min(1).max(128),
  category: z.string().trim().min(1).max(64),
  subCategory: z.string().trim().min(1).max(64),
  note: z.string().trim().max(500).optional(),
});

const resolveBulkTransactionsSchema = z.object({
  mode: z.literal("bulk_transaction"),
  mfIds: z.array(z.string().trim().min(1).max(128)).min(1).max(200),
  category: z.string().trim().min(1).max(64),
  subCategory: z.string().trim().min(1).max(64),
  note: z.string().trim().max(500).optional(),
});

const resolveBulkOverridesSchema = z.object({
  mode: z.literal("bulk_overrides"),
  entries: z
    .array(
      z.object({
        mfId: z.string().trim().min(1).max(128),
        category: z.string().trim().min(1).max(64),
        subCategory: z.string().trim().min(1).max(64),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .min(1)
    .max(200),
});

const resolveMerchantRuleSchema = z.object({
  mode: z.literal("merchant_rule"),
  normalizedMerchant: z.string().trim().min(1).max(256),
  matchType: z.enum(["exact_normalized", "regex"]).optional(),
  txType: z.enum(["expense", "income", "any"]),
  category: z.string().trim().min(1).max(64),
  subCategory: z.string().trim().min(1).max(64),
});

const deleteMerchantRuleSchema = z.object({
  mode: z.literal("delete_rule"),
  ruleId: z.number().int().positive(),
});

const resolveRequestSchema = z.discriminatedUnion("mode", [
  resolveTransactionSchema,
  resolveBulkTransactionsSchema,
  resolveBulkOverridesSchema,
  resolveMerchantRuleSchema,
  deleteMerchantRuleSchema,
]);

function validateMutationRequest(request: Request): NextResponse | null {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "invalid origin" }, { status: 403 });
  }

  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return NextResponse.json({ error: "application/json required" }, { status: 415 });
  }

  return null;
}

export async function POST(request: Request) {
  if (process.env.VERCEL === "1") {
    return NextResponse.json({ error: "not available in demo" }, { status: 403 });
  }

  const invalidMutation = validateMutationRequest(request);
  if (invalidMutation) return invalidMutation;

  const rawBody = await request.json().catch(() => null);
  const parsed = resolveRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid request", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const data = parsed.data;

  if (data.mode === "transaction") {
    const override = await resolveCategoryReviewTransaction({
      mfId: data.mfId,
      category: data.category,
      subCategory: data.subCategory,
      note: data.note,
    });
    revalidatePath("/", "layout");
    return NextResponse.json({ mode: "transaction", override }, { status: 200 });
  }

  if (data.mode === "bulk_transaction") {
    const uniqueIds = Array.from(new Set(data.mfIds));
    const overrides = await resolveCategoryReviewTransactionsBulk(
      uniqueIds.map((mfId) => ({
        mfId,
        category: data.category,
        subCategory: data.subCategory,
        note: data.note,
      })),
    );
    revalidatePath("/", "layout");
    return NextResponse.json(
      { mode: "bulk_transaction", count: overrides.length, overrides },
      { status: 200 },
    );
  }

  if (data.mode === "bulk_overrides") {
    const deduped = new Map<string, (typeof data.entries)[number]>();
    for (const entry of data.entries) {
      deduped.set(entry.mfId, entry);
    }
    const overrides = await resolveCategoryReviewTransactionsBulk(
      Array.from(deduped.values()).map((entry) => ({
        mfId: entry.mfId,
        category: entry.category,
        subCategory: entry.subCategory,
        note: entry.note,
      })),
    );
    revalidatePath("/", "layout");
    return NextResponse.json(
      { mode: "bulk_overrides", count: overrides.length, overrides },
      { status: 200 },
    );
  }

  if (data.mode === "delete_rule") {
    const deleted = await deleteCategoryReviewMerchantRule(data.ruleId);
    revalidatePath("/", "layout");
    return NextResponse.json(
      { mode: "delete_rule", deleted, ruleId: data.ruleId },
      { status: 200 },
    );
  }

  const matchType = data.matchType ?? "exact_normalized";
  if (matchType === "regex") {
    try {
      new RegExp(data.normalizedMerchant, "i");
    } catch {
      return NextResponse.json({ error: "invalid regex pattern" }, { status: 400 });
    }
    const rule = await resolveCategoryReviewMerchantRule({
      normalizedMerchant: data.normalizedMerchant,
      matchType: "regex",
      txType: data.txType,
      category: data.category,
      subCategory: data.subCategory,
    });
    revalidatePath("/", "layout");
    return NextResponse.json({ mode: "merchant_rule", rule }, { status: 200 });
  }

  const normalizedKey = normalizeMerchantKey(data.normalizedMerchant);
  if (!normalizedKey) {
    return NextResponse.json({ error: "invalid normalizedMerchant" }, { status: 400 });
  }

  const rule = await resolveCategoryReviewMerchantRule({
    normalizedMerchant: normalizedKey,
    txType: data.txType,
    category: data.category,
    subCategory: data.subCategory,
  });
  revalidatePath("/", "layout");
  return NextResponse.json({ mode: "merchant_rule", rule }, { status: 200 });
}
