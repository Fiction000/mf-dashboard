import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getDbPath } from "@mf-dashboard/db/db-path";
import {
  createCategoryResolutionContext,
  resolveEffectiveCategory,
} from "@mf-dashboard/db/shared/effective-category";
import { z } from "zod";
import {
  attachItemKeys,
  createDemoCashflowData,
  generateMonthTemplate,
  getCardBillingWindows,
  getDefaultCashflowWindow,
  getJstToday,
  resolveStartingBalance,
  type CardSpendSuggestions,
  type CashflowPageData,
  type GeneratedMonthTemplate,
} from "./cashflow";
import {
  budgetSchema,
  type AccountOverride,
  type Budget,
  type CashBufferEntry,
  type DebitConfigEntry,
  type IncomeEntry,
  type TransactionAdjustment,
} from "./config";
import { cardExpenses, type Transaction } from "./summary";

const DEFAULT_FAMILY_ACCOUNT_ID = 30;
const SAISON_ACCOUNT_ID = 771;

const isoDate = z.iso.date();
const nonNegativeYen = z.number().int().nonnegative().max(1_000_000_000);
const optionalId = z.string().trim().min(1).max(128).optional();
const optionalNote = z.string().trim().max(300).optional();
const optionalIndex = z.number().int().nonnegative().optional();

const updateBankBalanceActionSchema = z.object({
  action: z.literal("update_bank_balance"),
  manual_balance: nonNegativeYen.nullable(),
  manual_balance_as_of: isoDate.optional(),
  manual_balance_note: z.string().trim().max(200).optional(),
});

const upsertIncomeActionSchema = z.object({
  action: z.literal("upsert_income"),
  id: optionalId,
  legacyIndex: optionalIndex,
  name: z.string().trim().min(1).max(120),
  amount: nonNegativeYen,
  date: isoDate,
  status: z.enum(["confirmed", "estimated"]),
  note: optionalNote,
});

const deleteIncomeActionSchema = z
  .object({
    action: z.literal("delete_income"),
    id: optionalId,
    legacyIndex: optionalIndex,
  })
  .refine((value) => value.id !== undefined || value.legacyIndex !== undefined, {
    message: "id or legacyIndex is required",
  });

const upsertDebitActionSchema = z.object({
  action: z.literal("upsert_debit"),
  id: optionalId,
  legacyIndex: optionalIndex,
  name: z.string().trim().min(1).max(120),
  amount: nonNegativeYen,
  date: isoDate,
  status: z.enum(["confirmed", "estimated"]),
  paid: z.boolean().optional(),
  point_offset: nonNegativeYen.optional(),
  note: optionalNote,
});

const deleteDebitActionSchema = z
  .object({
    action: z.literal("delete_debit"),
    id: optionalId,
    legacyIndex: optionalIndex,
  })
  .refine((value) => value.id !== undefined || value.legacyIndex !== undefined, {
    message: "id or legacyIndex is required",
  });

const upsertCashBufferActionSchema = z.object({
  action: z.literal("upsert_cash_buffer"),
  id: optionalId,
  legacyIndex: optionalIndex,
  name: z.string().trim().min(1).max(120),
  amount: nonNegativeYen,
  as_of: isoDate.optional(),
  note: optionalNote,
});

const deleteCashBufferActionSchema = z
  .object({
    action: z.literal("delete_cash_buffer"),
    id: optionalId,
    legacyIndex: optionalIndex,
  })
  .refine((value) => value.id !== undefined || value.legacyIndex !== undefined, {
    message: "id or legacyIndex is required",
  });

const generateTemplateActionSchema = z.object({
  action: z.literal("generate_template"),
  targetMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});

export const cashflowMutationSchema = z.discriminatedUnion("action", [
  updateBankBalanceActionSchema,
  upsertIncomeActionSchema,
  deleteIncomeActionSchema,
  upsertDebitActionSchema,
  deleteDebitActionSchema,
  upsertCashBufferActionSchema,
  deleteCashBufferActionSchema,
  generateTemplateActionSchema,
]);

export type CashflowMutationAction = z.infer<typeof cashflowMutationSchema>;

export class CashflowStoreError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CashflowStoreError";
  }
}

function cleanOptionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function readOnlyDatabase<T>(query: (db: DatabaseSync) => T): T | null {
  try {
    const dbPath = getDbPath();
    if (!dbPath) return null;
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return query(db);
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return new Set(rows.flatMap((row) => (typeof row.name === "string" ? [row.name] : [])));
}

function tableExists(db: DatabaseSync, table: string): boolean {
  const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table) as
    | Record<string, unknown>
    | undefined;
  return Boolean(row);
}

function readMfBankStatus(bankAccountId: number | undefined): {
  name?: string | null;
  totalAssets?: number | null;
  updated?: string | null;
} | null {
  if (!bankAccountId) return null;
  return readOnlyDatabase((db) => {
    const accountCols = tableColumns(db, "accounts");
    const statusCols = tableColumns(db, "account_statuses");
    const nameCol = accountCols.has("name") ? "a.name" : "NULL";
    const totalAssetsCol = statusCols.has("total_assets") ? "s.total_assets" : "NULL";
    const row = db
      .prepare(
        `SELECT ${nameCol} name, ${totalAssetsCol} totalAssets, s.last_updated updated
         FROM accounts a
         LEFT JOIN account_statuses s ON s.account_id = a.id
         WHERE a.id = ? AND a.is_active = 1`,
      )
      .get(bankAccountId) as
      | { name?: string | null; totalAssets?: number | null; updated?: string | null }
      | undefined;
    return row ?? null;
  });
}

function matchesAdjustment(tx: Transaction, rule: TransactionAdjustment): boolean {
  if (rule.mf_id !== undefined && tx.mfId !== rule.mf_id) return false;
  if (rule.account !== undefined && tx.accountId !== rule.account) return false;
  if (rule.date !== undefined && tx.date !== rule.date) return false;
  if (rule.amount !== undefined && tx.amount !== rule.amount) return false;
  if (rule.merchant !== undefined) {
    const merchant = tx.merchant.normalize("NFKC").toLowerCase();
    const target = rule.merchant.normalize("NFKC").toLowerCase();
    if (!merchant.includes(target)) return false;
  }
  return true;
}

type Categories = Parameters<typeof createCategoryResolutionContext>[0];

interface RawTransactionRow {
  date: string | null;
  accountId: number | null;
  type: string | null;
  amount: number | null;
  mfId: string | null;
  description: string | null;
  category: string | null;
  subCategory: string | null;
  isTransfer: number | null;
  excluded: number | null;
}

