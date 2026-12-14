export interface NormalizedMerchant {
  /** Normalized merchant key (NFKC, lowercased, dashes unified, payment tags stripped). */
  normalized: string;
  /** True when refund/cancellation markers (e.g. [キャンセル], (返品)) were detected and stripped. */
  isRefund: boolean;
  /** Original raw description text. */
  raw: string;
}

const DASH_PATTERN = /[\uFF0D\u30FC\u2212\u2010-\u2015\uFE63\uFF70]/g;
const REFUND_MARKER_PATTERN = /\[キャンセル\]|\(返品\)/g;
const PAYPAL_PREFIX_PATTERN = /^paypal\s*\*\s*(.+)$/;

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Normalize a raw Money Forward transaction description into a stable merchant key.
 * - NFKC normalization (converts full-width alphanumerics/spaces and half-width katakana)
 * - Unifies dash/prolonged-sound variants (－/ー/− etc.) to ASCII `-`
 * - Detects and strips `[キャンセル]` and `(返品)` (`isRefund: true`)
 * - Lowercases text
 * - Strips payment rail tags (`iD/`, `/iD`, `/NFC`, `SQ *`, `LINK.COM*`)
 * - Collapses whitespace
 */
export function normalizeMerchant(description: string | null | undefined): NormalizedMerchant {
  const raw = description ?? "";
  if (raw.trim().length === 0) {
    return { normalized: "", isRefund: false, raw };
  }

  let text = raw.normalize("NFKC");

  let isRefund = false;
  if (REFUND_MARKER_PATTERN.test(text)) {
    isRefund = true;
    text = text.replace(REFUND_MARKER_PATTERN, " ");
  }

  text = text.replace(DASH_PATTERN, "-").toLowerCase();
  text = collapseWhitespace(text);

  // Strip payment gateway/contactless prefixes and suffixes repeatedly in case multiple tags wrap the name.
  let previous: string;
  do {
    previous = text;
    text = text
      .replace(/^id\/\s*/i, "")
      .replace(/^sq\s*\*\s*/i, "")
      .replace(/^link\.com\s*\*\s*/i, "")
      .replace(/\s*\/id$/i, "")
      .replace(/\s*\/nfc$/i, "");
    text = collapseWhitespace(text);
  } while (text !== previous);

  return { normalized: text, isRefund, raw };
}

/**
 * Convenience helper returning only the normalized merchant key string.
 */
export function normalizeMerchantKey(description: string | null | undefined): string {
  return normalizeMerchant(description).normalized;
}

/**
 * Extract the inner merchant name from a PayPal descriptor (ASCII or full-width `PAYPAL *...`).
 * Returns null if the descriptor is not a `PAYPAL *<merchant>` pattern.
 */
export function extractPaypalMerchant(description: string | null | undefined): string | null {
  const { normalized } = normalizeMerchant(description);
  if (!normalized) return null;

  const match = normalized.match(PAYPAL_PREFIX_PATTERN);
  if (!match?.[1]) return null;

  const inner = collapseWhitespace(match[1]);
  return inner.length > 0 ? inner : null;
}
