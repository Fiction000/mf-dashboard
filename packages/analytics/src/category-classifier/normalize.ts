import {
  extractPaypalMerchant,
  normalizeMerchant,
  normalizeMerchantKey,
  type NormalizedMerchant,
} from "@mf-dashboard/db/shared/merchant-normalization";

export { extractPaypalMerchant, normalizeMerchant, normalizeMerchantKey, type NormalizedMerchant };

const PII_TRANSFER_PATTERNS: readonly RegExp[] = [
  /振込/,
  /フリコミ/,
  /ふりこみ/,
  /^ct[\s-]/,
  /ことら|コトラ/,
  /送金/,
  /^フリカエ(?:\s|$)/,
  /^口座振替/,
  /^atm/,
  /^カ-ド引(?:き)?落(?:とし)?/,
  /^クレジット引(?:き)?落(?:とし)?/,
  /^自振(?:\s|$)/,
  /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/,
  /\d{10,}/,
];

const KNOWN_OPAQUE_EXACT: ReadonlySet<string> = new Set([
  "amazon.co.jp",
  "amazon market place",
  "amazon marketplace",
  "amazon jp",
  "amazon",
  "amazon pay",
  "apple com bill",
  "apple.com/bill",
  "pt - applegoogle",
  "購入 pt - applegoogle",
  "applegoogle",
  "paypay",
  "paypay wallet",
  "paypal wallet",
  "rakuten pay",
  "楽天ペイ",
  "楽天市場",
  "rakuten",
  "yahoo shopping",
  "yahoo!ショッピング",
  "メルカリ",
  "mercari",
  "google play",
  "line pay",
  "d払い",
  "au pay",
  "apple pay",
]);

const KNOWN_OPAQUE_PATTERNS: readonly RegExp[] = [
  /^amazon(?:\.co\.jp|\s+market\s*place|\s+pay)$/,
  /apple\s*com\s*bill/,
  /applegoogle/,
  /^paypay(?:\s+wallet)?$/,
  /^paypal\s+wallet$/,
  /^楽天(?:ペイ|市場)$/,
  /^(?:メルカリ|mercari)$/,
  /^yahoo!?\s*(?:ショッピング|shopping)/,
];

/**
 * Detect personal-name bank transfers, Kotora transfers, ATM/card withdrawal strings,
 * or account-number-like strings that MUST stay local and NEVER leave the machine.
 */
export function isLocalOnlyPiiTransfer(description: string | null | undefined): boolean {
  const { normalized } = normalizeMerchant(description);
  if (!normalized) return false;

  return PII_TRANSFER_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Detect opaque multi-category gateways (general marketplaces, app stores, wallets)
 * whose merchant name alone cannot determine a single spending category.
 */
export function isKnownOpaqueMerchant(normalizedMerchant: string | null | undefined): boolean {
  if (!normalizedMerchant) return false;
  const key = normalizeMerchantKey(normalizedMerchant);
  if (!key) return false;

  if (KNOWN_OPAQUE_EXACT.has(key)) return true;
  return KNOWN_OPAQUE_PATTERNS.some((pattern) => pattern.test(key));
}

/**
 * Redact personal-name transfer descriptions for anonymized reporting.
 */
export function redactPiiDescription(description: string | null | undefined): string {
  const { normalized } = normalizeMerchant(description);
  if (!normalized) return "";

  if (/振込返却分/.test(normalized)) return "[REDACTED: 振込返却分]";
  if (/振込|フリコミ|ふりこみ/.test(normalized)) return "[REDACTED: 振込]";
  if (/^ct[\s-]/.test(normalized)) return "[REDACTED: CT]";
  if (/ことら|コトラ/.test(normalized)) return "[REDACTED: ことら送金]";
  if (/送金/.test(normalized)) return "[REDACTED: 送金]";
  if (/^フリカエ(?:\s|$)/.test(normalized)) {
    if (/メルペイ/.test(normalized)) return "フリカエ メルペイ";
    return "[REDACTED: フリカエ]";
  }
  if (/^口座振替/.test(normalized)) {
    // Preserve non-PII generic service labels if clearly a known card/wallet, else redact
    if (/paypayカ-ド/.test(normalized)) return "口座振替 PayPayカード";
    if (/paypay/.test(normalized)) return "口座振替 PayPay";
    if (/セゾン/.test(normalized)) return "口座振替 セゾン";
    return "[REDACTED: 口座振替]";
  }
  if (/\d{10,}|\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/.test(normalized)) {
    return "[REDACTED: ACCOUNT_NUMBER]";
  }

  return normalized;
}