function readCardSpendSuggestionsForMonth(
  targetMonth: string,
  budget: Pick<Budget, "family" | "transaction_adjustments">,
  saisonAccountId: number = SAISON_ACCOUNT_ID,
): CardSpendSuggestions {
  const familyAccountId = budget.family.account || DEFAULT_FAMILY_ACCOUNT_ID;
  const windows = getCardBillingWindows(targetMonth);
  const minDate =
    windows.family.startDate < windows.saison.startDate
      ? windows.family.startDate
      : windows.saison.startDate;
  const maxDate =
    windows.family.endDate > windows.saison.endDate
      ? windows.family.endDate
      : windows.saison.endDate;

  const result = readOnlyDatabase((db) => {
    const hasOverrides = tableExists(db, "transaction_category_overrides");
    const hasRules = tableExists(db, "merchant_category_rules");
    const hasAi = tableExists(db, "merchant_ai_classifications");

    const context = createCategoryResolutionContext({
      overrides: hasOverrides
        ? (db
            .prepare(
              "SELECT mf_id mfId, category, sub_category subCategory FROM transaction_category_overrides",
            )
            .all() as Categories["overrides"])
        : [],
      rules: hasRules
        ? (db
            .prepare(
              "SELECT id, match_type matchType, pattern, tx_type txType, category, sub_category subCategory, priority, enabled FROM merchant_category_rules WHERE enabled=1",
            )
            .all() as unknown as Categories["rules"])
        : [],
      aiClassifications: hasAi
        ? (db
            .prepare(
              "SELECT normalized_merchant normalizedMerchant, tx_type txType, category, sub_category subCategory, status, is_opaque isOpaque FROM merchant_ai_classifications WHERE status='applied'",
            )
            .all() as unknown as Categories["aiClassifications"])
        : [],
    });

    const rows = db
      .prepare(
        `SELECT t.date, t.account_id accountId, t.type, t.amount, t.mf_id mfId, t.description,
                t.category, t.sub_category subCategory, t.is_transfer isTransfer,
                t.is_excluded_from_calculation excluded
         FROM transactions t
         WHERE t.account_id IN (?, ?) AND t.date >= ? AND t.date <= ?`,
      )
      .all(familyAccountId, saisonAccountId, minDate, maxDate) as unknown as RawTransactionRow[];

    const transactions: Transaction[] = rows.map((row) => {
      const tx = {
        mfId: row.mfId ?? "",
        type: row.type ?? "",
        description: row.description ?? "",
        isTransfer: Boolean(row.isTransfer),
        category: row.category ?? "",
        subCategory: row.subCategory ?? "",
      };
      const effective = resolveEffectiveCategory(tx, context);
      return {
        ...tx,
        category: effective.category ?? tx.category,
        subCategory: effective.subCategory ?? tx.subCategory,
        merchant: tx.description,
        date: row.date ?? "",
        amount: Number(row.amount ?? 0),
        accountId: typeof row.accountId === "number" ? row.accountId : null,
        excluded: Boolean(row.excluded),
        tags: [effective.category, effective.subCategory].filter(Boolean).join(" "),
      };
    });

    const excludeRules = budget.transaction_adjustments.filter((r) => r.action === "exclude");
    const validExpenses = cardExpenses(transactions).filter(
      (tx) => !excludeRules.some((rule) => matchesAdjustment(tx, rule)),
    );

    const familyRows = validExpenses.filter(
      (tx) =>
        tx.accountId === familyAccountId &&
        tx.date >= windows.family.startDate &&
        tx.date <= windows.family.endDate,
    );
    const saisonRows = validExpenses.filter(
      (tx) =>
        tx.accountId === saisonAccountId &&
        tx.date >= windows.saison.startDate &&
        tx.date <= windows.saison.endDate,
    );

    return {
      familyCardSpend: familyRows.length
        ? familyRows.reduce((sum, row) => sum + row.amount, 0)
        : null,
      saisonCardSpend: saisonRows.length
        ? saisonRows.reduce((sum, row) => sum + row.amount, 0)
        : null,
    };
  });

  return result ?? { familyCardSpend: null, saisonCardSpend: null };
}

function readRawBudgetFile(budgetPath: string): {
  raw: Record<string, unknown>;
  budget: Budget;
} {
  let text: string;
  try {
    text = readFileSync(budgetPath, "utf8");
  } catch {
    throw new CashflowStoreError(503, "budget.json could not be read");
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new CashflowStoreError(503, "budget.json is not valid JSON");
  }
  if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    throw new CashflowStoreError(503, "budget.json root must be an object");
  }
  const validated = budgetSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new CashflowStoreError(503, "budget.json failed schema validation");
  }
  return {
    raw: parsedJson as Record<string, unknown>,
    budget: validated.data,
  };
}

