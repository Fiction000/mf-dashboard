import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { GEMINI_DECISIONS_MODEL } from "../src/category-classifier/gemini-decisions.js";
import { normalizeMerchant, redactPiiDescription } from "../src/category-classifier/normalize.js";
import {
  classifyUniqueMerchants,
  type MerchantPipelineResult,
  type RawMerchantTransaction,
} from "../src/category-classifier/pipeline.js";

const INPUT_PRICE_PER_MILLION_USD = 0.1;

interface CliOptions {
  dbPath: string;
  outMd?: string;
  outJson?: string;
  concurrency: number;
  usdJpy: number;
  enableTier2: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  let dbPath = "";
  let outMd: string | undefined;
  let outJson: string | undefined;
  let concurrency = 5;
  let usdJpy = 155;
  let enableTier2 = true;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db" && argv[i + 1]) {
      dbPath = argv[++i]!;
    } else if (arg === "--out-md" && argv[i + 1]) {
      outMd = argv[++i]!;
    } else if (arg === "--out-json" && argv[i + 1]) {
      outJson = argv[++i]!;
    } else if (arg === "--concurrency" && argv[i + 1]) {
      concurrency = Number.parseInt(argv[++i]!, 10) || 5;
    } else if (arg === "--usd-jpy" && argv[i + 1]) {
      usdJpy = Number.parseFloat(argv[++i]!) || 155;
    } else if (arg === "--no-tier2") {
      enableTier2 = false;
    }
  }

  if (!dbPath) {
    throw new Error(
      "Usage: tsx scripts/classify-dry-run.ts --db <copied-db-path> [--out-md <path>] [--out-json <path>] [--concurrency 5] [--no-tier2]",
    );
  }

  return { dbPath: resolve(dbPath), outMd, outJson, concurrency, usdJpy, enableTier2 };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

function formatPct(part: number, total: number): string {
  if (total === 0) return "0.0%";
  return `${((part / total) * 100).toFixed(1)}%`;
}

function readTransactionsReadOnly(dbPath: string): RawMerchantTransaction[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db
      .prepare(
        `SELECT description, type, category, sub_category
         FROM transactions
         WHERE is_transfer = 0 AND type IN ('expense', 'income')`,
      )
      .all() as Array<{
      description: string | null;
      type: "expense" | "income";
      category: string | null;
      sub_category: string | null;
    }>;

    return rows.map((row) => ({
      description: row.description,
      type: row.type,
      category: row.category,
      subCategory: row.sub_category,
    }));
  } finally {
    db.close();
  }
}

