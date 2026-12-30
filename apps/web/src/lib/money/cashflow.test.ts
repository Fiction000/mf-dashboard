import { describe, expect, it } from "vitest";
import {
  attachItemKeys,
  calculateCashflowProjection,
  createDemoCashflowData,
  generateMonthTemplate,
  getCardBillingWindows,
  getDefaultCashflowWindow,
  resolveStartingBalance,
} from "./cashflow";
import { budgetSchema } from "./config";

const baseLegacyBudgetInput = {
  schema_version: 1 as const,
  family: {
    account: 30,
    cap: 120000,
    buffer: 5000,
    special_threshold: 20001,
    special_tags: ["特別費"],
    large_purchase_tags: ["旅行"],
  },
  personal: {
    account: 82,
    cap: 40000,
    insurance: 5000,
    keywords: ["保険"],
  },
  paypay_cap: 30000,
  clusters: {
    digital: 15000,
    convenience: 5000,
    visits: 6,
  },
  bank_account: 83,
  debits: [
    {
      name: "Card A",
      amount: 50000,
      date: "2026-04-27",
      status: "estimated" as const,
    },
  ],
  account_overrides: [
    {
      account: 83,
      api_suspended: true,
      suspended_since: "2026-03-01",
      reason: "API suspended",
      manual_balance: 120000,
      manual_balance_as_of: "2026-04-20",
      manual_balance_note: "App balance check",
    },
  ],
};

describe("budgetSchema backward compatibility and cashflow extensions", () => {
  it("parses legacy budget.json without incomes, cash_buffers, or debit extensions", () => {
    const parsed = budgetSchema.parse(baseLegacyBudgetInput);
    expect(parsed.incomes).toEqual([]);
    expect(parsed.cash_buffers).toEqual([]);
    expect(parsed.debits).toEqual([
      {
        name: "Card A",
        amount: 50000,
        date: "2026-04-27",
        status: "estimated",
      },
    ]);
  });

  it("parses extended incomes, debit id/paid/point_offset, and cash_buffers", () => {
    const parsed = budgetSchema.parse({
      ...baseLegacyBudgetInput,
      incomes: [
        {
          id: "inc-1",
          name: "Salary",
          amount: 250000,
          date: "2026-04-25",
          status: "confirmed",
          note: "Monthly pay",
        },
        {
          name: "Bonus estimate",
          amount: 50000,
          date: "2026-04-28",
        },
      ],
      debits: [
        {
          id: "deb-1",
          name: "Card A",
          amount: 50000,
          date: "2026-04-27",
          status: "confirmed",
          paid: false,
          point_offset: 3500,
          note: "Points applied",
        },
      ],
      cash_buffers: [
        {
          id: "buf-1",
          name: "Wallet A",
          amount: 18000,
          as_of: "2026-04-20",
          note: "Reference balance",
        },
      ],
    });

    expect(parsed.incomes[0]).toMatchObject({
      id: "inc-1",
      name: "Salary",
      amount: 250000,
      status: "confirmed",
    });
    expect(parsed.incomes[1]?.status).toBe("estimated");
    expect(parsed.debits[0]).toMatchObject({
      id: "deb-1",
      paid: false,
      point_offset: 3500,
    });
    expect(parsed.cash_buffers[0]).toMatchObject({
      id: "buf-1",
      name: "Wallet A",
      amount: 18000,
      as_of: "2026-04-20",
    });
  });

  it("rejects negative amounts or invalid dates on cashflow entries", () => {
    expect(
      budgetSchema.safeParse({
        ...baseLegacyBudgetInput,
        incomes: [{ name: "Salary", amount: -100, date: "2026-04-25", status: "confirmed" }],
      }).success,
    ).toBe(false);

    expect(
      budgetSchema.safeParse({
        ...baseLegacyBudgetInput,
        cash_buffers: [{ name: "Wallet", amount: 1000, as_of: "2026/04/20" }],
      }).success,
    ).toBe(false);
  });
});

