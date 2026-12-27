import { type Db, schema } from "@mf-dashboard/db";
import {
  listMerchantAiClassifications,
  listMerchantCategoryRules,
  listTransactionCategoryOverrides,
  upsertTransactionCategoryOverride,
  upsertUserMerchantCategoryRule,
} from "@mf-dashboard/db/repository/category-classifications";
import {
  closeTestDb,
  createTestDb,
  createTestGroup,
  resetTestDb,
} from "@mf-dashboard/db/test-helpers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyCategoryClassifications } from "./apply.js";
import { PaidTierRequiredError, type FetchLike } from "./gemini-decisions.js";

function makeDecisionResponse(choice: string, confidence: number, isOpaque = false) {
  return new Response(
    JSON.stringify({
      answers: {
        category_pair: {
          choice,
          confidence,
          probabilities: {
            [choice]: confidence,
            "食費/外食": Math.max(0.01, Number((1 - confidence).toFixed(2))),
          },
        },
        is_opaque_retailer: {
          answer: isOpaque,
          noul: isOpaque ? 0.92 : 0.04,
        },
      },
      usage: {
        total_input_tokens: 450,
        total_output_tokens: 0,
        total_tokens: 450,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("applyCategoryClassifications", () => {
  let db: Db;
  let accountId: number;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(() => {
    closeTestDb(db);
  });

  beforeEach(async () => {
    await resetTestDb(db);
    const groupId = await createTestGroup(db);
    const now = new Date().toISOString();

    const account = await db
      .insert(schema.accounts)
      .values({
        mfId: "acc-apply-1",
        name: "Account A",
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

  async function insertSampleTransactions() {
    const now = new Date().toISOString();
    await db
      .insert(schema.transactions)
      .values([
        // Tier 1 deterministic curated rule (7-Eleven)
        {
          mfId: "tx-7eleven",
          date: "2026-12-01",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "セブン－イレブン テスト店/iD",
          amount: 650,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        // Tier 1 known opaque (Amazon)
        {
          mfId: "tx-amazon",
          date: "2026-12-02",
          accountId,
          category: "日用品",
          subCategory: "日用品",
          description: "AMAZON.CO.JP",
          amount: 2980,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        // Tier 0 PII transfer (MUST NEVER be sent to Gemini)
        {
          mfId: "tx-pii-1",
          date: "2026-12-03",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "振込 User A",
          amount: 10000,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          mfId: "tx-pii-2",
          date: "2026-12-04",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "ことら送金 User B",
          amount: 3000,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        // Tier 2 high confidence merchant
        {
          mfId: "tx-coffee",
          date: "2026-12-05",
          accountId,
          category: "未分類",
          subCategory: "未分類",
          description: "Blue Roastery Alpha/NFC",
          amount: 720,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
        // Tier 2 medium confidence merchant -> needs_review
        {
          mfId: "tx-ambiguous",
          date: "2026-12-06",
          accountId,
          category: "その他",
          subCategory: "雑費",
          description: "Neighborhood Studio Beta",
          amount: 4500,
          type: "expense",
          isTransfer: false,
          isExcludedFromCalculation: false,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
  }

  it("is idempotent on second run (0 Gemini calls, 0 duplicate seed rules) and blocks PII", async () => {
    await insertSampleTransactions();

    const sentInputs: string[] = [];
    const fetchMock = vi.fn<FetchLike>(async (_url, init) => {
      const rawBody = typeof init?.body === "string" ? init.body : "{}";
      const payload = JSON.parse(rawBody) as { input?: string };
      const input = payload.input ?? "";
      sentInputs.push(input);
      if (input.includes("blue roastery alpha")) {
        return makeDecisionResponse("食費/カフェ", 0.94);
      }
      return makeDecisionResponse("趣味・娯楽/趣味", 0.71);
    });

    const first = await applyCategoryClassifications({
      db,
      skipMigrate: true,
      apiKey: "test-paid-key",
      paidTierConfirmed: true,
      fetchImpl: fetchMock,
    });

    expect(first.apiCalls).toBe(2);
    expect(first.tier0PiiBlocked).toBe(2);
    expect(first.piiSentToGeminiCount).toBe(0);
    expect(first.tier1RuleMatched).toBe(1);
    expect(first.tier1OpaqueCount).toBe(1);
    expect(first.totalOutputTokens).toBe(0);
    expect(first.totalInputTokens).toBe(900);
    expect(first.statusCounts.applied).toBe(2); // 1 Tier 1 rule + 1 Tier 2 applied
    expect(first.statusCounts.needs_review).toBe(1);
    expect(first.statusCounts.opaque).toBe(1);
    expect(first.statusCounts.abstained).toBe(2);
    expect(first.seedRules.inserted).toBeGreaterThan(0);

    // Ensure PII never appeared in any outbound Gemini payload
    expect(
      sentInputs.some((s) => s.includes("User A") || s.includes("振込") || s.includes("ことら")),
    ).toBe(false);

    // Verify raw transactions.category / sub_category were NEVER modified
    const rawTx = await db.select().from(schema.transactions).all();
    const rawById = new Map(rawTx.map((t) => [t.mfId, t]));
    expect(rawById.get("tx-coffee")?.category).toBe("未分類");
    expect(rawById.get("tx-7eleven")?.category).toBe("未分類");
    expect(rawById.get("tx-amazon")?.category).toBe("日用品");

    // Second run MUST make 0 Gemini calls and insert 0 duplicate rules
    fetchMock.mockClear();
    const second = await applyCategoryClassifications({
      db,
      skipMigrate: true,
      apiKey: "test-paid-key",
      paidTierConfirmed: true,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(second.apiCalls).toBe(0);
    expect(second.cachedSkipped).toBe(2);
    expect(second.seedRules.inserted).toBe(0);
    expect(second.seedRules.updated).toBe(0);
    expect(second.persistedAiRows).toBe(0);

    // Verify persisted AI classifications count (amazon opaque + 2 Tier 2 merchants = 3)
    expect(await listMerchantAiClassifications(db)).toHaveLength(3);
  });

  it("preserves user overrides and user rules, and short-circuits Tier 2 for user rules", async () => {
    await insertSampleTransactions();

    await upsertTransactionCategoryOverride(db, {
      mfId: "tx-amazon",
      category: "教養・教育",
      subCategory: "書籍",
      note: "user book purchase",
    });
    await upsertUserMerchantCategoryRule(db, {
      normalizedMerchant: "Blue Roastery Alpha",
      txType: "expense",
      category: "交際費",
      subCategory: "交際費",
    });

    const fetchMock = vi.fn<FetchLike>(async () => makeDecisionResponse("趣味・娯楽/趣味", 0.71));

    const summary = await applyCategoryClassifications({
      db,
      skipMigrate: true,
      apiKey: "test-paid-key",
      paidTierConfirmed: true,
      fetchImpl: fetchMock,
    });

    // Only Neighborhood Studio Beta should go to Tier 2 (Blue Roastery Alpha matched user rule!)
    expect(summary.apiCalls).toBe(1);
    expect(summary.tier1RuleMatched).toBe(2);

    // User override untouched
    const overrides = await listTransactionCategoryOverrides(db);
    expect(overrides).toHaveLength(1);
    expect(overrides[0]?.note).toBe("user book purchase");

    // User rule untouched and still priority 1000
    const rules = await listMerchantCategoryRules(db);
    const userRules = rules.filter((r) => r.source === "user");
    expect(userRules).toHaveLength(1);
    expect(userRules[0]).toMatchObject({
      pattern: "blue roastery alpha",
      category: "交際費",
      subCategory: "交際費",
      priority: 1000,
    });
  });

  it("supports --dry-run without mutating DB and enforces Paid Tier guard", async () => {
    await insertSampleTransactions();
    const fetchMock = vi.fn<FetchLike>(async () => makeDecisionResponse("食費/カフェ", 0.91));

    await expect(
      applyCategoryClassifications({
        db,
        skipMigrate: true,
        apiKey: "test-key",
        paidTierConfirmed: false,
        fetchImpl: fetchMock,
      }),
    ).rejects.toBeInstanceOf(PaidTierRequiredError);
    expect(fetchMock).not.toHaveBeenCalled();

    const drySummary = await applyCategoryClassifications({
      db,
      skipMigrate: true,
      dryRun: true,
      apiKey: "test-paid-key",
      paidTierConfirmed: true,
      fetchImpl: fetchMock,
    });
    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.apiCalls).toBe(2);
    expect(drySummary.persistedAiRows).toBe(0);
    expect(await listMerchantCategoryRules(db)).toHaveLength(0);
    expect(await listMerchantAiClassifications(db)).toHaveLength(0);
  });

  it("re-evaluates cached merchants when --force is true", async () => {
    await insertSampleTransactions();
    const fetchMock = vi.fn<FetchLike>(async () => makeDecisionResponse("食費/カフェ", 0.92));

    await applyCategoryClassifications({
      db,
      skipMigrate: true,
      apiKey: "test-paid-key",
      paidTierConfirmed: true,
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockClear();
    const forced = await applyCategoryClassifications({
      db,
      skipMigrate: true,
      force: true,
      apiKey: "test-paid-key",
      paidTierConfirmed: true,
      fetchImpl: fetchMock,
    });
    expect(forced.apiCalls).toBe(2);
    expect(forced.cachedSkipped).toBe(0);
  });

  it("upserts local userRules for personal transfer patterns with zero Gemini egress", async () => {
    await insertSampleTransactions();
    const fetchMock = vi.fn<FetchLike>(async () => makeDecisionResponse("食費/カフェ", 0.91));

    const summary = await applyCategoryClassifications({
      db,
      skipMigrate: true,
      enableTier2: false,
      userRules: [
        {
          normalizedMerchant: "振込 User A",
          txType: "any",
          category: "振替",
          subCategory: "カード返済・口座移動",
        },
        {
          normalizedMerchant: "ことら送金 User B",
          txType: "any",
          category: "振替",
          subCategory: "家族精算",
        },
      ],
      fetchImpl: fetchMock,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(summary.piiSentToGeminiCount).toBe(0);
    expect(summary.tier1RuleMatched).toBe(3); // 7-Eleven + 2 userRules

    const userRules = (await listMerchantCategoryRules(db)).filter((r) => r.source === "user");
    expect(userRules).toHaveLength(2);
    expect(userRules.map((r) => [r.pattern, r.category, r.subCategory])).toEqual(
      expect.arrayContaining([
        ["振込 user a", "振替", "カード返済・口座移動"],
        ["ことら送金 user b", "振替", "家族精算"],
      ]),
    );
  });
});