function writeBudgetJsonAtomic(budgetPath: string, nextRaw: Record<string, unknown>): Budget {
  const validated = budgetSchema.parse(nextRaw);
  let mode = 0o600;
  try {
    mode = statSync(budgetPath).mode & 0o777;
  } catch {
    // Keep default 0o600 if stat fails.
  }

  const tempPath = join(
    dirname(budgetPath),
    `.${basename(budgetPath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  const payload = JSON.stringify(nextRaw, null, 2) + "\n";

  try {
    writeFileSync(tempPath, payload, { encoding: "utf8", mode });
    renameSync(tempPath, budgetPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }

  return validated;
}

function buildSnapshot(budget: Budget, now: Date = new Date()): CashflowPageData {
  const today = getJstToday(now);
  const mfBank = readMfBankStatus(budget.bank_account);
  const startingBalance = resolveStartingBalance({ budget, mfBank });
  const defaultWindow = getDefaultCashflowWindow(today, startingBalance.asOf);
  const { incomes, debits, cashBuffers } = attachItemKeys(budget);

  return {
    configured: true,
    isDemo: false,
    readOnly: process.env.VERCEL === "1",
    today,
    defaultWindow,
    startingBalance,
    incomes,
    debits,
    cashBuffers,
  };
}

export function readCashflowData(now: Date = new Date()): CashflowPageData {
  const today = getJstToday(now);
  if (process.env.DEMO_MODE === "true") {
    return createDemoCashflowData(today);
  }

  const budgetPath = process.env.BUDGET_JSON_PATH;
  if (!budgetPath) {
    return {
      configured: false,
      isDemo: false,
      readOnly: true,
      today,
      defaultWindow: getDefaultCashflowWindow(today, today),
      startingBalance: {
        amount: 0,
        source: "none",
        asOf: null,
        bankAccountId: null,
        mfBalance: null,
        apiSuspended: false,
        manualBalance: null,
      },
      incomes: [],
      debits: [],
      cashBuffers: [],
    };
  }

  try {
    const { budget } = readRawBudgetFile(budgetPath);
    return buildSnapshot(budget, now);
  } catch {
    return {
      configured: false,
      isDemo: false,
      readOnly: true,
      today,
      defaultWindow: getDefaultCashflowWindow(today, today),
      startingBalance: {
        amount: 0,
        source: "none",
        asOf: null,
        bankAccountId: null,
        mfBalance: null,
        apiSuspended: false,
        manualBalance: null,
      },
      incomes: [],
      debits: [],
      cashBuffers: [],
    };
  }
}

function findEntryIndex<T extends { id?: string }>(
  list: T[],
  id: string | undefined,
  legacyIndex: number | undefined,
): number {
  if (id !== undefined) {
    const byId = list.findIndex((item) => item.id === id);
    if (byId !== -1) return byId;
  }
  if (legacyIndex !== undefined && legacyIndex >= 0 && legacyIndex < list.length) {
    const candidate = list[legacyIndex];
    if (!id || !candidate.id) {
      return legacyIndex;
    }
  }
  return -1;
}

let writeQueue: Promise<unknown> = Promise.resolve();

function serializeWrite<T>(task: () => T): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

export interface CashflowMutationResult {
  data: CashflowPageData;
  template?: GeneratedMonthTemplate;
}

export function mutateCashflowBudget(
  action: CashflowMutationAction,
  now: Date = new Date(),
): Promise<CashflowMutationResult> {
  return serializeWrite(() => {
    const budgetPath = process.env.BUDGET_JSON_PATH;
    if (!budgetPath) {
      throw new CashflowStoreError(404, "BUDGET_JSON_PATH is not configured");
    }

    const { raw, budget } = readRawBudgetFile(budgetPath);
    const nextRaw: Record<string, unknown> = { ...raw };
    let templateResult: GeneratedMonthTemplate | undefined;

    if (action.action === "update_bank_balance") {
      if (!budget.bank_account) {
        throw new CashflowStoreError(400, "bank_account is not configured in budget.json");
      }
      const overrides: AccountOverride[] = budget.account_overrides.map((item) => ({ ...item }));
      const idx = overrides.findIndex((item) => item.account === budget.bank_account);
      const base: AccountOverride =
        idx >= 0 ? overrides[idx] : { account: budget.bank_account, api_suspended: false };

      const updated: AccountOverride = {
        account: base.account,
        api_suspended: base.api_suspended,
        ...(base.suspended_since ? { suspended_since: base.suspended_since } : {}),
        ...(base.reason ? { reason: base.reason } : {}),
      };

      if (action.manual_balance !== null) {
        updated.manual_balance = action.manual_balance;
        updated.manual_balance_as_of = action.manual_balance_as_of ?? getJstToday(now);
        const note = cleanOptionalText(action.manual_balance_note);
        if (note) updated.manual_balance_note = note;
      }

      if (idx >= 0) {
        overrides[idx] = updated;
      } else {
        overrides.push(updated);
      }
      nextRaw.account_overrides = overrides;
    } else if (action.action === "upsert_income") {
      const list: IncomeEntry[] = budget.incomes.map((item) => ({ ...item }));
      const existingIndex = findEntryIndex(list, action.id, action.legacyIndex);
      const note = cleanOptionalText(action.note);
      const nextEntry: IncomeEntry = {
        id:
          existingIndex >= 0
            ? (list[existingIndex].id ?? action.id ?? randomUUID())
            : (action.id ?? randomUUID()),
        name: action.name,
        amount: action.amount,
        date: action.date,
        status: action.status,
        ...(note ? { note } : {}),
      };
      if (existingIndex >= 0) {
        list[existingIndex] = nextEntry;
      } else {
        list.push(nextEntry);
      }
      nextRaw.incomes = list;
    } else if (action.action === "delete_income") {
      const list: IncomeEntry[] = budget.incomes.map((item) => ({ ...item }));
      const idx = findEntryIndex(list, action.id, action.legacyIndex);
      if (idx === -1) {
        throw new CashflowStoreError(404, "income entry not found");
      }
      list.splice(idx, 1);
      nextRaw.incomes = list;
    } else if (action.action === "upsert_debit") {
      const list: DebitConfigEntry[] = budget.debits.map((item) => ({ ...item }));
      const existingIndex = findEntryIndex(list, action.id, action.legacyIndex);
      const note = cleanOptionalText(action.note);
      const pointOffset =
        action.point_offset && action.point_offset > 0 ? action.point_offset : undefined;
      const nextEntry: DebitConfigEntry = {
        id:
          existingIndex >= 0
            ? (list[existingIndex].id ?? action.id ?? randomUUID())
            : (action.id ?? randomUUID()),
        name: action.name,
        amount: action.amount,
        date: action.date,
        status: action.status,
        ...(action.paid ? { paid: true } : {}),
        ...(pointOffset !== undefined ? { point_offset: pointOffset } : {}),
        ...(note ? { note } : {}),
      };
      if (existingIndex >= 0) {
        list[existingIndex] = nextEntry;
      } else {
        list.push(nextEntry);
      }
      nextRaw.debits = list;
    } else if (action.action === "delete_debit") {
      const list: DebitConfigEntry[] = budget.debits.map((item) => ({ ...item }));
      const idx = findEntryIndex(list, action.id, action.legacyIndex);
      if (idx === -1) {
        throw new CashflowStoreError(404, "debit entry not found");
      }
      list.splice(idx, 1);
      nextRaw.debits = list;
    } else if (action.action === "upsert_cash_buffer") {
      const list: CashBufferEntry[] = budget.cash_buffers.map((item) => ({ ...item }));
      const existingIndex = findEntryIndex(list, action.id, action.legacyIndex);
      const note = cleanOptionalText(action.note);
      const nextEntry: CashBufferEntry = {
        id:
          existingIndex >= 0
            ? (list[existingIndex].id ?? action.id ?? randomUUID())
            : (action.id ?? randomUUID()),
        name: action.name,
        amount: action.amount,
        ...(action.as_of ? { as_of: action.as_of } : {}),
        ...(note ? { note } : {}),
      };
      if (existingIndex >= 0) {
        list[existingIndex] = nextEntry;
      } else {
        list.push(nextEntry);
      }
      nextRaw.cash_buffers = list;
    } else if (action.action === "delete_cash_buffer") {
      const list: CashBufferEntry[] = budget.cash_buffers.map((item) => ({ ...item }));
      const idx = findEntryIndex(list, action.id, action.legacyIndex);
      if (idx === -1) {
        throw new CashflowStoreError(404, "cash buffer entry not found");
      }
      list.splice(idx, 1);
      nextRaw.cash_buffers = list;
    } else if (action.action === "generate_template") {
      const cardSpends = readCardSpendSuggestionsForMonth(action.targetMonth, budget);
      templateResult = generateMonthTemplate({
        targetMonth: action.targetMonth,
        budget,
        cardSpends,
        createId: (prefix) => `${prefix}-${randomUUID().slice(0, 8)}`,
      });
      nextRaw.incomes = [...budget.incomes, ...templateResult.incomes];
      nextRaw.debits = [...budget.debits, ...templateResult.debits];
    }

    const writtenBudget = writeBudgetJsonAtomic(budgetPath, nextRaw);
    return {
      data: buildSnapshot(writtenBudget, now),
      ...(templateResult ? { template: templateResult } : {}),
    };
  });
}