describe("resolveStartingBalance", () => {
  it("prefers account_overrides manual_balance over MF bank balance", () => {
    const budget = budgetSchema.parse(baseLegacyBudgetInput);
    const result = resolveStartingBalance({
      budget,
      mfBank: { name: "Bank A", totalAssets: 90000, updated: "2026-04-18T10:00:00" },
    });

    expect(result).toMatchObject({
      amount: 120000,
      source: "manual",
      asOf: "2026-04-20",
      note: "App balance check",
      mfBalance: 90000,
      apiSuspended: true,
    });
  });

  it("falls back to MF bank balance when manual_balance is not set", () => {
    const budget = budgetSchema.parse({
      ...baseLegacyBudgetInput,
      account_overrides: [{ account: 83, api_suspended: false }],
    });
    const result = resolveStartingBalance({
      budget,
      mfBank: { name: "Bank A", totalAssets: 87500, updated: "2026-04-19T12:00:00" },
    });

    expect(result).toMatchObject({
      amount: 87500,
      source: "mf",
      asOf: "2026-04-19",
      manualBalance: null,
    });
  });

  it("returns source none with 0 balance when neither manual nor MF balance exists", () => {
    const budget = budgetSchema.parse({
      ...baseLegacyBudgetInput,
      account_overrides: [],
    });
    const result = resolveStartingBalance({ budget, mfBank: null });
    expect(result).toMatchObject({ amount: 0, source: "none", asOf: null });
  });
});

describe("getDefaultCashflowWindow", () => {
  it("spans from starting balance as_of through next month 10th", () => {
    expect(getDefaultCashflowWindow("2026-04-20", "2026-04-18")).toEqual({
      startDate: "2026-04-18",
      endDate: "2026-05-10",
    });
  });

  it("handles December to January year rollover", () => {
    expect(getDefaultCashflowWindow("2026-12-22", null)).toEqual({
      startDate: "2026-12-22",
      endDate: "2027-01-10",
    });
  });
});

describe("calculateCashflowProjection", () => {
  it("processes same-day income before debits, applies point_offset, and ignores paid debits", () => {
    const items = attachItemKeys({
      incomes: [
        { id: "i1", name: "給与", amount: 250000, date: "2026-04-25", status: "confirmed" },
      ],
      debits: [
        {
          id: "d1",
          name: "支払済テスト",
          amount: 40000,
          date: "2026-04-21",
          status: "confirmed",
          paid: true,
        },
        {
          id: "d2",
          name: "家賃・家族精算",
          amount: 120000,
          date: "2026-04-25",
          status: "confirmed",
        },
        {
          id: "d3",
          name: "カード A",
          amount: 60000,
          date: "2026-04-27",
          status: "estimated",
          point_offset: 5000,
        },
        {
          id: "d4",
          name: "期間外項目",
          amount: 999999,
          date: "2026-05-25",
          status: "estimated",
        },
      ],
      cash_buffers: [{ id: "b1", name: "電子マネー A", amount: 15000 }],
    });

    const projection = calculateCashflowProjection({
      startingBalance: 50000,
      startDate: "2026-04-20",
      endDate: "2026-05-10",
      startingDate: "2026-04-20",
      ...items,
    });

    expect(projection.rows.map((r) => [r.date, r.name, r.delta, r.projectedBalance])).toEqual([
      ["2026-04-21", "支払済テスト", 0, 50000],
      ["2026-04-25", "給与", 250000, 300000],
      ["2026-04-25", "家賃・家族精算", -120000, 180000],
      ["2026-04-27", "カード A", -55000, 125000],
    ]);
    expect(projection.totalIncomes).toBe(250000);
    expect(projection.totalDebits).toBe(175000);
    expect(projection.totalPointOffsets).toBe(5000);
    expect(projection.paidDebitCount).toBe(1);
    expect(projection.unpaidDebitCount).toBe(2);
    expect(projection.lowestBalance).toBe(50000);
    expect(projection.lowestBalanceDate).toBe("2026-04-20");
    expect(projection.status).toBe("safe");
    expect(projection.cashBuffersTotal).toBe(15000);
  });

  it("flags warning when lowest projected balance drops below zero and treats 0 as safe", () => {
    const exactZero = attachItemKeys({
      incomes: [],
      debits: [{ id: "d1", name: "Debit", amount: 10000, date: "2026-04-22", status: "confirmed" }],
      cash_buffers: [],
    });
    const zeroProj = calculateCashflowProjection({
      startingBalance: 10000,
      startDate: "2026-04-20",
      endDate: "2026-05-10",
      ...exactZero,
    });
    expect(zeroProj.lowestBalance).toBe(0);
    expect(zeroProj.status).toBe("safe");
    expect(zeroProj.rows[0]?.isNegative).toBe(false);

    const negativeProj = calculateCashflowProjection({
      startingBalance: 9999,
      startDate: "2026-04-20",
      endDate: "2026-05-10",
      ...exactZero,
    });
    expect(negativeProj.lowestBalance).toBe(-1);
    expect(negativeProj.lowestBalanceDate).toBe("2026-04-22");
    expect(negativeProj.status).toBe("warning");
    expect(negativeProj.rows[0]?.isNegative).toBe(true);
  });

  it("clamps net debit at 0 when point_offset exceeds debit amount", () => {
    const items = attachItemKeys({
      incomes: [],
      debits: [
        {
          id: "d1",
          name: "Small bill",
          amount: 1000,
          date: "2026-04-25",
          status: "confirmed",
          point_offset: 2500,
        },
      ],
      cash_buffers: [],
    });

    const projection = calculateCashflowProjection({
      startingBalance: 5000,
      startDate: "2026-04-20",
      endDate: "2026-05-10",
      ...items,
    });
    expect(projection.rows[0]?.effectiveAmount).toBe(0);
    expect(projection.endingBalance).toBe(5000);
  });
});

