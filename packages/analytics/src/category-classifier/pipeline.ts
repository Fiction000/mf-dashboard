import {
  classifyMerchantWithGeminiDecisions,
  GEMINI_DECISIONS_MODEL,
  GEMINI_DECISIONS_PROMPT_VERSION,
  type FetchLike,
  type GeminiClassificationStatus,
  type GeminiDecisionUsage,
} from "./gemini-decisions.js";
import { isLocalOnlyPiiTransfer, normalizeMerchant, redactPiiDescription } from "./normalize.js";
import {
  CURATED_MERCHANT_RULES,
  evaluateTier1Rules,
  type ClassifierTxType,
  type DeterministicMerchantRule,
} from "./rules.js";

export interface RawMerchantTransaction {
  description: string | null;
  type: ClassifierTxType;
  category: string | null;
  subCategory: string | null;
}

export interface UniqueMerchantGroup {
  normalizedMerchant: string;
  txType: ClassifierTxType;
  sampleDescription: string;
  isRefund: boolean;
  transactionCount: number;
  rawCategories: string[];
}

export type ClassificationTier =
  | "tier0_pii_blocked"
  | "tier1_rule"
  | "tier1_opaque"
  | "tier2_gemini";

export interface MerchantPipelineResult {
  normalizedMerchant: string;
  redactedLabel: string;
  txType: ClassifierTxType;
  transactionCount: number;
  isRefund: boolean;
  tier: ClassificationTier;
  status: GeminiClassificationStatus;
  category: string | null;
  subCategory: string | null;
  confidence: number | null;
  isOpaque: boolean;
  opaqueProbability: number | null;
  ruleId: string | null;
  choice: string | null;
  probabilities: Record<string, number> | null;
  model: string | null;
  promptVersion: string | null;
  usage: GeminiDecisionUsage;
  latencyMs: number;
  errorCode?: string;
  errorMessage?: string;
}

export interface ClassifyMerchantsPipelineOptions {
  transactions: readonly RawMerchantTransaction[];
  rules?: readonly DeterministicMerchantRule[];
  apiKey?: string;
  paidTierConfirmed?: boolean;
  enableTier2?: boolean;
  concurrency?: number;
  fetchImpl?: FetchLike;
  endpoint?: string;
}

export interface ClassifyMerchantsPipelineSummary {
  results: MerchantPipelineResult[];
  uniqueMerchantCount: number;
  totalTransactionCount: number;
  tierCounts: Record<ClassificationTier, number>;
  statusCounts: Record<GeminiClassificationStatus, number>;
  apiCalls: number;
  piiBlockedCount: number;
  piiSentToGeminiCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  latenciesMs: number[];
}

export function groupUniqueMerchants(
  transactions: readonly RawMerchantTransaction[],
): UniqueMerchantGroup[] {
  const map = new Map<
    string,
    {
      normalizedMerchant: string;
      txType: ClassifierTxType;
      sampleDescription: string;
      isRefund: boolean;
      transactionCount: number;
      rawCategorySet: Set<string>;
    }
  >();

  for (const tx of transactions) {
    const raw = tx.description ?? "";
    const { normalized, isRefund } = normalizeMerchant(raw);
    const key = `${normalized}\0${tx.type}`;
    const existing = map.get(key);
    const rawCatLabel = `${tx.category ?? "未分類"}/${tx.subCategory ?? "未分類"}`;

    if (existing) {
      existing.transactionCount += 1;
      existing.isRefund = existing.isRefund && isRefund;
      existing.rawCategorySet.add(rawCatLabel);
    } else {
      map.set(key, {
        normalizedMerchant: normalized,
        txType: tx.type,
        sampleDescription: raw,
        isRefund,
        transactionCount: 1,
        rawCategorySet: new Set([rawCatLabel]),
      });
    }
  }

  return Array.from(map.values())
    .map((entry) => ({
      normalizedMerchant: entry.normalizedMerchant,
      txType: entry.txType,
      sampleDescription: entry.sampleDescription,
      isRefund: entry.isRefund,
      transactionCount: entry.transactionCount,
      rawCategories: Array.from(entry.rawCategorySet).sort(),
    }))
    .sort((a, b) => b.transactionCount - a.transactionCount);
}

/**
 * Run Tier 0 -> Tier 1 -> Tier 2 classification per unique `(normalizedMerchant, txType)`.
 */
