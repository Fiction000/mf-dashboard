import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Db, schema } from "../index";
import {
  upsertMerchantAiClassification,
  upsertSeedMerchantCategoryRules,
  upsertUserMerchantCategoryRule,
} from "../repositories/category-classifications";
import { closeTestDb, createTestDb, createTestGroup, resetTestDb } from "../test-helpers";
import {
  deleteCategoryReviewMerchantRule,
  getCategoryReviewQueue,
  getCategoryReviewQueueCount,
  listCategoryReviewUserRules,
  parseTopCandidatesFromProbabilitiesJson,
  resolveCategoryReviewMerchantRule,
  resolveCategoryReviewTransaction,
} from "./category-review";

describe("category-review query", () => {
  let db: Db;
  let groupId: string;
  let accountId: number;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(() => {
    closeTestDb(db);
  });

  beforeEach(async () => {
    await resetTestDb(db);
    groupId = await createTestGroup(db);
    const now = new Date().toISOString();

    const account = await db
      .insert(schema.accounts)
      .values({
        mfId: "acc-review-1",
        name: "Card A",
        type: "自動連携",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    accountId = account.id;

    await db
      .insert(schema.groupAccounts)
      .values({
        groupId,
        accountId,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });

  test("parseTopCandidatesFromProbabilitiesJson parses top 2 pairs and excludes opaque_or_unknown", () => {
    const json = JSON.stringify({
      opaque_or_unknown: 0.45,
      "食費/カフェ": 0.35,
      "食費/外食": 0.15,
      "日用品/日用品": 0.05,
    });
    expect(parseTopCandidatesFromProbabilitiesJson(json)).toEqual([
      { category: "食費", subCategory: "カフェ", probability: 0.35 },
      { category: "食費", subCategory: "外食", probability: 0.15 },
    ]);

    expect(
      parseTopCandidatesFromProbabilitiesJson("not-json", {
        category: "通信費",
        subCategory: "情報サービス",
        confidence: 0.72,
        isOpaque: false,
      }),
    ).toEqual([{ category: "通信費", subCategory: "情報サービス", probability: 0.72 }]);

    expect(
      parseTopCandidatesFromProbabilitiesJson(null, {
        category: "日用品",
        subCategory: "日用品",
        confidence: 1,
        isOpaque: true,
      }),
    ).toEqual([]);
  });

  test("returns needs_review, opaque, abstained, and unresolved uncategorized items ordered by priority/count/recency", async () => {
    const now = new Date().toISOString();
    await db
      .insert(schema.transactions)
      .values([
        {
          mfId: "tx-applied",
          date: "2026-12-10",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "Applied Merchant",
          amount: 1200,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          mfId: "tx-review-1",
          date: "2026-12-08",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "Review Shop/iD",
          amount: 900,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          mfId: "tx-review-2",
          date: "2026-12-11",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "Review Shop/NFC",
          amount: 1100,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          mfId: "tx-opaque-1",
          date: "2026-12-09",
          accountId,
          category: "日用品",
          subCategory: "日用品",
          description: "AMAZON.CO.JP",
          amount: 3400,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          mfId: "tx-uncat-raw",
          date: "2026-12-12",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "振込 User A",
          amount: 5000,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          mfId: "tx-raw-known",
          date: "2026-12-07",
          accountId,
          category: "交通費",
          subCategory: "電車",
          description: "Known Transit",
          amount: 420,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    await upsertMerchantAiClassification(db, {
      normalizedMerchant: "applied merchant",
      txType: "expense",
      category: "通信費",
      subCategory: "情報サービス",
      status: "applied",
      confidence: 0.96,
      probabilitiesJson: JSON.stringify({ "通信費/情報サービス": 0.96 }),
      isOpaque: false,
      model: "gemini-decision-1",
      promptVersion: "v1.0.0",
    });
    await upsertMerchantAiClassification(db, {
      normalizedMerchant: "review shop",
      txType: "expense",
      category: "食費",
      subCategory: "カフェ",
      status: "needs_review",
      confidence: 0.72,
      probabilitiesJson: JSON.stringify({
        "食費/カフェ": 0.72,
        "食費/外食": 0.21,
        "日用品/日用品": 0.04,
      }),
      isOpaque: false,
      model: "gemini-decision-1",
      promptVersion: "v1.0.0",
    });
    await upsertMerchantAiClassification(db, {
      normalizedMerchant: "amazon.co.jp",
      txType: "expense",
      category: null,
      subCategory: null,
      status: "opaque",
      confidence: 1,
      probabilitiesJson: null,
      isOpaque: true,
      model: "tier1_opaque",
      promptVersion: "v1.0.0",
    });

    const queue = await getCategoryReviewQueue({ groupId }, db);
    expect(queue.counts).toEqual({
      all: 4,
      needs_review: 2,
      opaque: 1,
      abstained: 1,
    });
    expect(queue.items.map((i) => i.mfId)).toEqual([
      "tx-review-2",
      "tx-review-1",
      "tx-opaque-1",
      "tx-uncat-raw",
    ]);
    expect(queue.items[0]?.topCandidates).toEqual([
      { category: "食費", subCategory: "カフェ", probability: 0.72 },
      { category: "食費", subCategory: "外食", probability: 0.21 },
    ]);
    expect(queue.items[0]?.merchantTransactionCount).toBe(2);
    expect(queue.items[2]?.isOpaque).toBe(true);
    expect(queue.taxonomy.expense.length).toBeGreaterThan(10);
    expect(queue.taxonomy.income.length).toBeGreaterThan(3);

    // Resolving a single opaque transaction removes only that transaction
    await resolveCategoryReviewTransaction(
      { mfId: "tx-opaque-1", category: "教養・教育", subCategory: "書籍" },
      db,
    );
    expect(await getCategoryReviewQueueCount(groupId, db)).toBe(3);

    // Promoting a merchant rule resolves all transactions for that normalized merchant
    await resolveCategoryReviewMerchantRule(
      {
        normalizedMerchant: "review shop",
        txType: "expense",
        category: "食費",
        subCategory: "カフェ",
      },
      db,
    );
    const afterRule = await getCategoryReviewQueue({ groupId }, db);
    expect(afterRule.items.map((i) => i.mfId)).toEqual(["tx-uncat-raw"]);
  });

  test("upsertSeedMerchantCategoryRules is idempotent and preserves user rules", async () => {
    const userRule = await upsertUserMerchantCategoryRule(db, {
      normalizedMerchant: "Cafe Alpha",
      txType: "expense",
      category: "交際費",
      subCategory: "交際費",
    });
    expect(userRule.priority).toBe(1000);
    expect(userRule.source).toBe("user");

    // Re-upserting user rule converges without duplicates
    const updatedUser = await upsertUserMerchantCategoryRule(db, {
      normalizedMerchant: "Cafe Alpha/iD",
      txType: "expense",
      category: "食費",
      subCategory: "カフェ",
    });
    expect(updatedUser.id).toBe(userRule.id);
    expect(updatedUser.category).toBe("食費");

    const seedInput = [
      {
        matchType: "exact_normalized" as const,
        pattern: "cafe alpha",
        txType: "expense" as const,
        category: "食費",
        subCategory: "外食",
        priority: 100,
      },
      {
        matchType: "regex" as const,
        pattern: "^セブン-イレブン",
        txType: "expense" as const,
        category: "食費",
        subCategory: "食料品",
        priority: 100,
      },
    ];

    const first = await upsertSeedMerchantCategoryRules(db, seedInput);
    expect(first).toEqual({ inserted: 2, updated: 0, unchanged: 0 });

    const second = await upsertSeedMerchantCategoryRules(db, seedInput);
    expect(second).toEqual({ inserted: 0, updated: 0, unchanged: 2 });

    const allRules = await db.select().from(schema.merchantCategoryRules).all();
    const userRules = allRules.filter((r) => r.source === "user");
    const seedRules = allRules.filter((r) => r.source === "seed");
    expect(userRules).toHaveLength(1);
    expect(userRules[0]?.subCategory).toBe("カフェ");
    expect(seedRules).toHaveLength(2);
  });

  test("includes 振替 taxonomy options and supports regex/any user transfer rule CRUD", async () => {
    const queue = await getCategoryReviewQueue({ groupId }, db);
    expect(queue.taxonomy.expense).toEqual(
      expect.arrayContaining([
        { category: "振替", subCategory: "カード返済・口座移動" },
        { category: "振替", subCategory: "家族精算" },
        { category: "振替", subCategory: "その他振替" },
      ]),
    );
    expect(queue.taxonomy.income).toEqual(
      expect.arrayContaining([
        { category: "振替", subCategory: "カード返済・口座移動" },
        { category: "振替", subCategory: "家族精算" },
        { category: "振替", subCategory: "その他振替" },
      ]),
    );

    const rule = await resolveCategoryReviewMerchantRule(
      {
        normalizedMerchant: "^(?:振込\\*|ことら送金\\s+)user a$",
        matchType: "regex",
        txType: "any",
        category: "振替",
        subCategory: "カード返済・口座移動",
      },
      db,
    );
    expect(rule).toMatchObject({
      matchType: "regex",
      txType: "any",
      category: "振替",
      subCategory: "カード返済・口座移動",
      source: "user",
    });

    const userRules = await listCategoryReviewUserRules(db);
    expect(userRules).toHaveLength(1);
    expect(await deleteCategoryReviewMerchantRule(rule.id, db)).toBe(true);
    expect(await listCategoryReviewUserRules(db)).toHaveLength(0);
  });
});