function buildMarkdownReport(params: {
  transactions: RawMerchantTransaction[];
  results: MerchantPipelineResult[];
  uniqueMerchantCount: number;
  tierCounts: Record<string, number>;
  statusCounts: Record<string, number>;
  apiCalls: number;
  piiBlockedCount: number;
  piiSentToGeminiCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  costUsd: number;
  costJpy: number;
  usdJpy: number;
  latency: { min: number; p50: number; p95: number; max: number; mean: number };
  beforeNoise: {
    uncategorizedTx: number;
    otherMiscTx: number;
    opaqueMisclassifiedTx: number;
  };
  afterNoise: {
    resolvedFromUncategorizedTx: number;
    resolvedFromOtherMiscTx: number;
    remainingUncategorizedNonPiiTx: number;
    remainingUncategorizedPiiTx: number;
    flaggedOpaqueTx: number;
    needsReviewTx: number;
    appliedTotalTx: number;
  };
}): string {
  const {
    transactions,
    results,
    uniqueMerchantCount,
    tierCounts,
    statusCounts,
    apiCalls,
    piiBlockedCount,
    piiSentToGeminiCount,
    totalInputTokens,
    totalOutputTokens,
    costUsd,
    costJpy,
    usdJpy,
    latency,
    beforeNoise,
    afterNoise,
  } = params;

  const lines: string[] = [];
  lines.push("# mf-dashboard Local Category Classification Dry-Run Report");
  lines.push("");
  lines.push(`- **Generated at**: ${new Date().toISOString()}`);
  lines.push(`- **Model**: \`${GEMINI_DECISIONS_MODEL}\` (Paid Tier, $0 output tokens)`);
  lines.push(`- **Non-transfer transactions analyzed**: ${transactions.length}`);
  lines.push(`- **Unique normalized (merchant, tx_type) groups**: ${uniqueMerchantCount}`);
  lines.push("");

  lines.push("## Safety & Invariant Verification");
  lines.push("");
  lines.push("| Invariant | Observed | Status |");
  lines.push("| --- | --- | --- |");
  lines.push(
    `| Output tokens === 0 | ${totalOutputTokens} | ${totalOutputTokens === 0 ? "PASS" : "FAIL"} |`,
  );
  lines.push(`| PII transfers blocked locally | ${piiBlockedCount} | PASS |`);
  lines.push(
    `| PII transfers sent to Gemini | ${piiSentToGeminiCount} | ${piiSentToGeminiCount === 0 ? "PASS" : "FAIL"} |`,
  );
  lines.push("| MF production writes (`/cf/update`) | 0 (read-only DB copy) | PASS |");
  lines.push("");

  lines.push("## Tier & Status Breakdown (Unique Normalized Merchants)");
  lines.push("");
  lines.push("| Tier | Unique Merchants | Share | Transactions |");
  lines.push("| --- | ---: | ---: | ---: |");
  for (const tier of ["tier0_pii_blocked", "tier1_rule", "tier1_opaque", "tier2_gemini"] as const) {
    const merchantCount = tierCounts[tier] ?? 0;
    const txCount = results
      .filter((r) => r.tier === tier)
      .reduce((sum, r) => sum + r.transactionCount, 0);
    lines.push(
      `| \`${tier}\` | ${merchantCount} | ${formatPct(merchantCount, uniqueMerchantCount)} | ${txCount} (${formatPct(txCount, transactions.length)}) |`,
    );
  }
  lines.push("");

  lines.push("| Status | Unique Merchants | Share | Transactions |");
  lines.push("| --- | ---: | ---: | ---: |");
  for (const status of ["applied", "needs_review", "opaque", "abstained", "error"] as const) {
    const merchantCount = statusCounts[status] ?? 0;
    const txCount = results
      .filter((r) => r.status === status)
      .reduce((sum, r) => sum + r.transactionCount, 0);
    lines.push(
      `| \`${status}\` | ${merchantCount} | ${formatPct(merchantCount, uniqueMerchantCount)} | ${txCount} (${formatPct(txCount, transactions.length)}) |`,
    );
  }
  lines.push("");

  lines.push("## API Cost & Latency Metrics (`gemini-decision-1`)");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Total API calls | ${apiCalls} |`);
  lines.push(`| Total input tokens | ${totalInputTokens.toLocaleString("en-US")} |`);
  lines.push(`| Total output tokens | ${totalOutputTokens} |`);
  lines.push(
    `| Avg input tokens / call | ${apiCalls > 0 ? Math.round(totalInputTokens / apiCalls) : 0} |`,
  );
  lines.push(
    `| Estimated cost (USD @ $${INPUT_PRICE_PER_MILLION_USD}/1M input) | $${costUsd.toFixed(6)} |`,
  );
  lines.push(`| Estimated cost (JPY @ ¥${usdJpy}/USD) | ¥${costJpy.toFixed(3)} |`);
  lines.push(`| Latency p50 | ${latency.p50} ms |`);
  lines.push(`| Latency p95 | ${latency.p95} ms |`);
  lines.push(
    `| Latency mean / min / max | ${latency.mean} ms / ${latency.min} ms / ${latency.max} ms |`,
  );
  lines.push("");

  lines.push("## Before / After Noise Reduction (Transaction-Level)");
  lines.push("");
  lines.push("| Metric | Before (Raw MF) | After (Tier 0/1/2 Hybrid) |");
  lines.push("| --- | ---: | ---: |");
  lines.push(
    `| \`未分類\` transactions | ${beforeNoise.uncategorizedTx} (${formatPct(beforeNoise.uncategorizedTx, transactions.length)}) | ${afterNoise.remainingUncategorizedNonPiiTx} non-PII + ${afterNoise.remainingUncategorizedPiiTx} local-only PII |`,
  );
  lines.push(
    `| \`その他/雑費\` (PayPal etc.) transactions | ${beforeNoise.otherMiscTx} | ${beforeNoise.otherMiscTx - afterNoise.resolvedFromOtherMiscTx} remaining (${afterNoise.resolvedFromOtherMiscTx} cleanly reclassified) |`,
  );
  lines.push(
    `| Opaque gateways (Amazon/Apple/PayPay) silently forced into single category | ${beforeNoise.opaqueMisclassifiedTx} | 0 (${afterNoise.flaggedOpaqueTx} explicitly flagged \`opaque\`) |`,
  );
  lines.push(
    `| Auto-applied (\`status = applied\`) transactions | — | ${afterNoise.appliedTotalTx} (${formatPct(afterNoise.appliedTotalTx, transactions.length)}) |`,
  );
  lines.push(
    `| Queued for human review (\`status = needs_review\`) | — | ${afterNoise.needsReviewTx} |`,
  );
  lines.push("");

  const tier2Results = results.filter((r) => r.tier === "tier2_gemini");
  lines.push(`## Tier 2 Gemini Classification Results (${tier2Results.length} Unique Merchants)`);
  lines.push("");
  lines.push(
    "| Merchant (Normalized) | Type | Tx | Status | Category | Sub-Category | Conf | Opaque P | Latency |",
  );
  lines.push("| --- | --- | ---: | --- | --- | --- | ---: | ---: | ---: |");
  for (const r of tier2Results) {
    const label = r.redactedLabel.replace(/\|/g, "\\|");
    const conf = r.confidence !== null ? r.confidence.toFixed(3) : "-";
    const opq = r.opaqueProbability !== null ? r.opaqueProbability.toFixed(3) : "-";
    lines.push(
      `| ${label} | ${r.txType} | ${r.transactionCount} | \`${r.status}\` | ${r.category ?? "-"} | ${r.subCategory ?? "-"} | ${conf} | ${opq} | ${r.latencyMs}ms |`,
    );
  }
  lines.push("");

  const tier1RuleResults = results.filter((r) => r.tier === "tier1_rule");
  lines.push(`## Tier 1 Deterministic Rule Matches (${tier1RuleResults.length} Unique Merchants)`);
  lines.push("");
  lines.push("| Merchant (Normalized) | Type | Tx | Rule ID | Category | Sub-Category |");
  lines.push("| --- | --- | ---: | --- | --- | --- |");
  for (const r of tier1RuleResults) {
    const label = r.redactedLabel.replace(/\|/g, "\\|");
    lines.push(
      `| ${label} | ${r.txType} | ${r.transactionCount} | \`${r.ruleId}\` | ${r.category} | ${r.subCategory} |`,
    );
  }
  lines.push("");

  const opaqueResults = results.filter((r) => r.tier === "tier1_opaque");
  lines.push(`## Tier 1 Known Opaque Gateways (${opaqueResults.length} Unique Merchants)`);
  lines.push("");
  lines.push("| Merchant (Normalized) | Type | Tx | Status |");
  lines.push("| --- | --- | ---: | --- |");
  for (const r of opaqueResults) {
    lines.push(
      `| ${r.redactedLabel.replace(/\|/g, "\\|")} | ${r.txType} | ${r.transactionCount} | \`${r.status}\` |`,
    );
  }
  lines.push("");

  const piiResults = results.filter((r) => r.tier === "tier0_pii_blocked");
  lines.push(`## Tier 0 Local-Only PII Blocked (${piiResults.length} Unique Groups, Redacted)`);
  lines.push("");
  lines.push("| Redacted Label | Type | Tx | Sent to Gemini |");
  lines.push("| --- | --- | ---: | ---: |");
  for (const r of piiResults) {
    lines.push(`| ${r.redactedLabel} | ${r.txType} | ${r.transactionCount} | 0 |`);
  }
  lines.push("");

  return lines.join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const transactions = readTransactionsReadOnly(options.dbPath);

  const summary = await classifyUniqueMerchants({
    transactions,
    apiKey: process.env.GEMINI_API_KEY ?? "",
    paidTierConfirmed: process.env.GEMINI_DECISIONS_PAID_TIER === "true",
    enableTier2: options.enableTier2,
    concurrency: options.concurrency,
  });

  if (summary.totalOutputTokens !== 0) {
    throw new Error(`Expected totalOutputTokens === 0, got ${summary.totalOutputTokens}`);
  }
  if (summary.piiSentToGeminiCount !== 0) {
    throw new Error(`Expected piiSentToGeminiCount === 0, got ${summary.piiSentToGeminiCount}`);
  }

  // Compute transaction-level before/after noise reduction
  const resultByKey = new Map<string, MerchantPipelineResult>();
  for (const r of summary.results) {
    resultByKey.set(`${r.normalizedMerchant}\0${r.txType}`, r);
  }

  let uncategorizedTx = 0;
  let otherMiscTx = 0;
  let opaqueMisclassifiedTx = 0;
  let resolvedFromUncategorizedTx = 0;
  let resolvedFromOtherMiscTx = 0;
  let remainingUncategorizedNonPiiTx = 0;
  let remainingUncategorizedPiiTx = 0;
  let flaggedOpaqueTx = 0;
  let needsReviewTx = 0;
  let appliedTotalTx = 0;

  for (const tx of transactions) {
    const normalized = normalizeMerchant(tx.description).normalized;
    const classified = resultByKey.get(`${normalized}\0${tx.type}`);

    const rawIsUncat = !tx.category || tx.category === "未分類";
    const rawIsOtherMisc = tx.category === "その他" && tx.subCategory === "雑費";

    if (rawIsUncat) uncategorizedTx += 1;
    if (rawIsOtherMisc) otherMiscTx += 1;
    if (classified?.isOpaque && !rawIsUncat) {
      opaqueMisclassifiedTx += 1;
    }

    if (classified?.status === "applied") {
      appliedTotalTx += 1;
      if (rawIsUncat) resolvedFromUncategorizedTx += 1;
      if (rawIsOtherMisc) resolvedFromOtherMiscTx += 1;
    } else if (classified?.status === "opaque") {
      flaggedOpaqueTx += 1;
    } else if (classified?.status === "needs_review") {
      needsReviewTx += 1;
      if (rawIsUncat) remainingUncategorizedNonPiiTx += 1;
    } else if (rawIsUncat) {
      if (classified?.tier === "tier0_pii_blocked") {
        remainingUncategorizedPiiTx += 1;
      } else {
        remainingUncategorizedNonPiiTx += 1;
      }
    }
  }

  const costUsd = (summary.totalInputTokens / 1_000_000) * INPUT_PRICE_PER_MILLION_USD;
  const costJpy = costUsd * options.usdJpy;
  const latencies = summary.latenciesMs;
  const latency = {
    min: latencies.length > 0 ? Math.min(...latencies) : 0,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    max: latencies.length > 0 ? Math.max(...latencies) : 0,
    mean:
      latencies.length > 0
        ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length)
        : 0,
  };

  const anonymizedJson = {
    generatedAt: new Date().toISOString(),
    model: GEMINI_DECISIONS_MODEL,
    totalTransactionCount: summary.totalTransactionCount,
    uniqueMerchantCount: summary.uniqueMerchantCount,
    tierCounts: summary.tierCounts,
    statusCounts: summary.statusCounts,
    apiCalls: summary.apiCalls,
    piiBlockedCount: summary.piiBlockedCount,
    piiSentToGeminiCount: summary.piiSentToGeminiCount,
    totalInputTokens: summary.totalInputTokens,
    totalOutputTokens: summary.totalOutputTokens,
    costUsd,
    costJpy,
    usdJpy: options.usdJpy,
    latency,
    beforeNoise: { uncategorizedTx, otherMiscTx, opaqueMisclassifiedTx },
    afterNoise: {
      resolvedFromUncategorizedTx,
      resolvedFromOtherMiscTx,
      remainingUncategorizedNonPiiTx,
      remainingUncategorizedPiiTx,
      flaggedOpaqueTx,
      needsReviewTx,
      appliedTotalTx,
    },
    results: summary.results.map((r) => ({
      label:
        r.tier === "tier0_pii_blocked"
          ? redactPiiDescription(r.normalizedMerchant)
          : r.redactedLabel,
      txType: r.txType,
      transactionCount: r.transactionCount,
      tier: r.tier,
      status: r.status,
      category: r.category,
      subCategory: r.subCategory,
      confidence: r.confidence,
      isOpaque: r.isOpaque,
      opaqueProbability: r.opaqueProbability,
      ruleId: r.ruleId,
      usage: r.usage,
      latencyMs: r.latencyMs,
      errorCode: r.errorCode,
    })),
  };

  const markdown = buildMarkdownReport({
    transactions,
    results: summary.results,
    uniqueMerchantCount: summary.uniqueMerchantCount,
    tierCounts: summary.tierCounts,
    statusCounts: summary.statusCounts,
    apiCalls: summary.apiCalls,
    piiBlockedCount: summary.piiBlockedCount,
    piiSentToGeminiCount: summary.piiSentToGeminiCount,
    totalInputTokens: summary.totalInputTokens,
    totalOutputTokens: summary.totalOutputTokens,
    costUsd,
    costJpy,
    usdJpy: options.usdJpy,
    latency,
    beforeNoise: { uncategorizedTx, otherMiscTx, opaqueMisclassifiedTx },
    afterNoise: {
      resolvedFromUncategorizedTx,
      resolvedFromOtherMiscTx,
      remainingUncategorizedNonPiiTx,
      remainingUncategorizedPiiTx,
      flaggedOpaqueTx,
      needsReviewTx,
      appliedTotalTx,
    },
  });

  if (options.outMd) {
    mkdirSync(dirname(options.outMd), { recursive: true });
    writeFileSync(options.outMd, markdown, "utf8");
  }
  if (options.outJson) {
    mkdirSync(dirname(options.outJson), { recursive: true });
    writeFileSync(options.outJson, JSON.stringify(anonymizedJson, null, 2), "utf8");
  }

  console.log(
    JSON.stringify(
      {
        uniqueMerchantCount: anonymizedJson.uniqueMerchantCount,
        totalTransactionCount: anonymizedJson.totalTransactionCount,
        tierCounts: anonymizedJson.tierCounts,
        statusCounts: anonymizedJson.statusCounts,
        apiCalls: anonymizedJson.apiCalls,
        piiBlockedCount: anonymizedJson.piiBlockedCount,
        piiSentToGeminiCount: anonymizedJson.piiSentToGeminiCount,
        totalInputTokens: anonymizedJson.totalInputTokens,
        totalOutputTokens: anonymizedJson.totalOutputTokens,
        costUsd: anonymizedJson.costUsd,
        costJpy: anonymizedJson.costJpy,
        latency: anonymizedJson.latency,
        beforeNoise: anonymizedJson.beforeNoise,
        afterNoise: anonymizedJson.afterNoise,
      },
      null,
      2,
    ),
  );
}

await main();