describe("generateMonthTemplate", () => {
  it("computes family card and Saison billing windows accurately", () => {
    expect(getCardBillingWindows("2026-05")).toEqual({
      prevMonth: "2026-04",
      followingMonth: "2026-06",
      family: { startDate: "2026-04-01", endDate: "2026-04-30" },
      saison: { startDate: "2026-04-11", endDate: "2026-05-10" },
    });
  });

  it("drafts standard recurring entries with half-rounded-up family spend and Saison spend", () => {
    const result = generateMonthTemplate({
      targetMonth: "2026-05",
      budget: { incomes: [], debits: [] },
      cardSpends: {
        familyCardSpend: 75001,
        saisonCardSpend: 28400,
      },
    });

    expect(result.incomes).toHaveLength(1);
    expect(result.incomes[0]).toMatchObject({
      name: "給与",
      date: "2026-05-25",
      status: "estimated",
    });

    const byName = new Map(result.debits.map((d) => [d.name, d]));
    expect(byName.get("家賃・家族精算")).toMatchObject({
      date: "2026-05-25",
      amount: 37501, // ceil(75001 / 2)
      status: "estimated",
    });
    expect(byName.get("ローン返済")?.date).toBe("2026-05-26");
    expect(byName.get("クレジットカード・サブスク")?.date).toBe("2026-05-27");
    expect(byName.get("月末引き落とし")?.date).toBe("2026-05-31");
    expect(byName.get("セゾンカード")).toMatchObject({
      date: "2026-06-04",
      amount: 28400,
      status: "estimated",
    });
    expect(result.prefilled).toEqual({
      familyCardHalf: 37501,
      saisonCardSpend: 28400,
    });
  });

  it("skips already-existing entries with same name and month and carries forward prior recurring debits", () => {
    const budget = {
      incomes: [
        {
          id: "i1",
          name: "給与",
          amount: 260000,
          date: "2026-01-25",
          status: "confirmed" as const,
        },
        {
          id: "i2",
          name: "給与",
          amount: 260000,
          date: "2026-02-25",
          status: "estimated" as const,
        },
      ],
      debits: [
        { name: "Loan A", amount: 15000, date: "2026-01-26", status: "confirmed" as const },
        { name: "MonthEnd Sub", amount: 4200, date: "2026-01-31", status: "confirmed" as const },
        { name: "セゾンカード", amount: 12000, date: "2026-03-04", status: "estimated" as const },
      ],
    };

    const first = generateMonthTemplate({
      targetMonth: "2026-02",
      budget,
    });

    expect(first.incomes).toEqual([]); // 給与 already exists in 2026-02
    expect(first.skipped).toContain("給与 (2026-02)");
    expect(first.skipped).toContain("セゾンカード (2026-03)");

    const debitNamesAndDates = first.debits.map((d) => [d.name, d.date, d.amount]);
    expect(debitNamesAndDates).toContainEqual(["Loan A", "2026-02-26", 15000]);
    expect(debitNamesAndDates).toContainEqual(["MonthEnd Sub", "2026-02-28", 4200]);

    // Second run with newly added entries produces 0 duplicates
    const second = generateMonthTemplate({
      targetMonth: "2026-02",
      budget: {
        incomes: [...budget.incomes, ...first.incomes],
        debits: [...budget.debits, ...first.debits],
      },
    });
    expect(second.incomes).toEqual([]);
    expect(second.debits).toEqual([]);
  });
});

describe("createDemoCashflowData", () => {
  it("returns synthetic read-only demo data with valid projection", () => {
    const demo = createDemoCashflowData("2026-04-20");
    expect(demo.isDemo).toBe(true);
    expect(demo.readOnly).toBe(true);
    expect(demo.incomes.length).toBeGreaterThan(0);
    expect(demo.debits.length).toBeGreaterThan(0);
    expect(demo.cashBuffers.length).toBeGreaterThan(0);
  });
});
