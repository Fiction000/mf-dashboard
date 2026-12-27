import { migrateDb, openDbAtPath, type Db } from "@mf-dashboard/db";
import {
  listMerchantAiClassifications,
  listMerchantCategoryRules,
  listNonTransferTransactionsForClassification,
  upsertMerchantAiClassification,
  upsertSeedMerchantCategoryRules,
  upsertUserMerchantCategoryRule,
  type UpsertSeedRulesSummary,
  type UpsertUserMerchantCategoryRuleInput,
} from "@mf-dashboard/db/repository/category-classifications";
import {
  classifyMerchantWithGeminiDecisions,
  GEMINI_DECISIONS_MODEL,
  GEMINI_DECISIONS_PROMPT_VERSION,
  PaidTierRequiredError,
  type FetchLike,
  type GeminiClassificationStatus,
} from "./gemini-decisions.js";
import { isKnownOpaqueMerchant, isLocalOnlyPiiTransfer } from "./normalize.js";
import { groupUniqueMerchants, type RawMerchantTransaction } from "./pipeline.js";
import {
  CURATED_MERCHANT_RULES,
  evaluateTier1Rules,
  type ClassifierTxType,
  type DeterministicMerchantRule,
} from "./rules.js";

const INPUT_PRICE_PER_MILLION_USD = 0.1;

export interface ApplyCategoryClassificationsOptions {
  /** Existing Drizzle Db instance (preferred for tests). Mutually exclusive with `dbPath`. */
  db?: Db;
  /** File path to a local SQLite database. Mutually exclusive with `db`. */
  dbPath?: string;
  /** When true, do not run migrations or write to the database. */
  dryRun?: boolean;
  /** When true, re-run Tier 2 even for merchants already cached in `merchant_ai_classifications`. */
  force?: boolean;
  /** Skip migration step (useful when caller already migrated an in-memory DB). */
  skipMigrate?: boolean;
  /** Override curated seed rules (defaults to CURATED_MERCHANT_RULES). */
  seedRules?: readonly DeterministicMerchantRule[];
  /** Optional local-only user rules upserted with `source = 'user'` (never committed to git). */
  userRules?: readonly UpsertUserMerchantCategoryRuleInput[];
  /** Paid Tier Gemini API key (in-memory only; never logged). */
  apiKey?: string;
  /** Must be true (or GEMINI_DECISIONS_PAID_TIER=true) whenever uncached Tier 2 calls are needed. */
  paidTierConfirmed?: boolean;
  /** Disable Tier 2 Gemini calls (runs Tier 0 + Tier 1 only). */
  enableTier2?: boolean;
  /** Concurrency for Tier 2 API calls (default 5). */
  concurrency?: number;
  /** Exchange rate for cost estimate (default 155 JPY/USD). */
  usdJpy?: number;
  /** Injectable fetch for testing. */
  fetchImpl?: FetchLike;
  /** Optional API endpoint override. */
  endpoint?: string;
}

export interface ApplyCategoryClassificationsSummary {
  dryRun: boolean;
  force: boolean;
  model: string;
  promptVersion: string;
  totalTransactions: number;
  uniqueMerchants: number;
  seedRules: UpsertSeedRulesSummary;
  tier0PiiBlocked: number;
  tier1RuleMatched: number;
  tier1OpaqueCount: number;
  cachedSkipped: number;
  tier2Evaluated: number;
  apiCalls: number;
  persistedAiRows: number;
  piiSentToGeminiCount: number;
  statusCounts: Record<GeminiClassificationStatus, number>;
  totalInputTokens: number;
  totalOutputTokens: number;
  costUsd: number;
  costJpy: number;
}

function makeMerchantKey(normalizedMerchant: string, txType: ClassifierTxType): string {
  return `${normalizedMerchant}\0${txType}`;
}

async function readNonTransferTransactions(db: Db): Promise<RawMerchantTransaction[]> {
  const rows = await listNonTransferTransactionsForClassification(db);

  return rows.map((row) => ({
    description: row.description,
    type: row.type as ClassifierTxType,
    category: row.category,
    subCategory: row.subCategory,
  }));
}

async function safeListExistingRules(db: Db) {
  try {
    return await listMerchantCategoryRules(db, { enabledOnly: true });
  } catch {
    return [];
  }
}

async function safeListExistingAi(db: Db) {
  try {
    return await listMerchantAiClassifications(db);
  } catch {
    return [];
  }
}

function buildEffectiveRules(
  dbRules: Awaited<ReturnType<typeof listMerchantCategoryRules>>,
  seedRules: readonly DeterministicMerchantRule[],
): DeterministicMerchantRule[] {
  const convertedDbRules: DeterministicMerchantRule[] = dbRules.map((row) => ({
    id: `db-${row.id}`,
    matchType: row.matchType,
    pattern: row.pattern,
    txType: row.txType,
    category: row.category,
    subCategory: row.subCategory,
    priority: row.priority,
    source: row.source === "user" ? "user" : "curated",
    reason: `db:${row.source}`,
  }));

  // Merge existing DB rules (including high-priority user rules) with curated seed rules
  const existingKeys = new Set(
    convertedDbRules.map((r) => `${r.matchType}\0${r.txType}\0${r.pattern}`),
  );
  const merged = [...convertedDbRules];
  for (const rule of seedRules) {
    const key = `${rule.matchType}\0${rule.txType}\0${rule.pattern}`;
    if (!existingKeys.has(key)) {
      merged.push(rule);
    }
  }
  return merged;
}

