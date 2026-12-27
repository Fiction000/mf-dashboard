import { extractPaypalMerchant, isKnownOpaqueMerchant, normalizeMerchant } from "./normalize.js";

export type ClassifierTxType = "expense" | "income";

export interface DeterministicMerchantRule {
  id: string;
  matchType: "exact_normalized" | "regex" | "paypal_merchant";
  pattern: string;
  txType: ClassifierTxType | "any";
  category: string;
  subCategory: string;
  priority: number;
  source: "curated" | "user";
  reason: string;
}

export interface RuleMatchResult {
  matched: true;
  rule: DeterministicMerchantRule;
  category: string;
  subCategory: string;
}

export interface OpaqueRuleResult {
  matched: false;
  opaque: true;
  reason: string;
}

export interface NoRuleMatchResult {
  matched: false;
  opaque: false;
}

export type Tier1EvaluationResult = RuleMatchResult | OpaqueRuleResult | NoRuleMatchResult;

/**
 * Curated deterministic rule dictionary for high-frequency, unambiguous merchants.
 * Note: patterns are matched against normalized merchant keys (NFKC, lowercased, dashes unified to `-`).
 * Opaque retailers (Amazon, Apple, PayPay, PayPal Wallet) are intentionally NOT mapped to a category;
 * they are routed to `opaque` / `needs_review` instead of guessed.
 */