export async function classifyUniqueMerchants(
  options: ClassifyMerchantsPipelineOptions,
): Promise<ClassifyMerchantsPipelineSummary> {
  const rules = options.rules ?? CURATED_MERCHANT_RULES;
  const groups = groupUniqueMerchants(options.transactions);
  const enableTier2 = options.enableTier2 ?? true;
  const concurrency = Math.max(1, options.concurrency ?? 6);

  const results: MerchantPipelineResult[] = new Array(groups.length);
  const tier2Queue: Array<{ index: number; group: UniqueMerchantGroup }> = [];

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    const isPii =
      isLocalOnlyPiiTransfer(group.sampleDescription) ||
      isLocalOnlyPiiTransfer(group.normalizedMerchant);
    const redactedLabel = isPii
      ? redactPiiDescription(group.sampleDescription)
      : group.normalizedMerchant || "(empty)";

    // Tier 1 deterministic rules & known-opaque check (runs locally for both normal and local-only banking rules like ATM)
    const tier1 = evaluateTier1Rules(group.sampleDescription, group.txType, rules);
    if (tier1.matched) {
      results[i] = {
        normalizedMerchant: group.normalizedMerchant,
        redactedLabel,
        txType: group.txType,
        transactionCount: group.transactionCount,
        isRefund: group.isRefund,
        tier: "tier1_rule",
        status: "applied",
        category: tier1.category,
        subCategory: tier1.subCategory,
        confidence: 1,
        isOpaque: false,
        opaqueProbability: 0,
        ruleId: tier1.rule.id,
        choice: `${tier1.category}/${tier1.subCategory}`,
        probabilities: null,
        model: null,
        promptVersion: null,
        usage: { totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0 },
        latencyMs: 0,
      };
      continue;
    }

    if (tier1.opaque) {
      results[i] = {
        normalizedMerchant: group.normalizedMerchant,
        redactedLabel,
        txType: group.txType,
        transactionCount: group.transactionCount,
        isRefund: group.isRefund,
        tier: "tier1_opaque",
        status: "opaque",
        category: null,
        subCategory: null,
        confidence: 1,
        isOpaque: true,
        opaqueProbability: 1,
        ruleId: null,
        choice: "opaque_or_unknown",
        probabilities: null,
        model: null,
        promptVersion: null,
        usage: { totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0 },
        latencyMs: 0,
      };
      continue;
    }

    // Tier 0 PII gate: personal transfers / bank debits MUST NEVER leave the machine.
    if (isPii || !group.normalizedMerchant) {
      results[i] = {
        normalizedMerchant: group.normalizedMerchant,
        redactedLabel,
        txType: group.txType,
        transactionCount: group.transactionCount,
        isRefund: group.isRefund,
        tier: "tier0_pii_blocked",
        status: "abstained",
        category: null,
        subCategory: null,
        confidence: null,
        isOpaque: false,
        opaqueProbability: null,
        ruleId: null,
        choice: null,
        probabilities: null,
        model: null,
        promptVersion: null,
        usage: { totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0 },
        latencyMs: 0,
      };
      continue;
    }

    if (!enableTier2) {
      results[i] = {
        normalizedMerchant: group.normalizedMerchant,
        redactedLabel,
        txType: group.txType,
        transactionCount: group.transactionCount,
        isRefund: group.isRefund,
        tier: "tier2_gemini",
        status: "abstained",
        category: null,
        subCategory: null,
        confidence: null,
        isOpaque: false,
        opaqueProbability: null,
        ruleId: null,
        choice: null,
        probabilities: null,
        model: GEMINI_DECISIONS_MODEL,
        promptVersion: GEMINI_DECISIONS_PROMPT_VERSION,
        usage: { totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0 },
        latencyMs: 0,
      };
      continue;
    }

    tier2Queue.push({ index: i, group });
  }

  let apiCalls = 0;
  let piiSentToGeminiCount = 0;
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < tier2Queue.length) {
      const job = tier2Queue[cursor]!;
      cursor += 1;

      const { index, group } = job;
      if (isLocalOnlyPiiTransfer(group.sampleDescription)) {
        piiSentToGeminiCount += 1;
      }

      apiCalls += 1;
      const decision = await classifyMerchantWithGeminiDecisions({
        normalizedMerchant: group.normalizedMerchant,
        rawDescription: group.sampleDescription,
        txType: group.txType,
        isRefund: group.isRefund,
        apiKey: options.apiKey ?? "",
        paidTierConfirmed: options.paidTierConfirmed,
        fetchImpl: options.fetchImpl,
        endpoint: options.endpoint,
      });

      results[index] = {
        normalizedMerchant: group.normalizedMerchant,
        redactedLabel: group.normalizedMerchant,
        txType: group.txType,
        transactionCount: group.transactionCount,
        isRefund: group.isRefund,
        tier: "tier2_gemini",
        status: decision.status,
        category: decision.category,
        subCategory: decision.subCategory,
        confidence: decision.confidence,
        isOpaque: decision.isOpaque,
        opaqueProbability: decision.opaqueProbability,
        ruleId: null,
        choice: decision.choice,
        probabilities: decision.probabilities,
        model: decision.model,
        promptVersion: decision.promptVersion,
        usage: decision.usage,
        latencyMs: decision.latencyMs,
        errorCode: decision.errorCode,
        errorMessage: decision.errorMessage,
      };
    }
  }

  if (tier2Queue.length > 0) {
    const workers = Array.from({ length: Math.min(concurrency, tier2Queue.length) }, () =>
      worker(),
    );
    await Promise.all(workers);
  }

  const tierCounts: Record<ClassificationTier, number> = {
    tier0_pii_blocked: 0,
    tier1_rule: 0,
    tier1_opaque: 0,
    tier2_gemini: 0,
  };
  const statusCounts: Record<GeminiClassificationStatus, number> = {
    applied: 0,
    needs_review: 0,
    abstained: 0,
    opaque: 0,
    error: 0,
  };

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let piiBlockedCount = 0;
  const latenciesMs: number[] = [];

  for (const r of results) {
    tierCounts[r.tier] += 1;
    statusCounts[r.status] += 1;
    if (r.tier === "tier0_pii_blocked") piiBlockedCount += 1;
    if (r.tier === "tier2_gemini" && enableTier2) {
      totalInputTokens += r.usage.totalInputTokens;
      totalOutputTokens += r.usage.totalOutputTokens;
      latenciesMs.push(r.latencyMs);
    }
  }

  return {
    results,
    uniqueMerchantCount: groups.length,
    totalTransactionCount: options.transactions.length,
    tierCounts,
    statusCounts,
    apiCalls,
    piiBlockedCount,
    piiSentToGeminiCount,
    totalInputTokens,
    totalOutputTokens,
    latenciesMs,
  };
}
