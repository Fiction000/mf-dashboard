import { isLocalOnlyPiiTransfer, normalizeMerchant } from "./normalize.js";
import type { ClassifierTxType } from "./rules.js";

export const GEMINI_DECISIONS_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/decisions";
export const GEMINI_DECISIONS_MODEL = "gemini-decision-1";
export const GEMINI_DECISIONS_PROMPT_VERSION = "v1.0.0";
export const OPAQUE_OR_UNKNOWN_CHOICE = "opaque_or_unknown";

export const CONFIDENCE_APPLIED_THRESHOLD = 0.85;
export const CONFIDENCE_NEEDS_REVIEW_THRESHOLD = 0.55;

export type GeminiClassificationStatus =
  | "applied"
  | "needs_review"
  | "abstained"
  | "opaque"
  | "error";

export class PaidTierRequiredError extends Error {
  readonly code = "PAID_TIER_REQUIRED";

  constructor(
    message = "Gemini Decisions API requires paidTierConfirmed: true (or GEMINI_DECISIONS_PAID_TIER=true).",
  ) {
    super(message);
    this.name = "PaidTierRequiredError";
  }
}

export class PiiEgressBlockedError extends Error {
  readonly code = "PII_EGRESS_BLOCKED";

  constructor(
    message = "Refused to send local-only PII/transfer descriptor to external Gemini Decisions API.",
  ) {
    super(message);
    this.name = "PiiEgressBlockedError";
  }
}

export interface CategoryPairCandidate {
  key: string;
  category: string;
  subCategory: string;
  description: string;
}

