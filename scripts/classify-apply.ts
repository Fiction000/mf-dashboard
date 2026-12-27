import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { UpsertUserMerchantCategoryRuleInput } from "@mf-dashboard/db/repository/category-classifications";
import { applyCategoryClassifications } from "../packages/analytics/src/category-classifier/apply.ts";

interface CliOptions {
  dbPath: string;
  userRulesPath?: string;
  dryRun: boolean;
  force: boolean;
  enableTier2: boolean;
  concurrency: number;
  usdJpy: number;
}

function parseArgs(argv: string[]): CliOptions {
  const args = argv.filter((arg) => arg !== "--");
  let dbPath = "";
  let userRulesPath = process.env.LOCAL_CATEGORY_RULES_PATH?.trim() || undefined;
  let dryRun = false;
  let force = false;
  let enableTier2 = true;
  let concurrency = 5;
  let usdJpy = 155;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--db" && args[i + 1]) {
      dbPath = args[++i]!;
    } else if (arg?.startsWith("--db=")) {
      dbPath = arg.slice("--db=".length);
    } else if (arg === "--user-rules" && args[i + 1]) {
      userRulesPath = args[++i]!;
    } else if (arg?.startsWith("--user-rules=")) {
      userRulesPath = arg.slice("--user-rules=".length);
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--no-tier2") {
      enableTier2 = false;
    } else if (arg === "--concurrency" && args[i + 1]) {
      concurrency = Number.parseInt(args[++i]!, 10) || 5;
    } else if (arg === "--usd-jpy" && args[i + 1]) {
      usdJpy = Number.parseFloat(args[++i]!) || 155;
    }
  }

  if (!dbPath) {
    throw new Error(
      "Usage: pnpm classify:apply -- --db <sqlite-path> [--user-rules <json-path>] [--dry-run] [--force] [--no-tier2] [--concurrency 5]",
    );
  }

  const resolvedDbPath = resolve(dbPath);
  if (!existsSync(resolvedDbPath)) {
    throw new Error(`SQLite database not found: ${resolvedDbPath}`);
  }

  return {
    dbPath: resolvedDbPath,
    userRulesPath: userRulesPath ? resolve(userRulesPath) : undefined,
    dryRun,
    force,
    enableTier2,
    concurrency,
    usdJpy,
  };
}

function loadLocalUserRules(filePath: string | undefined): UpsertUserMerchantCategoryRuleInput[] {
  if (!filePath || !existsSync(filePath)) return [];
  const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  const entries = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { rules?: unknown }).rules)
      ? (raw as { rules: unknown[] }).rules
      : [];
  const parsed: UpsertUserMerchantCategoryRuleInput[] = [];
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const pattern =
      typeof rec.normalizedMerchant === "string"
        ? rec.normalizedMerchant
        : typeof rec.pattern === "string"
          ? rec.pattern
          : "";
    const category = typeof rec.category === "string" ? rec.category.trim() : "";
    const subCategory = typeof rec.subCategory === "string" ? rec.subCategory.trim() : "";
    if (!pattern.trim() || !category || !subCategory) continue;
    const matchType = rec.matchType === "regex" ? "regex" : "exact_normalized";
    const txType =
      rec.txType === "expense" || rec.txType === "income" || rec.txType === "any"
        ? rec.txType
        : "any";
    const priority = typeof rec.priority === "number" ? rec.priority : undefined;
    parsed.push({
      normalizedMerchant: pattern,
      matchType,
      txType,
      category,
      subCategory,
      priority,
    });
  }
  return parsed;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const userRules = loadLocalUserRules(options.userRulesPath);
  const summary = await applyCategoryClassifications({
    dbPath: options.dbPath,
    userRules,
    dryRun: options.dryRun,
    force: options.force,
    enableTier2: options.enableTier2,
    concurrency: options.concurrency,
    usdJpy: options.usdJpy,
    apiKey: process.env.GEMINI_API_KEY ?? "",
    paidTierConfirmed: process.env.GEMINI_DECISIONS_PAID_TIER === "true",
  });

  console.log(JSON.stringify(summary, null, 2));
}

await main();
