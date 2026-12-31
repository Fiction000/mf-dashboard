import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { getDbPath } from "@mf-dashboard/db/db-path";
import {
  createCategoryResolutionContext,
  resolveEffectiveCategory,
} from "@mf-dashboard/db/shared/effective-category";
import { amazonOrdersCacheSchema, getDemoAmazonOrders, type AmazonOrder } from "./amazon-orders";
import { appleReceiptsCacheSchema, type AppleReceipt } from "./apple-receipts";
import {
  budgetSchema,
  loansSchema,
  markdownBudget,
  subscriptionsSchema,
  type AccountOverride,
} from "./config";
import { summarize, type Statement, type Status, type Transaction } from "./summary";

type DataPath = string | undefined | (() => string);

function read<T>(source: DataPath, load: (path: string) => T) {
  try {
    const path = typeof source === "function" ? source() : source;
    return path ? load(path) : null;
  } catch {
    return null;
  }
}
function json(path: string | undefined): unknown {
  return read(path, (p) => JSON.parse(readFileSync(p, "utf8")));
}
function database<T>(path: DataPath, query: (db: DatabaseSync) => T) {
  return read(path, (p) => {
    const db = new DatabaseSync(p, { readOnly: true });
    try {
      return query(db);
    } finally {
      db.close();
    }
  });
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return new Set(rows.flatMap((row) => (typeof row.name === "string" ? [row.name] : [])));
}

type Categories = Parameters<typeof createCategoryResolutionContext>[0];
function moneyForward(db: DatabaseSync) {
  const accountCols = tableColumns(db, "accounts");
  const statusCols = tableColumns(db, "account_statuses");
  const nameCol = accountCols.has("name") ? "a.name" : "NULL";
  const totalAssetsCol = statusCols.has("total_assets") ? "s.total_assets" : "NULL";
  const errorMsgCol = statusCols.has("error_message") ? "s.error_message" : "NULL";

  const statuses = db
    .prepare(`SELECT a.id, ${nameCol} name, s.status, s.last_updated updated,
    ${totalAssetsCol} totalAssets, ${errorMsgCol} errorMessage
    FROM accounts a
    LEFT JOIN account_statuses s ON s.account_id=a.id WHERE a.is_active=1`)
    .all() as Status[];
  const context = createCategoryResolutionContext({
    overrides: db
      .prepare(
        "SELECT mf_id mfId, category, sub_category subCategory FROM transaction_category_overrides",
      )
      .all() as Categories["overrides"],
    rules: db
      .prepare(
        "SELECT id, match_type matchType, pattern, tx_type txType, category, sub_category subCategory, priority, enabled FROM merchant_category_rules WHERE enabled=1",
      )
      .all() as unknown as Categories["rules"],
    aiClassifications: db
      .prepare(
        "SELECT normalized_merchant normalizedMerchant, tx_type txType, category, sub_category subCategory, status, is_opaque isOpaque FROM merchant_ai_classifications WHERE status='applied'",
      )
      .all() as unknown as Categories["aiClassifications"],
  });
  const rows = db
    .prepare(`SELECT t.date, t.account_id accountId,t.type,t.amount, t.mf_id mfId, t.description,
    t.category,t.sub_category subCategory, t.is_transfer isTransfer,
    t.is_excluded_from_calculation excluded, o.note
    FROM transactions t LEFT JOIN transaction_category_overrides o ON o.mf_id=t.mf_id
    WHERE t.date>=date('now','+9 hours','start of month','-1 month')`)
    .all();
  const transactions: Transaction[] = rows.map((row) => {
    const tx = {
      mfId: String(row.mfId),
      type: String(row.type),
      description: String(row.description ?? ""),
      isTransfer: !!row.isTransfer,
      category: String(row.category ?? ""),
      subCategory: String(row.subCategory ?? ""),
    };
    const effective = resolveEffectiveCategory(tx, context);
    return {
      ...tx,
      category: effective.category ?? tx.category,
      subCategory: effective.subCategory ?? tx.subCategory,
      merchant: tx.description,
      date: String(row.date),
      amount: Number(row.amount),
      accountId: row.accountId as number | null,
      excluded: !!row.excluded,
      tags: [effective.category, effective.subCategory, row.note].join(" "),
    };
  });
  return { transactions, statuses };
}

export function readAccountOverrides(): Map<number, AccountOverride> {
  const env = process.env;
  if (env.DEMO_MODE === "true" || !env.BUDGET_JSON_PATH) return new Map();
  const parsed = budgetSchema.safeParse(json(env.BUDGET_JSON_PATH));
  if (!parsed.success) return new Map();
  return new Map(parsed.data.account_overrides.map((item) => [item.account, item]));
}

export function readAppleReceipts(): AppleReceipt[] {
  const env = process.env;
  if (env.DEMO_MODE === "true" || !env.APPLE_RECEIPTS_JSON_PATH) return [];
  const parsed = appleReceiptsCacheSchema.safeParse(json(env.APPLE_RECEIPTS_JSON_PATH));
  return parsed.success ? parsed.data.receipts : [];
}

export function readAmazonOrders(): AmazonOrder[] {
  const env = process.env;
  if (env.DEMO_MODE === "true") return getDemoAmazonOrders();
  if (!env.AMAZON_ORDERS_JSON_PATH) return [];
  const parsed = amazonOrdersCacheSchema.safeParse(json(env.AMAZON_ORDERS_JSON_PATH));
  return parsed.success ? parsed.data.orders : [];
}

export function readMoney() {
  const env = process.env;
  if (
    env.DEMO_MODE === "true" ||
    !(env.BUDGET_JSON_PATH || env.BUDGET_MD_PATH || env.PAYPAY_DB_PATH || env.MONEY_PUBLIC_HOST)
  )
    return undefined;
  const structured = budgetSchema.safeParse(json(env.BUDGET_JSON_PATH)).data;
  const budget =
    structured ?? read(env.BUDGET_MD_PATH, (p) => markdownBudget(readFileSync(p, "utf8")));
  if (!budget) return null;
  const mf = database(getDbPath, moneyForward);
  if (!mf) return null;
  const statements = database(
    env.PAYPAY_DB_PATH,
    (db) =>
      db
        .prepare(`
    SELECT COALESCE(r.use_cancel_date, '') date, COALESCE(r.merchant_raw, '') merchant,
    COALESCE(r.payment_class, '') method, COALESCE(r.payment_class_raw, '') terms,
    r.usage_amount_yen amount, r.current_payment_yen payment,
    COALESCE(r.due_date, '') due, r.future_balance_yen future
    FROM statement_rows r JOIN sources s ON s.id=r.source_id WHERE s.state='active'`)
        .all() as Statement[],
  );
  const register =
    subscriptionsSchema.safeParse(json(env.SUBSCRIPTIONS_REGISTER_PATH)).data ?? null;
  const loans = loansSchema.safeParse(json(env.LOANS_JSON_PATH)).data ?? null;
  try {
    const summary = summarize({
      ...mf,
      budget,
      statements,
      register,
      loans,
      report: json(env.PAYPAY_MIDMONTH_OVERRIDE_PATH),
      now: new Date(),
    });
    return {
      ...summary,
      budgetFallback: !structured && !!env.BUDGET_JSON_PATH && existsSync(env.BUDGET_JSON_PATH),
    };
  } catch {
    return null;
  }
}