export const EXPENSE_CATEGORY_CANDIDATES: readonly CategoryPairCandidate[] = [
  {
    key: "食費/食料品",
    category: "食費",
    subCategory: "食料品",
    description:
      "Supermarkets, groceries, bakeries, fruit/vegetable markets, convenience stores, food retail",
  },
  {
    key: "食費/外食",
    category: "食費",
    subCategory: "外食",
    description:
      "Restaurants, diners, ramen, izakaya, fast food, curry, Italian/French/Japanese dining",
  },
  {
    key: "食費/カフェ",
    category: "食費",
    subCategory: "カフェ",
    description: "Coffee shops, cafes, tea houses, espresso bars, vending drinks",
  },
  {
    key: "日用品/日用品",
    category: "日用品",
    subCategory: "日用品",
    description:
      "Household goods, 100-yen shops, home centers, wholesale clubs, general daily supplies",
  },
  {
    key: "日用品/ドラッグストア",
    category: "日用品",
    subCategory: "ドラッグストア",
    description: "Drugstores, pharmacies selling toiletries and daily necessities",
  },
  {
    key: "通信費/情報サービス",
    category: "通信費",
    subCategory: "情報サービス",
    description:
      "SaaS, AI tools, cloud hosting, email/productivity subscriptions, web/software services",
  },
  {
    key: "通信費/携帯電話",
    category: "通信費",
    subCategory: "携帯電話",
    description: "Mobile phone carriers and SIM plans",
  },
  {
    key: "通信費/インターネット",
    category: "通信費",
    subCategory: "インターネット",
    description: "Home/satellite ISP and broadband internet",
  },
  {
    key: "通信費/放送視聴料",
    category: "通信費",
    subCategory: "放送視聴料",
    description: "TV/broadcast license fees",
  },
  {
    key: "教養・教育/書籍",
    category: "教養・教育",
    subCategory: "書籍",
    description: "Bookstores, used books, ebooks, digital reading",
  },
  {
    key: "教養・教育/習い事",
    category: "教養・教育",
    subCategory: "習い事",
    description: "Online courses, workshops, training, skill classes",
  },
  {
    key: "教養・教育/学費",
    category: "教養・教育",
    subCategory: "学費",
    description: "University/school tuition, academic exam fees",
  },
  {
    key: "教養・教育/新聞",
    category: "教養・教育",
    subCategory: "新聞",
    description: "Newspapers and journalism subscriptions",
  },
  {
    key: "趣味・娯楽/映画・音楽・ゲーム",
    category: "趣味・娯楽",
    subCategory: "映画・音楽・ゲーム",
    description: "Cinemas, concerts, music/video streaming, video games, artist fan clubs",
  },
  {
    key: "趣味・娯楽/旅行",
    category: "趣味・娯楽",
    subCategory: "旅行",
    description: "Hotels, ryokan, cruises, sightseeing boats, tourist attractions, travel booking",
  },
  {
    key: "趣味・娯楽/レジャー",
    category: "趣味・娯楽",
    subCategory: "レジャー",
    description: "Museums, event tickets, amusement parks, activity booking platforms",
  },
  {
    key: "趣味・娯楽/趣味",
    category: "趣味・娯楽",
    subCategory: "趣味",
    description: "Hobby shops, specialty equipment, crafts, photo/printing for hobbies",
  },
  {
    key: "交通費/電車",
    category: "交通費",
    subCategory: "電車",
    description: "Railways, subways, shinkansen, transit IC cards",
  },
  {
    key: "交通費/タクシー",
    category: "交通費",
    subCategory: "タクシー",
    description: "Taxis and ride-hailing",
  },
  {
    key: "交通費/バス",
    category: "交通費",
    subCategory: "バス",
    description: "Buses and highway coaches",
  },
  {
    key: "交通費/飛行機",
    category: "交通費",
    subCategory: "飛行機",
    description: "Airlines and flight tickets",
  },
  {
    key: "自動車/駐車場",
    category: "自動車",
    subCategory: "駐車場",
    description: "Coin parking and car parks",
  },
  {
    key: "自動車/ガソリン",
    category: "自動車",
    subCategory: "ガソリン",
    description: "Gas stations and fuel",
  },
  {
    key: "衣服・美容/衣服",
    category: "衣服・美容",
    subCategory: "衣服",
    description: "Apparel, shoes, clothing stores, fashion retail",
  },
  {
    key: "衣服・美容/美容院・理髪",
    category: "衣服・美容",
    subCategory: "美容院・理髪",
    description: "Hair salons, barbers, cosmetics/beauty salons",
  },
  {
    key: "健康・医療/医療費",
    category: "健康・医療",
    subCategory: "医療費",
    description: "Hospitals, clinics, dentists, ENT/medical practices",
  },
  {
    key: "健康・医療/薬",
    category: "健康・医療",
    subCategory: "薬",
    description: "Dispensing pharmacies and prescription medicine",
  },
  {
    key: "健康・医療/ボディケア",
    category: "健康・医療",
    subCategory: "ボディケア",
    description: "Massage, osteopathy, fitness, wellness care",
  },
  {
    key: "特別な支出/家具・家電",
    category: "特別な支出",
    subCategory: "家具・家電",
    description: "Furniture stores, home appliances, electronics retail",
  },
  {
    key: "水道・光熱費/電気代",
    category: "水道・光熱費",
    subCategory: "電気代",
    description: "Electric power utilities",
  },
  {
    key: "水道・光熱費/ガス代",
    category: "水道・光熱費",
    subCategory: "ガス代",
    description: "Gas utilities",
  },
  {
    key: "保険/生命保険",
    category: "保険",
    subCategory: "生命保険",
    description: "Life and medical insurance companies",
  },
  {
    key: "税・社会保障/その他税・社会保障",
    category: "税・社会保障",
    subCategory: "その他税・社会保障",
    description: "Taxes, municipal fees, social security",
  },
  {
    key: "その他/雑費",
    category: "その他",
    subCategory: "雑費",
    description: "Charitable donations, NPOs, printing/shipping services, miscellaneous fees",
  },
];

export const INCOME_CATEGORY_CANDIDATES: readonly CategoryPairCandidate[] = [
  {
    key: "収入/給与",
    category: "収入",
    subCategory: "給与",
    description: "Salary, payroll, bonus from an employer",
  },
  {
    key: "収入/事業所得",
    category: "収入",
    subCategory: "事業所得",
    description: "Business, freelance, consulting, or platform payout",
  },
  { key: "収入/利息", category: "収入", subCategory: "利息", description: "Bank deposit interest" },
  {
    key: "収入/配当金",
    category: "収入",
    subCategory: "配当金",
    description: "Stock dividends or investment distributions",
  },
  {
    key: "収入/その他入金",
    category: "収入",
    subCategory: "その他入金",
    description: "Merchant refunds, cancellations, reimbursements, cashback, or misc credits",
  },
];