export const CURATED_MERCHANT_RULES: readonly DeterministicMerchantRule[] = [
  // ============================================================================
  // Convenience stores (食費 / 食料品)
  // ============================================================================
  {
    id: "cvs-seven-eleven",
    matchType: "regex",
    pattern: "^セブン-イレブン",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "convenience store (7-Eleven)",
  },
  {
    id: "cvs-lawson",
    matchType: "regex",
    pattern: "^ロ-ソン(?!銀行)",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "convenience store (Lawson)",
  },
  {
    id: "cvs-familymart",
    matchType: "regex",
    pattern: "^ファミリ-マ-ト",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "convenience store (FamilyMart)",
  },
  {
    id: "cvs-ministop",
    matchType: "regex",
    pattern: "^ミニストップ",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "convenience store (Ministop)",
  },
  {
    id: "cvs-newdays",
    matchType: "regex",
    pattern: "^(?:newdays|ニュ-デイズ)",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "convenience store (NewDays)",
  },

  // ============================================================================
  // Supermarkets (食費 / 食料品)
  // ============================================================================
  {
    id: "super-miyagi-coop",
    matchType: "regex",
    pattern: "^みやぎ生協",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "supermarket (Miyagi Co-op)",
  },
  {
    id: "super-aeon",
    matchType: "regex",
    pattern: "^イオン(?:東北|仙台|スタイル|ス-パ-)|^マックスバリュ",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "supermarket (AEON)",
  },
  {
    id: "super-york-benimaru",
    matchType: "regex",
    pattern: "^ヨ-クベニマル",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "supermarket (York-Benimaru)",
  },
  {
    id: "super-seiyu",
    matchType: "regex",
    pattern: "^西友",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "supermarket (Seiyu)",
  },
  {
    id: "super-seijo-ishii",
    matchType: "regex",
    pattern: "^成城石井",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "supermarket (Seijo Ishii)",
  },
  {
    id: "super-meidiya",
    matchType: "regex",
    pattern: "^明治屋",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "supermarket (Meidi-Ya)",
  },
  {
    id: "super-kaldi",
    matchType: "regex",
    pattern: "^カルディ",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "specialty grocery (Kaldi)",
  },
  {
    id: "super-gyomu",
    matchType: "regex",
    pattern: "^業務ス-パ-",
    txType: "expense",
    category: "食費",
    subCategory: "食料品",
    priority: 100,
    source: "curated",
    reason: "supermarket (Gyomu Super)",
  },

  // ============================================================================
  // Cafes & Chain Dining (食費 / カフェ, 食費 / 外食)
  // ============================================================================
  {
    id: "cafe-starbucks",
    matchType: "regex",
    pattern: "^(?:スタ-バックス|starbucks)",
    txType: "expense",
    category: "食費",
    subCategory: "カフェ",
    priority: 100,
    source: "curated",
    reason: "cafe (Starbucks)",
  },
  {
    id: "cafe-saintmarc",
    matchType: "regex",
    pattern: "^サンマルクカフェ",
    txType: "expense",
    category: "食費",
    subCategory: "カフェ",
    priority: 100,
    source: "curated",
    reason: "cafe (Saint Marc Cafe)",
  },
  {
    id: "cafe-kohikan",
    matchType: "regex",
    pattern: "^珈琲館",
    txType: "expense",
    category: "食費",
    subCategory: "カフェ",
    priority: 100,
    source: "curated",
    reason: "cafe (Kohikan)",
  },
  {
    id: "cafe-doutor",
    matchType: "regex",
    pattern: "^(?:ドト-ル|タリ-ズ|コメダ珈琲|ベロ-チェ)",
    txType: "expense",
    category: "食費",
    subCategory: "カフェ",
    priority: 100,
    source: "curated",
    reason: "cafe chain",
  },
  {
    id: "dining-mcdonalds",
    matchType: "regex",
    pattern: "^マクドナルド",
    txType: "expense",
    category: "食費",
    subCategory: "外食",
    priority: 100,
    source: "curated",
    reason: "fast food (McDonald's)",
  },
  {
    id: "dining-matsuya",
    matchType: "regex",
    pattern: "^松屋(?:\\s|$)",
    txType: "expense",
    category: "食費",
    subCategory: "外食",
    priority: 100,
    source: "curated",
    reason: "fast food (Matsuya)",
  },
  {
    id: "dining-chains",
    matchType: "regex",
    pattern:
      "^(?:吉野家|すき家|モスバ-ガ-|サイゼリヤ|ガスト|幸楽苑|丸亀製麺|スシロ-|くら寿司|はま寿司|大戸屋|やよい軒|ゼツテリア|ゼッテリア|ロッテリア)",
    txType: "expense",
    category: "食費",
    subCategory: "外食",
    priority: 100,
    source: "curated",
    reason: "chain restaurant",
  },

  // ============================================================================
  // Drugstores (日用品 / ドラッグストア)
  // ============================================================================
  {
    id: "drugstore-chains",
    matchType: "regex",
    pattern:
      "^(?:トモズ|マツモトキヨシ|ウエルシア|ツルハドラッグ|サンドラッグ|スギ薬局|ココカラファイン|カワチ薬品)",
    txType: "expense",
    category: "日用品",
    subCategory: "ドラッグストア",
    priority: 100,
    source: "curated",
    reason: "drugstore chain",
  },

  // ============================================================================
  // Transit IC, Railways & Parking (交通費, 自動車)
  // ============================================================================
  {
    id: "transit-jr-ic",
    matchType: "regex",
    pattern:
      "(?:^jr東日本(?!.*自販機)|^えきねっと|モバイルsuica|^suica|^pasmo|^icoca|^東京メトロ|^都営地下鉄|^仙台市交通局)",
    txType: "expense",
    category: "交通費",
    subCategory: "電車",
    priority: 100,
    source: "curated",
    reason: "rail / transit IC",
  },
  {
    id: "vending-acure",
    matchType: "regex",
    pattern: "自販機",
    txType: "expense",
    category: "食費",
    subCategory: "カフェ",
    priority: 105,
    source: "curated",
    reason: "vending machine drink",
  },
  {
    id: "auto-parking",
    matchType: "regex",
    pattern: "^(?:タイムズパ-キング|三井のリパ-ク)",
    txType: "expense",
    category: "自動車",
    subCategory: "駐車場",
    priority: 100,
    source: "curated",
    reason: "parking",
  },
  {
    id: "auto-gas",
    matchType: "regex",
    pattern: "^(?:eneos|エネオス|出光|apollostation|コスモ石油)",
    txType: "expense",
    category: "自動車",
    subCategory: "ガソリン",
    priority: 100,
    source: "curated",
    reason: "gas station",
  },

  // ============================================================================
  // Telecom, Utilities, Insurance & Taxes
  // ============================================================================
  {
    id: "telecom-mobile",
    matchType: "regex",
    pattern:
      "^(?:povo|nttドコモ|ドコモご利用|auご利用|ソフトバンク|楽天モバイル|ahamo|linemo|uqモバイル|ワイモバイル|iijmio)",
    txType: "expense",
    category: "通信費",
    subCategory: "携帯電話",
    priority: 100,
    source: "curated",
    reason: "mobile carrier",
  },
  {
    id: "utility-electric",
    matchType: "regex",
    pattern: "^(?:東北電力|東京電力|関西電力|中部電力)",
    txType: "expense",
    category: "水道・光熱費",
    subCategory: "電気代",
    priority: 100,
    source: "curated",
    reason: "electric utility",
  },
  {
    id: "insurance-life",
    matchType: "regex",
    pattern: "^(?:日本生命|明治安田生命|住友生命|第一生命|アフラック|ソニ-生命)",
    txType: "expense",
    category: "保険",
    subCategory: "生命保険",
    priority: 100,
    source: "curated",
    reason: "life insurance",
  },
  {
    id: "tax-national",
    matchType: "exact_normalized",
    pattern: "国税",
    txType: "expense",
    category: "税・社会保障",
    subCategory: "その他税・社会保障",
    priority: 100,
    source: "curated",
    reason: "national tax",
  },
  {
    id: "tax-local",
    matchType: "exact_normalized",
    pattern: "地方税",
    txType: "expense",
    category: "税・社会保障",
    subCategory: "所得税・住民税",
    priority: 100,
    source: "curated",
    reason: "local tax",
  },
  {
    id: "broadcast-nhk",
    matchType: "regex",
    pattern: "^nhk",
    txType: "expense",
    category: "通信費",
    subCategory: "放送視聴料",
    priority: 100,
    source: "curated",
    reason: "broadcast fee (NHK)",
  },

  // ============================================================================
  // AI / SaaS / Developer Tools (通信費 / 情報サービス)
  // ============================================================================
  {
    id: "saas-ai-tools",
    matchType: "regex",
    pattern:
      "^(?:anthropic|claude|openai|chatgpt|cursor\\b|deepl\\b|grok\\b|xai\\b|midjourney|suno\\b|nous\\s+researc|x\\s+corp\\.?|x\\s+developer\\s+platform|google\\s+cloud|cloudflare|github|vercel|supabase|linear|notion|todoist|readwise|1password|obsidian|figma|tailscale|hetzner|aws|amazon\\s+web\\s+services|typesafe\\s+ai)",
    txType: "expense",
    category: "通信費",
    subCategory: "情報サービス",
    priority: 110,
    source: "curated",
    reason: "AI / SaaS / developer subscription",
  },

  // ============================================================================
  // Entertainment / Cinema
  // ============================================================================
  {
    id: "entertainment-toho",
    matchType: "regex",
    pattern: "^tohoシネマズ",
    txType: "expense",
    category: "趣味・娯楽",
    subCategory: "映画・音楽・ゲーム",
    priority: 100,
    source: "curated",
    reason: "cinema (TOHO Cinemas)",
  },
  {
    id: "entertainment-streaming",
    matchType: "regex",
    pattern: "^(?:netflix|spotify|disney\\+|u-next|hulu)",
    txType: "expense",
    category: "趣味・娯楽",
    subCategory: "映画・音楽・ゲーム",
    priority: 100,
    source: "curated",
    reason: "streaming subscription",
  },

  // ============================================================================
  // PayPal Inner Merchants (matchType: "paypal_merchant")
  // ============================================================================
  {
    id: "paypal-proton",
    matchType: "paypal_merchant",
    pattern: "proton",
    txType: "expense",
    category: "通信費",
    subCategory: "情報サービス",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Proton)",
  },
  {
    id: "paypal-tutanota",
    matchType: "paypal_merchant",
    pattern: "tutanota",
    txType: "expense",
    category: "通信費",
    subCategory: "情報サービス",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Tuta/Tutanota)",
  },
  {
    id: "paypal-udemy",
    matchType: "paypal_merchant",
    pattern: "udemy",
    txType: "expense",
    category: "教養・教育",
    subCategory: "習い事",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Udemy)",
  },
  {
    id: "paypal-coursera",
    matchType: "paypal_merchant",
    pattern: "helpcourser",
    txType: "expense",
    category: "教養・教育",
    subCategory: "習い事",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Coursera)",
  },
  {
    id: "paypal-coursera-full",
    matchType: "paypal_merchant",
    pattern: "coursera",
    txType: "expense",
    category: "教養・教育",
    subCategory: "習い事",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Coursera)",
  },
  {
    id: "paypal-adobe",
    matchType: "paypal_merchant",
    pattern: "adobesystem",
    txType: "expense",
    category: "通信費",
    subCategory: "情報サービス",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Adobe)",
  },
  {
    id: "paypal-youtube",
    matchType: "paypal_merchant",
    pattern: "google youtu",
    txType: "expense",
    category: "趣味・娯楽",
    subCategory: "映画・音楽・ゲーム",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (YouTube)",
  },
  {
    id: "paypal-wikipedia",
    matchType: "paypal_merchant",
    pattern: "wikipedia wi",
    txType: "expense",
    category: "教養・教育",
    subCategory: "その他教養・教育",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Wikipedia)",
  },
  {
    id: "paypal-starlink",
    matchType: "paypal_merchant",
    pattern: "starlink sta",
    txType: "expense",
    category: "通信費",
    subCategory: "インターネット",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Starlink)",
  },
  {
    id: "paypal-dmm",
    matchType: "paypal_merchant",
    pattern: "dmmcom llc",
    txType: "expense",
    category: "趣味・娯楽",
    subCategory: "映画・音楽・ゲーム",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (DMM)",
  },
  {
    id: "paypal-kobo",
    matchType: "paypal_merchant",
    pattern: "kobo",
    txType: "expense",
    category: "教養・教育",
    subCategory: "書籍",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Rakuten Kobo)",
  },
  {
    id: "paypal-nytimes",
    matchType: "paypal_merchant",
    pattern: "ny times nyt",
    txType: "expense",
    category: "教養・教育",
    subCategory: "新聞",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (New York Times)",
  },
  {
    id: "paypal-dataforseo",
    matchType: "paypal_merchant",
    pattern: "dataforseo",
    txType: "expense",
    category: "通信費",
    subCategory: "情報サービス",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (DataForSEO)",
  },
  {
    id: "paypal-envato",
    matchType: "paypal_merchant",
    pattern: "envato mkpl",
    txType: "expense",
    category: "通信費",
    subCategory: "情報サービス",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Envato)",
  },
  {
    id: "paypal-google",
    matchType: "paypal_merchant",
    pattern: "google googl",
    txType: "expense",
    category: "通信費",
    subCategory: "情報サービス",
    priority: 120,
    source: "curated",
    reason: "PayPal inner merchant (Google services)",
  },

  // ============================================================================
  // Local-only Banking / ATM / Card Debits / Interest
  // ============================================================================
  {
    id: "local-atm-expense",
    matchType: "regex",
    pattern: "^atm\\s+",
    txType: "expense",
    category: "現金・カード",
    subCategory: "ATM引き出し",
    priority: 130,
    source: "curated",
    reason: "local ATM withdrawal",
  },
  {
    id: "local-atm-income",
    matchType: "regex",
    pattern: "^atm\\s+",
    txType: "income",
    category: "収入",
    subCategory: "その他入金",
    priority: 130,
    source: "curated",
    reason: "local ATM deposit",
  },
  {
    id: "local-card-withdrawal",
    matchType: "regex",
    pattern:
      "^(?:ライフカ-ド\\s*\\(カ|口座振替\\s+セゾン|口座振替\\s+paypayカ-ド|口座振替\\s+.*(?:カ-ド|クレジット|メルペイ|オリコ|ジャックス|エポス|楽天kc))",
    txType: "expense",
    category: "振替",
    subCategory: "カード返済・口座移動",
    priority: 130,
    source: "curated",
    reason: "local credit card withdrawal (transfer, excluded from real spending)",
  },
  {
    id: "local-emoney-charge",
    matchType: "regex",
    pattern: "^(?:フリカエ\\s+メルペイ|口座振替\\s+paypay(?:\\s|$))",
    txType: "expense",
    category: "振替",
    subCategory: "カード返済・口座移動",
    priority: 130,
    source: "curated",
    reason: "local wallet/card transfer (excluded from real spending)",
  },
  {
    id: "local-interest-income",
    matchType: "regex",
    pattern: "(?:^利息$|預金利息)",
    txType: "income",
    category: "収入",
    subCategory: "その他入金",
    priority: 130,
    source: "curated",
    reason: "bank interest income",
  },
];