/**
 * Idempotently apply local category classifications to a SQLite database:
 * 1) Applies pending Drizzle migrations (unless `dryRun` or `skipMigrate`).
 * 2) Evaluates unique `(normalizedMerchant, txType)` groups through Tier 0 -> Tier 1 -> cached -> Tier 2 (`gemini-decision-1`).
 * 3) Enforces Paid Tier guard and PII guard before any outbound call or data write.
 * 4) Upserts deterministic Tier 1 seed rules (`source = 'seed'`, preserving `source = 'user'`) and persists AI/opaque rows.
 * 5) NEVER modifies raw `transactions.category` / `sub_category` or `transaction_category_overrides`.
 */
export async function applyCategoryClassifications(
  options: ApplyCategoryClassificationsOptions,
): Promise<ApplyCategoryClassificationsSummary> {
  if (!options.db && !options.dbPath) {
    throw new Error("Either `db` or `dbPath` must be provided.");
  }

  const dryRun = options.dryRun ?? false;
  const force = options.force ?? false;
  const enableTier2 = options.enableTier2 ?? true;
  const concurrency = Math.max(1, options.concurrency ?? 5);
  const usdJpy = options.usdJpy ?? 155;
  const seedRules = options.seedRules ?? CURATED_MERCHANT_RULES;
  const paidTierConfirmed =
    options.paidTierConfirmed ?? process.env.GEMINI_DECISIONS_PAID_TIER === "true";

  const opened = options.db ? null : openDbAtPath(options.dbPath!);
  const db = options.db ?? opened!.db;

  try {
    // 1) Apply pending Drizzle migrations non-destructively (skipped in dry-run)
    if (!dryRun && !options.skipMigrate) {
      await migrateDb(db);
    }

    const [transactions, dbRules, existingAiRows] = await Promise.all([
      readNonTransferTransactions(db),
      safeListExistingRules(db),
      safeListExistingAi(db),
    ]);

    const mergedSeedAndInputRules: DeterministicMerchantRule[] = [
      ...(options.userRules ?? []).map((rule, idx) => ({
        id: `input-user-${idx}`,
        matchType: rule.matchType ?? ("exact_normalized" as const),
        pattern:
          rule.matchType === "regex"
            ? rule.normalizedMerchant.trim()
            : rule.normalizedMerchant.normalize("NFKC").toLowerCase().trim(),
        txType: rule.txType,
        category: rule.category,
        subCategory: rule.subCategory,
        priority: rule.priority ?? 1000,
        source: "user" as const,
        reason: "local:user-rules",
      })),
      ...seedRules,
    ];
    const effectiveRules = buildEffectiveRules(dbRules, mergedSeedAndInputRules);
    const cachedAiByKey = new Map(
      existingAiRows.map((row) => [makeMerchantKey(row.normalizedMerchant, row.txType), row]),
    );

    const groups = groupUniqueMerchants(transactions);

    const statusCounts: Record<GeminiClassificationStatus, number> = {
      applied: 0,
      needs_review: 0,
      abstained: 0,
      opaque: 0,
      error: 0,
    };

    let tier0PiiBlocked = 0;
    let tier1RuleMatched = 0;
    let tier1OpaqueCount = 0;
    let cachedSkipped = 0;

    const opaqueToPersist: Array<{ normalizedMerchant: string; txType: ClassifierTxType }> = [];
    const tier2Queue: Array<(typeof groups)[number]> = [];

    for (const group of groups) {
      const isPii =
        isLocalOnlyPiiTransfer(group.sampleDescription) ||
        isLocalOnlyPiiTransfer(group.normalizedMerchant);

      // Tier 1 deterministic rules (includes user-promoted rules + curated seed rules)
      const tier1 = evaluateTier1Rules(group.sampleDescription, group.txType, effectiveRules);
      if (tier1.matched) {
        tier1RuleMatched += 1;
        statusCounts.applied += 1;
        continue;
      }

      // Tier 1 known opaque marketplaces / wallets (Amazon, Apple, PayPay, etc.)
      if (tier1.opaque || isKnownOpaqueMerchant(group.normalizedMerchant)) {
        tier1OpaqueCount += 1;
        statusCounts.opaque += 1;

        const key = makeMerchantKey(group.normalizedMerchant, group.txType);
        const cached = cachedAiByKey.get(key);
        if (force || !cached || cached.status !== "opaque" || !cached.isOpaque) {
          opaqueToPersist.push({
            normalizedMerchant: group.normalizedMerchant,
            txType: group.txType,
          });
        }
        continue;
      }

      // Tier 0 PII gate: personal transfers / bank debits MUST NEVER leave the machine.
      if (isPii || !group.normalizedMerchant) {
        tier0PiiBlocked += 1;
        statusCounts.abstained += 1;
        continue;
      }

      // Check existing AI classification cache unless --force
      const key = makeMerchantKey(group.normalizedMerchant, group.txType);
      const cached = cachedAiByKey.get(key);
      if (!force && cached && cached.status !== "error") {
        cachedSkipped += 1;
        statusCounts[cached.status] += 1;
        continue;
      }

      if (!enableTier2) {
        statusCounts.abstained += 1;
        continue;
      }

      tier2Queue.push(group);
    }

    // Paid Tier guard BEFORE any outbound Gemini Decisions API call or DB data write
    if (tier2Queue.length > 0 && !paidTierConfirmed) {
      throw new PaidTierRequiredError();
    }

    let apiCalls = 0;
    let piiSentToGeminiCount = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let cursor = 0;

    const tier2Results: Array<Awaited<ReturnType<typeof classifyMerchantWithGeminiDecisions>>> = [];

    async function worker(): Promise<void> {
      while (cursor < tier2Queue.length) {
        const group = tier2Queue[cursor]!;
        cursor += 1;

        if (
          isLocalOnlyPiiTransfer(group.sampleDescription) ||
          isLocalOnlyPiiTransfer(group.normalizedMerchant)
        ) {
          piiSentToGeminiCount += 1;
        }

        apiCalls += 1;
        const decision = await classifyMerchantWithGeminiDecisions({
          normalizedMerchant: group.normalizedMerchant,
          rawDescription: group.sampleDescription,
          txType: group.txType,
          isRefund: group.isRefund,
          apiKey: options.apiKey ?? "",
          paidTierConfirmed,
          fetchImpl: options.fetchImpl,
          endpoint: options.endpoint,
        });

        tier2Results.push(decision);
      }
    }

    if (tier2Queue.length > 0) {
      const workers = Array.from({ length: Math.min(concurrency, tier2Queue.length) }, () =>
        worker(),
      );
      await Promise.all(workers);
    }

    for (const decision of tier2Results) {
      statusCounts[decision.status] += 1;
      totalInputTokens += decision.usage.totalInputTokens;
      totalOutputTokens += decision.usage.totalOutputTokens;
    }

    if (totalOutputTokens !== 0) {
      throw new Error(`Expected totalOutputTokens === 0, got ${totalOutputTokens}`);
    }
    if (piiSentToGeminiCount !== 0) {
      throw new Error(`Expected piiSentToGeminiCount === 0, got ${piiSentToGeminiCount}`);
    }

    // Persist seed rules and AI/opaque classifications only when not in --dry-run
    let seedSummary: UpsertSeedRulesSummary = { inserted: 0, updated: 0, unchanged: 0 };
    let persistedAiRows = 0;

    if (!dryRun) {
      seedSummary = await upsertSeedMerchantCategoryRules(
        db,
        seedRules.map((rule) => ({
          matchType: rule.matchType,
          pattern: rule.pattern,
          txType: rule.txType,
          category: rule.category,
          subCategory: rule.subCategory,
          priority: rule.priority,
          enabled: true,
        })),
      );

      for (const userRule of options.userRules ?? []) {
        await upsertUserMerchantCategoryRule(db, userRule);
      }

      for (const item of opaqueToPersist) {
        await upsertMerchantAiClassification(db, {
          normalizedMerchant: item.normalizedMerchant,
          txType: item.txType,
          category: null,
          subCategory: null,
          status: "opaque",
          confidence: 1,
          probabilitiesJson: null,
          isOpaque: true,
          model: "tier1_opaque",
          promptVersion: GEMINI_DECISIONS_PROMPT_VERSION,
        });
        persistedAiRows += 1;
      }

      for (const decision of tier2Results) {
        await upsertMerchantAiClassification(db, {
          normalizedMerchant: decision.normalizedMerchant,
          txType: decision.txType,
          category: decision.category,
          subCategory: decision.subCategory,
          status: decision.status,
          confidence: decision.confidence,
          probabilitiesJson: decision.probabilities ? JSON.stringify(decision.probabilities) : null,
          isOpaque: decision.isOpaque,
          model: decision.model,
          promptVersion: decision.promptVersion,
        });
        persistedAiRows += 1;
      }
    }

    const costUsd = (totalInputTokens / 1_000_000) * INPUT_PRICE_PER_MILLION_USD;
    const costJpy = costUsd * usdJpy;

    return {
      dryRun,
      force,
      model: GEMINI_DECISIONS_MODEL,
      promptVersion: GEMINI_DECISIONS_PROMPT_VERSION,
      totalTransactions: transactions.length,
      uniqueMerchants: groups.length,
      seedRules: seedSummary,
      tier0PiiBlocked,
      tier1RuleMatched,
      tier1OpaqueCount,
      cachedSkipped,
      tier2Evaluated: tier2Queue.length,
      apiCalls,
      persistedAiRows,
      piiSentToGeminiCount,
      statusCounts,
      totalInputTokens,
      totalOutputTokens,
      costUsd,
      costJpy,
    };
  } finally {
    opened?.close();
  }
}
