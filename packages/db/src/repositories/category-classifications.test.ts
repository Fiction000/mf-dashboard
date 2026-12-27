import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Db, schema } from "../index";
import { getFinancialMetrics } from "../queries/analytics";
import {
  getExpenseByFixedVariable,
  getMonthlyCategoryTotals,
  getMonthlySummaries,
  getMonthlySummaryByMonth,
  getYearToDateSummary,
} from "../queries/summary";
import {
  getTransactions,
  getTransactionsByAccountId,
  getTransactionsByMonth,
} from "../queries/transaction";
import { closeTestDb, createTestDb, createTestGroup, resetTestDb } from "../test-helpers";
import type { CashFlowItem } from "../types";
import {
  createMerchantCategoryRule,
  deleteMerchantCategoryRule,
  deleteTransactionCategoryOverride,
  getMerchantAiClassification,
  getTransactionCategoryOverrideByMfId,
  listMerchantAiClassifications,
  listMerchantCategoryRules,
  listTransactionCategoryOverrides,
  updateMerchantCategoryRule,
  upsertMerchantAiClassification,
  upsertTransactionCategoryOverride,
} from "./category-classifications";
import { replaceTransactionsForMonth } from "./transactions";

describe("category classifications repository & re-crawl survival", () => {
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
        mfId: "acc-1",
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

  test("supports CRUD for overrides, rules, and AI classifications", async () => {
    const override = await upsertTransactionCategoryOverride(db, {
      mfId: "tx-1",
      category: "食費",
      subCategory: "外食",
      note: "lunch",
    });
    expect(override?.category).toBe("食費");
    expect(override?.note).toBe("lunch");

    await upsertTransactionCategoryOverride(db, {
      mfId: "tx-1",
      category: "交際費",
      subCategory: "飲み会",
      note: "updated",
    });
    expect((await getTransactionCategoryOverrideByMfId(db, "tx-1"))?.category).toBe("交際費");
    expect(await listTransactionCategoryOverrides(db)).toHaveLength(1);
    expect(await deleteTransactionCategoryOverride(db, "tx-1")).toBe(true);
    expect(await getTransactionCategoryOverrideByMfId(db, "tx-1")).toBeNull();

    const rule = await createMerchantCategoryRule(db, {
      matchType: "exact_normalized",
      pattern: "Store A/iD",
      txType: "expense",
      category: "食費",
      subCategory: "食料品",
      priority: 50,
      source: "curated",
    });
    expect(rule.pattern).toBe("store a");
    expect(await listMerchantCategoryRules(db, { enabledOnly: true })).toHaveLength(1);

    const updatedRule = await updateMerchantCategoryRule(db, rule.id, { enabled: false });
    expect(updatedRule?.enabled).toBe(false);
    expect(await listMerchantCategoryRules(db, { enabledOnly: true })).toHaveLength(0);
    expect(await deleteMerchantCategoryRule(db, rule.id)).toBe(true);

    const ai = await upsertMerchantAiClassification(db, {
      normalizedMerchant: "Service A/NFC",
      txType: "expense",
      category: "通信費",
      subCategory: "情報サービス",
      status: "applied",
      confidence: 0.94,
      probabilitiesJson: JSON.stringify({ "通信費/情報サービス": 0.94 }),
      isOpaque: false,
      model: "gemini-decision-1",
      promptVersion: "v1",
    });
    expect(ai?.normalizedMerchant).toBe("service a");
    expect(ai?.status).toBe("applied");

    await upsertMerchantAiClassification(db, {
      normalizedMerchant: "service a",
      txType: "expense",
      category: "教養・教育",
      subCategory: "書籍",
      status: "needs_review",
      confidence: 0.72,
      probabilitiesJson: JSON.stringify({ "教養・教育/書籍": 0.72 }),
      isOpaque: false,
      model: "gemini-decision-1",
      promptVersion: "v2",
    });
    expect((await getMerchantAiClassification(db, "service a", "expense"))?.status).toBe(
      "needs_review",
    );
    expect(await listMerchantAiClassifications(db, { status: "needs_review" })).toHaveLength(1);
  });

  test("re-crawl survival: replaceTransactionsForMonth preserves all 3 local classification tables and effective categories", async () => {
    const accountIdMap = new Map<string, number>([["Account A", accountId]]);
    const initialItems: CashFlowItem[] = [
      {
        mfId: "tx-override",
        date: "2026-06-05",
        accountName: "Account A",
        category: "未分類",
        subCategory: "未分類",
        description: "Shop Alpha/iD",
        amount: 3000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-rule",
        date: "2026-06-10",
        accountName: "Account A",
        category: "未分類",
        subCategory: "未分類",
        description: "ＰＡＹＰＡＬ　＊ＳＥＲＶＩＣＥ　ＢＥＴＡ",
        amount: 2000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-ai",
        date: "2026-06-15",
        accountName: "Account A",
        category: "未分類",
        subCategory: "未分類",
        description: "Cafe Gamma/NFC",
        amount: 1000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-raw",
        date: "2026-06-20",
        accountName: "Account A",
        category: "交通費",
        subCategory: "電車",
        description: "Railway Delta",
        amount: 500,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
    ];

    await replaceTransactionsForMonth(db, "2026-06", initialItems, accountIdMap);

    // Seed all 3 classification layers locally
    await upsertTransactionCategoryOverride(db, {
      mfId: "tx-override",
      category: "交際費",
      subCategory: "プレゼント",
      note: "user confirmed",
    });
    await createMerchantCategoryRule(db, {
      matchType: "paypal_merchant",
      pattern: "service beta",
      txType: "expense",
      category: "通信費",
      subCategory: "情報サービス",
      priority: 100,
      source: "curated",
    });
    await upsertMerchantAiClassification(db, {
      normalizedMerchant: "cafe gamma",
      txType: "expense",
      category: "食費",
      subCategory: "カフェ",
      status: "applied",
      confidence: 0.96,
      probabilitiesJson: JSON.stringify({ "食費/カフェ": 0.96 }),
      isOpaque: false,
      model: "gemini-decision-1",
      promptVersion: "v1",
    });

    // Simulate a full re-crawl replacing all June transactions with raw MF categories ("未分類")
    await replaceTransactionsForMonth(db, "2026-06", initialItems, accountIdMap);

    // 1. Verify raw transactions table still stores raw MF-scraped categories
    const rawRows = await db.select().from(schema.transactions).all();
    const rawByMfId = new Map(rawRows.map((row) => [row.mfId, row]));
    expect(rawByMfId.get("tx-override")?.category).toBe("未分類");
    expect(rawByMfId.get("tx-rule")?.category).toBe("未分類");
    expect(rawByMfId.get("tx-ai")?.category).toBe("未分類");
    expect(rawByMfId.get("tx-raw")?.category).toBe("交通費");

    // 2. Verify all 3 classification tables survived the re-crawl untouched
    expect(await listTransactionCategoryOverrides(db)).toHaveLength(1);
    expect(await listMerchantCategoryRules(db)).toHaveLength(1);
    expect(await listMerchantAiClassifications(db)).toHaveLength(1);

    // 3. Verify all transaction read queries return effective categories
    const allTx = await getTransactions({ groupId }, db);
    const monthTx = await getTransactionsByMonth("2026-06", groupId, db);
    const accountTx = await getTransactionsByAccountId(accountId, groupId, db);

    for (const rows of [allTx, monthTx, accountTx]) {
      const byId = new Map(rows.map((r) => [r.mfId, r]));
      expect(byId.get("tx-override")).toMatchObject({
        category: "交際費",
        subCategory: "プレゼント",
      });
      expect(byId.get("tx-rule")).toMatchObject({
        category: "通信費",
        subCategory: "情報サービス",
      });
      expect(byId.get("tx-ai")).toMatchObject({
        category: "食費",
        subCategory: "カフェ",
      });
      expect(byId.get("tx-raw")).toMatchObject({
        category: "交通費",
        subCategory: "電車",
      });
    }

    // 4. Verify monthly category totals aggregate by effective category
    const totals = await getMonthlyCategoryTotals("2026-06", groupId, db);
    const totalsByCat = new Map(totals.map((t) => [t.category, t.totalAmount]));
    expect(totalsByCat.get("交際費")).toBe(3000);
    expect(totalsByCat.get("通信費")).toBe(2000);
    expect(totalsByCat.get("食費")).toBe(1000);
    expect(totalsByCat.get("交通費")).toBe(500);
    expect(totalsByCat.has("未分類")).toBe(false);
  });

  test("excludes transactions with effective category 振替 from real spending without mutating raw transactions", async () => {
    const accountIdMap = new Map<string, number>([["Account A", accountId]]);
    const items: CashFlowItem[] = [
      {
        mfId: "tx-salary",
        date: "2026-05-25",
        accountName: "Account A",
        category: "収入",
        subCategory: "給与",
        description: "Salary",
        amount: 300000,
        type: "income",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-food",
        date: "2026-05-05",
        accountName: "Account A",
        category: "食費",
        subCategory: "食料品",
        description: "Supermarket A",
        amount: 30000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-rent",
        date: "2026-05-10",
        accountName: "Account A",
        category: "住宅",
        subCategory: "家賃・地代",
        description: "振込*User B",
        amount: 100000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-card-repay",
        date: "2026-05-27",
        accountName: "Account A",
        category: "現金・カード",
        subCategory: "カード引き落とし",
        description: "口座振替 PayPayカード",
        amount: 30000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-wallet-transfer",
        date: "2026-05-18",
        accountName: "Account A",
        category: "未分類",
        subCategory: "未分類",
        description: "フリカエ メルペイ",
        amount: 20000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-own-transfer-out",
        date: "2026-05-19",
        accountName: "Account A",
        category: "未分類",
        subCategory: "未分類",
        description: "ことら送金 User A",
        amount: 50000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-own-transfer-in",
        date: "2026-05-19",
        accountName: "Account A",
        category: "未分類",
        subCategory: "未分類",
        description: "振込*User A",
        amount: 50000,
        type: "income",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
      {
        mfId: "tx-family-settlement",
        date: "2026-05-21",
        accountName: "Account A",
        category: "未分類",
        subCategory: "未分類",
        description: "ことら送金 User B",
        amount: 15000,
        type: "expense",
        isTransfer: false,
        isExcludedFromCalculation: false,
      },
    ];

    await replaceTransactionsForMonth(db, "2026-05", items, accountIdMap);

    // Register transfer rules (card repayment, wallet transfer, own-name transfer, family settlement)
    await createMerchantCategoryRule(db, {
      matchType: "regex",
      pattern: "^(?:口座振替\\s+paypayカ-ド|フリカエ\\s+メルペイ)",
      txType: "expense",
      category: "振替",
      subCategory: "カード返済・口座移動",
      priority: 130,
      source: "seed",
    });
    await createMerchantCategoryRule(db, {
      matchType: "exact_normalized",
      pattern: "ことら送金 user a",
      txType: "any",
      category: "振替",
      subCategory: "カード返済・口座移動",
      priority: 1000,
      source: "user",
    });
    await createMerchantCategoryRule(db, {
      matchType: "exact_normalized",
      pattern: "振込*user a",
      txType: "any",
      category: "振替",
      subCategory: "カード返済・口座移動",
      priority: 1000,
      source: "user",
    });
    await createMerchantCategoryRule(db, {
      matchType: "exact_normalized",
      pattern: "ことら送金 user b",
      txType: "any",
      category: "振替",
      subCategory: "家族精算",
      priority: 1000,
      source: "user",
    });

    // Real spending = 30,000 (食費) + 100,000 (住宅) = 130,000 (NOT 245,000!)
    // Excluded transfer expense = 30,000 + 20,000 + 50,000 + 15,000 = 115,000
    // Real income = 300,000 (excluded transfer income = 50,000)
    const monthSummary = await getMonthlySummaryByMonth("2026-05", groupId, db);
    expect(monthSummary).toMatchObject({
      totalIncome: 300000,
      totalExpense: 130000,
      netIncome: 170000,
      excludedTransferExpense: 115000,
      excludedTransferIncome: 50000,
    });

    const summaries = await getMonthlySummaries({ groupId }, db);
    const maySummary = summaries.find((s) => s.month === "2026-05");
    expect(maySummary).toMatchObject({
      totalIncome: 300000,
      totalExpense: 130000,
      netIncome: 170000,
      excludedTransferExpense: 115000,
      excludedTransferIncome: 50000,
    });

    const ytd = await getYearToDateSummary({ year: 2026, groupId }, db);
    expect(ytd).toMatchObject({
      totalIncome: 300000,
      totalExpense: 130000,
      balance: 170000,
      excludedTransferExpense: 115000,
      excludedTransferIncome: 50000,
    });

    const categoryTotals = await getMonthlyCategoryTotals("2026-05", groupId, db);
    expect(categoryTotals.some((c) => c.category === "振替")).toBe(false);
    expect(categoryTotals.filter((c) => c.type === "expense")).toEqual(
      expect.arrayContaining([
        { month: "2026-05", category: "食費", type: "expense", totalAmount: 30000 },
        { month: "2026-05", category: "住宅", type: "expense", totalAmount: 100000 },
      ]),
    );

    const fixedVariable = await getExpenseByFixedVariable("2026-05", groupId, db);
    expect(fixedVariable.fixed.total + fixedVariable.variable.total).toBe(130000);

    const metrics = await getFinancialMetrics(groupId, db);
    expect(metrics?.spending.monthlyAverage).toBe(130000);
    expect(metrics?.spending.byCategory["振替"]).toBeUndefined();
    expect(metrics?.balance.monthlyIncome).toBe(300000);
    expect(metrics?.balance.monthlyExpense).toBe(130000);

    // Toggle rent transaction to 振替 via per-transaction override
    await upsertTransactionCategoryOverride(db, {
      mfId: "tx-rent",
      category: "振替",
      subCategory: "家族精算",
    });
    const afterRentToggle = await getMonthlySummaryByMonth("2026-05", groupId, db);
    expect(afterRentToggle).toMatchObject({
      totalExpense: 30000,
      excludedTransferExpense: 215000,
    });

    // Toggle rent transaction back to 住宅 / 家賃・地代
    await upsertTransactionCategoryOverride(db, {
      mfId: "tx-rent",
      category: "住宅",
      subCategory: "家賃・地代",
    });
    const afterRentRestore = await getMonthlySummaryByMonth("2026-05", groupId, db);
    expect(afterRentRestore).toMatchObject({
      totalExpense: 130000,
      excludedTransferExpense: 115000,
    });

    // Raw DB transactions table MUST remain untouched (is_transfer still false, raw categories intact)
    const rawRows = await db.select().from(schema.transactions).all();
    const rawById = new Map(rawRows.map((r) => [r.mfId, r]));
    expect(rawById.get("tx-card-repay")).toMatchObject({
      isTransfer: false,
      category: "現金・カード",
    });
    expect(rawById.get("tx-wallet-transfer")).toMatchObject({
      isTransfer: false,
      category: "未分類",
    });
    expect(rawById.get("tx-rent")).toMatchObject({
      isTransfer: false,
      category: "住宅",
    });
  });
});