function ruleMatches(
  rule: DeterministicMerchantRule,
  normalized: string,
  paypalMerchant: string | null,
  txType: ClassifierTxType,
): boolean {
  if (rule.txType !== "any" && rule.txType !== txType) return false;

  if (rule.matchType === "exact_normalized") {
    return normalized === rule.pattern;
  }

  if (rule.matchType === "paypal_merchant") {
    if (!paypalMerchant) return false;
    return paypalMerchant === rule.pattern || paypalMerchant.startsWith(`${rule.pattern} `);
  }

  if (rule.matchType === "regex") {
    try {
      return new RegExp(rule.pattern, "i").test(normalized);
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Evaluate Tier 1 deterministic rules (plus known-opaque routing) for a transaction description.
 */
export function evaluateTier1Rules(
  description: string,
  txType: ClassifierTxType,
  rules: readonly DeterministicMerchantRule[] = CURATED_MERCHANT_RULES,
): Tier1EvaluationResult {
  const { normalized } = normalizeMerchant(description);
  if (!normalized) {
    return { matched: false, opaque: false };
  }

  // Known opaque gateways/marketplaces must NOT be silently guessed.
  if (isKnownOpaqueMerchant(normalized)) {
    return {
      matched: false,
      opaque: true,
      reason: `known_opaque_merchant:${normalized}`,
    };
  }

  const paypalMerchant = extractPaypalMerchant(description);
  const sortedRules = [...rules].sort((a, b) => b.priority - a.priority);

  for (const rule of sortedRules) {
    if (ruleMatches(rule, normalized, paypalMerchant, txType)) {
      return {
        matched: true,
        rule,
        category: rule.category,
        subCategory: rule.subCategory,
      };
    }
  }

  return { matched: false, opaque: false };
}