export interface GeminiDecisionUsage {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
}

export interface GeminiMerchantClassificationResult {
  normalizedMerchant: string;
  txType: ClassifierTxType;
  category: string | null;
  subCategory: string | null;
  status: GeminiClassificationStatus;
  confidence: number | null;
  probabilities: Record<string, number> | null;
  isOpaque: boolean;
  opaqueProbability: number | null;
  choice: string | null;
  model: string;
  promptVersion: string;
  usage: GeminiDecisionUsage;
  latencyMs: number;
  errorCode?: string;
  errorMessage?: string;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ClassifyMerchantWithGeminiOptions {
  normalizedMerchant: string;
  txType: ClassifierTxType;
  /** Optional raw description checked by the PII boundary guard before any outbound call. */
  rawDescription?: string;
  isRefund?: boolean;
  apiKey: string;
  /** Must be explicitly true (or env GEMINI_DECISIONS_PAID_TIER === "true"). */
  paidTierConfirmed?: boolean;
  endpoint?: string;
  model?: string;
  promptVersion?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export function getCandidatesForTxType(txType: ClassifierTxType): readonly CategoryPairCandidate[] {
  return txType === "income" ? INCOME_CATEGORY_CANDIDATES : EXPENSE_CATEGORY_CANDIDATES;
}

export function buildDecisionCriteria(txType: ClassifierTxType): Record<string, string> {
  const candidates = getCandidatesForTxType(txType);
  const criteria: Record<string, string> = {};
  for (const candidate of candidates) {
    criteria[candidate.key] = candidate.description;
  }
  criteria[OPAQUE_OR_UNKNOWN_CHOICE] =
    "General marketplace/mall/station building/app store/payment wallet with mixed categories, or an unidentifiable/ambiguous merchant name.";
  return criteria;
}

function parseOpaqueAnswer(raw: unknown): {
  valid: boolean;
  isOpaque: boolean;
  probability: number | null;
} {
  if (!raw || typeof raw !== "object") {
    return { valid: false, isOpaque: false, probability: null };
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.answer === "boolean") {
    const probs = obj.probabilities as Record<string, unknown> | undefined;
    const trueProb =
      typeof obj.noul === "number" && Number.isFinite(obj.noul)
        ? obj.noul
        : probs && typeof probs.true === "number" && Number.isFinite(probs.true)
          ? probs.true
          : obj.answer
            ? 1
            : 0;
    return { valid: true, isOpaque: obj.answer || trueProb >= 0.5, probability: trueProb };
  }

  if (typeof obj.noul === "number" && Number.isFinite(obj.noul)) {
    return { valid: true, isOpaque: obj.noul >= 0.5, probability: obj.noul };
  }

  if (obj.probabilities && typeof obj.probabilities === "object") {
    const trueProb = (obj.probabilities as Record<string, unknown>).true;
    if (typeof trueProb === "number" && Number.isFinite(trueProb)) {
      return { valid: true, isOpaque: trueProb >= 0.5, probability: trueProb };
    }
  }

  return { valid: false, isOpaque: false, probability: null };
}

function parseUsage(raw: unknown): GeminiDecisionUsage {
  if (!raw || typeof raw !== "object") {
    return { totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0 };
  }
  const obj = raw as Record<string, unknown>;
  const totalInputTokens =
    typeof obj.total_input_tokens === "number"
      ? obj.total_input_tokens
      : typeof obj.prompt_token_count === "number"
        ? obj.prompt_token_count
        : 0;
  const totalOutputTokens =
    typeof obj.total_output_tokens === "number"
      ? obj.total_output_tokens
      : typeof obj.candidates_token_count === "number"
        ? obj.candidates_token_count
        : 0;
  const totalTokens =
    typeof obj.total_tokens === "number"
      ? obj.total_tokens
      : typeof obj.total_token_count === "number"
        ? obj.total_token_count
        : totalInputTokens + totalOutputTokens;

  return { totalInputTokens, totalOutputTokens, totalTokens };
}

function makeErrorResult(
  base: {
    normalizedMerchant: string;
    txType: ClassifierTxType;
    model: string;
    promptVersion: string;
    latencyMs: number;
    usage?: GeminiDecisionUsage;
  },
  errorCode: string,
  errorMessage: string,
): GeminiMerchantClassificationResult {
  return {
    normalizedMerchant: base.normalizedMerchant,
    txType: base.txType,
    category: null,
    subCategory: null,
    status: "error",
    confidence: null,
    probabilities: null,
    isOpaque: false,
    opaqueProbability: null,
    choice: null,
    model: base.model,
    promptVersion: base.promptVersion,
    usage: base.usage ?? { totalInputTokens: 0, totalOutputTokens: 0, totalTokens: 0 },
    latencyMs: base.latencyMs,
    errorCode,
    errorMessage,
  };
}

/**
 * Classify a single unique `(normalizedMerchant, txType)` via Google Gemini Decisions API
 * (`POST /v1beta/decisions`, model `gemini-decision-1`, $0 output tokens).
 *
 * Enforces two hard guards BEFORE `fetch` is ever called:
 * 1) Paid Tier Guard (`paidTierConfirmed === true` or `GEMINI_DECISIONS_PAID_TIER=true`)
 * 2) PII Guard (`isLocalOnlyPiiTransfer` check on rawDescription & normalizedMerchant)
 */
export async function classifyMerchantWithGeminiDecisions(
  options: ClassifyMerchantWithGeminiOptions,
): Promise<GeminiMerchantClassificationResult> {
  const paidTierConfirmed =
    options.paidTierConfirmed ?? process.env.GEMINI_DECISIONS_PAID_TIER === "true";
  if (!paidTierConfirmed) {
    throw new PaidTierRequiredError();
  }

  // Adapter-boundary PII guard: reject BEFORE any outbound HTTP call can occur.
  if (
    (options.rawDescription && isLocalOnlyPiiTransfer(options.rawDescription)) ||
    isLocalOnlyPiiTransfer(options.normalizedMerchant)
  ) {
    throw new PiiEgressBlockedError();
  }

  const normalizedMerchant = normalizeMerchant(options.normalizedMerchant).normalized;
  const model = options.model ?? GEMINI_DECISIONS_MODEL;
  const promptVersion = options.promptVersion ?? GEMINI_DECISIONS_PROMPT_VERSION;
  const endpoint = options.endpoint ?? GEMINI_DECISIONS_ENDPOINT;
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!normalizedMerchant) {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs: 0 },
      "EMPTY_MERCHANT",
      "Normalized merchant name is empty.",
    );
  }

  if (!options.apiKey) {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs: 0 },
      "MISSING_API_KEY",
      "Gemini API key is missing.",
    );
  }

  const candidates = getCandidatesForTxType(options.txType);
  const candidateByKey = new Map(candidates.map((c) => [c.key, c]));
  const criteria = buildDecisionCriteria(options.txType);

  const inputLines = [
    `Merchant name: ${normalizedMerchant}`,
    `Transaction type: ${options.txType}`,
    ...(options.isRefund ? ["Note: This is a refund/cancellation entry."] : []),
  ];

  const payload = {
    model,
    input: inputLines.join("\n"),
    questions: {
      category_pair: {
        type: "choice",
        instructions:
          "Select the single most accurate Japanese household budget category pair (大項目/中項目) for this merchant. Choose opaque_or_unknown if the merchant is a general marketplace, shopping mall, station complex, app store, payment wallet, or cannot be identified confidently.",
        criteria,
      },
      is_opaque_retailer: {
        type: "noul",
        instructions:
          "Is the merchant name alone insufficient to determine a single spending category (for example: general e-commerce marketplace, department store, shopping mall, station building, app store, or payment wallet)?",
      },
    },
  };

  const startedAt = Date.now();
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": options.apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    return makeErrorResult(
      {
        normalizedMerchant,
        txType: options.txType,
        model,
        promptVersion,
        latencyMs: Date.now() - startedAt,
      },
      "TRANSPORT_ERROR",
      error instanceof Error ? error.message : "Network request failed.",
    );
  } finally {
    clearTimeout(timer);
  }

  const latencyMs = Date.now() - startedAt;

  if (!response.ok) {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs },
      `HTTP_${response.status}`,
      `Gemini Decisions API returned HTTP ${response.status}.`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs },
      "INVALID_JSON",
      "Failed to parse JSON response from Gemini Decisions API.",
    );
  }

  if (!body || typeof body !== "object") {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs },
      "MALFORMED_RESPONSE",
      "Response body is not a JSON object.",
    );
  }

  const bodyObj = body as Record<string, unknown>;
  const usage = parseUsage(bodyObj.usage ?? bodyObj.usageMetadata);
  const answers = bodyObj.answers as Record<string, unknown> | undefined;
  if (!answers || typeof answers !== "object") {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs, usage },
      "MISSING_ANSWERS",
      "Response missing answers map.",
    );
  }

  const categoryPairRaw = answers.category_pair as Record<string, unknown> | undefined;
  if (!categoryPairRaw || typeof categoryPairRaw !== "object") {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs, usage },
      "MISSING_CATEGORY_PAIR",
      "Response missing category_pair answer.",
    );
  }

  const choice = typeof categoryPairRaw.choice === "string" ? categoryPairRaw.choice : null;
  const confidence =
    typeof categoryPairRaw.confidence === "number" &&
    Number.isFinite(categoryPairRaw.confidence) &&
    categoryPairRaw.confidence >= 0 &&
    categoryPairRaw.confidence <= 1
      ? categoryPairRaw.confidence
      : null;

  if (!choice || confidence === null) {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs, usage },
      "MALFORMED_CATEGORY_PAIR",
      "category_pair answer missing valid choice or confidence.",
    );
  }

  let probabilities: Record<string, number> | null = null;
  if (categoryPairRaw.probabilities && typeof categoryPairRaw.probabilities === "object") {
    probabilities = {};
    for (const [key, value] of Object.entries(
      categoryPairRaw.probabilities as Record<string, unknown>,
    )) {
      if (typeof value === "number" && Number.isFinite(value)) {
        probabilities[key] = value;
      }
    }
  }

  const opaqueParsed = parseOpaqueAnswer(answers.is_opaque_retailer);

  // Gate 1: Opaque retailer or opaque_or_unknown choice
  if (opaqueParsed.isOpaque || choice === OPAQUE_OR_UNKNOWN_CHOICE) {
    return {
      normalizedMerchant,
      txType: options.txType,
      category: null,
      subCategory: null,
      status: "opaque",
      confidence,
      probabilities,
      isOpaque: true,
      opaqueProbability: opaqueParsed.probability,
      choice,
      model,
      promptVersion,
      usage,
      latencyMs,
    };
  }

  // Validate choice maps to a known candidate pair
  const candidate = candidateByKey.get(choice);
  if (!candidate) {
    return makeErrorResult(
      { normalizedMerchant, txType: options.txType, model, promptVersion, latencyMs, usage },
      "UNKNOWN_CHOICE",
      `Choice "${choice}" is not in allowed candidate criteria.`,
    );
  }

  // Gate 2: High confidence -> applied
  if (confidence >= CONFIDENCE_APPLIED_THRESHOLD) {
    return {
      normalizedMerchant,
      txType: options.txType,
      category: candidate.category,
      subCategory: candidate.subCategory,
      status: "applied",
      confidence,
      probabilities,
      isOpaque: false,
      opaqueProbability: opaqueParsed.probability,
      choice,
      model,
      promptVersion,
      usage,
      latencyMs,
    };
  }

  // Gate 3: Medium confidence -> needs_review
  if (confidence >= CONFIDENCE_NEEDS_REVIEW_THRESHOLD) {
    return {
      normalizedMerchant,
      txType: options.txType,
      category: candidate.category,
      subCategory: candidate.subCategory,
      status: "needs_review",
      confidence,
      probabilities,
      isOpaque: false,
      opaqueProbability: opaqueParsed.probability,
      choice,
      model,
      promptVersion,
      usage,
      latencyMs,
    };
  }

  // Gate 4: Low confidence -> abstained
  return {
    normalizedMerchant,
    txType: options.txType,
    category: null,
    subCategory: null,
    status: "abstained",
    confidence,
    probabilities,
    isOpaque: false,
    opaqueProbability: opaqueParsed.probability,
    choice,
    model,
    promptVersion,
    usage,
    latencyMs,
  };
}
