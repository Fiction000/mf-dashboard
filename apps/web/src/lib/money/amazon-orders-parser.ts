import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  amazonOrderSchema,
  amazonOrdersCacheSchema,
  type AmazonOrder,
  type AmazonOrderKind,
  type AmazonOrdersCache,
} from "./amazon-orders";

export interface RawAmazonEmail {
  threadId: string;
  from?: string;
  subject?: string;
  body: string;
  fallbackDate?: string;
}

const ORDER_ID_PATTERN = /\b((?:D\d{2}|\d{3})-\d{7}-\d{7})\b/;

const JST_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function hashAmazonDedupeKey(namespace: "order" | "thread", rawValue: string): string {
  return createHash("sha256")
    .update(`amazon:${namespace}:${rawValue.trim()}`)
    .digest("hex")
    .slice(0, 32);
}

function htmlToLines(body: string): string[] {
  const withoutBlocks = body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&yen;/gi, "¥")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)));
  const text = withoutBlocks.replace(/<[^>]+>/g, "\n");
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
}

function parseDateToIso(raw: string): string | null {
  const normalized = raw.normalize("NFKC").trim();
  if (!normalized) return null;

  const jp = normalized.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (jp) {
    return `${jp[1]!}-${jp[2]!.padStart(2, "0")}-${jp[3]!.padStart(2, "0")}`;
  }

  const slash = normalized.match(/\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/);
  if (slash && !/[T ]\d{2}:\d{2}/.test(normalized)) {
    return `${slash[1]!}-${slash[2]!.padStart(2, "0")}-${slash[3]!.padStart(2, "0")}`;
  }

  const timestamp = Date.parse(normalized);
  if (Number.isFinite(timestamp)) {
    const formatted = JST_DATE_FORMATTER.format(new Date(timestamp));
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  }

  return slash ? `${slash[1]!}-${slash[2]!.padStart(2, "0")}-${slash[3]!.padStart(2, "0")}` : null;
}

function parsePositiveAmountString(text: string): number | null {
  const normalized = text.normalize("NFKC").trim();
  // Explicitly reject negative amounts (discounts, points, refunds)
  if (/^[-−ー]/.test(normalized)) return null;
  const match = normalized.match(/^(?:¥|￥)\s*([\d,]+)$|^([\d,]+)\s*(?:JPY|円)$/i);
  if (!match) return null;
  const digits = (match[1] ?? match[2] ?? "").replaceAll(",", "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseStandalonePriceLine(line: string): number | null {
  const normalized = line.normalize("NFKC").trim();
  const direct = parsePositiveAmountString(normalized);
  if (direct !== null) return direct;
  const prefixed = normalized.match(/^(?:価格|単価|金額|税込価格)[:：]\s*(.+)$/);
  if (prefixed?.[1]) {
    return parsePositiveAmountString(prefixed[1]);
  }
  return null;
}

function splitTrailingPrice(line: string): { text: string; amount: number } | null {
  const normalized = line.normalize("NFKC").trim();
  const match = normalized.match(/^(.+?)\s+((?:¥|￥)\s*[\d,]+|[\d,]+\s*(?:JPY|円))$/i);
  if (!match?.[1] || !match[2]) return null;
  const text = match[1].trim();
  if (/[-−ー]$/.test(text)) return null;
  const amount = parsePositiveAmountString(match[2]);
  if (amount === null) return null;
  return { text, amount };
}

function detectOrderKind(email: RawAmazonEmail, lines: readonly string[]): AmazonOrderKind | null {
  const fromLower = (email.from ?? "").toLowerCase();
  if (fromLower.includes("digital-no-reply@amazon.co.jp")) return "digital";
  if (fromLower.includes("auto-confirm@amazon.co.jp")) return "physical";

  const subject = (email.subject ?? "").normalize("NFKC");
  if (/Amazon\.co\.jpでのご注文/i.test(subject)) return "digital";
  if (/注文済み[:：]|Amazon\.co\.jp\s*ご注文の確認/i.test(subject)) return "physical";

  const joined = lines.slice(0, 40).join(" ").normalize("NFKC");
  if (/digital-no-reply@amazon\.co\.jp|デジタル注文|Kindleストア|Kindle本/i.test(joined)) {
    return "digital";
  }
  if (/auto-confirm@amazon\.co\.jp|注文番号|お届け予定/i.test(joined)) {
    return "physical";
  }
  return null;
}

const PII_SECTION_HEADER =
  /^(?:お届け先|配送先|配達先|お届け先住所|請求先|請求先住所|受取人|宛先|お支払い方法|支払い方法|お支払い情報|注文者|配送オプション|お届け日時指定)[:：]?/i;

const SUMMARY_START_LABEL =
  /^(?:商品の小計|小計|配送料|送料|配送料[・･]?手数料|手数料|注文合計|ご請求額|お支払い合計|お支払い金額|合計)[:：]?/i;

const FOOTER_STOP_LINE =
  /^(?:このEメールアドレスは配信専用|このメールは送信専用|またのご利用をお待ちしております|Copyright|©\s*\d{4}|注文の詳細を確認|注文履歴を確認|カスタマーサービス|ヘルプ)/i;

const NON_ITEM_META_LINE =
  /^(?:注文番号|ご注文番号|注文日|ご注文日|注文確定日|注文詳細|ご注文内容|注文内容|お届け予定|到着予定|配送予定|出荷予定|数量|販売|販売元|出荷元|コンディション|状態|形式|フォーマット|価格|単価|金額|税込|消費税|内消費税|割引|プロモーション|クーポン|Amazonポイント|ポイント|ギフト券|ギフトカード|小計|商品の小計|配送料|送料|手数料|合計|注文合計|ご請求額|お支払い|領収書|キャンセル|返品|プライム|Amazon\.co\.jp|ご注文ありがとうございます|Amazon\.co\.jpをご利用いただき|詳細を見る|注文を表示|注文を変更|注文を確認)[:：]?/i;

function containsPiiOrNoise(line: string): boolean {
  const normalized = line.normalize("NFKC").trim();
  if (normalized.length < 2) return true;
  if (NON_ITEM_META_LINE.test(normalized)) return true;
  if (PII_SECTION_HEADER.test(normalized)) return true;
  if (SUMMARY_START_LABEL.test(normalized)) return true;
  if (FOOTER_STOP_LINE.test(normalized)) return true;
  if (parseStandalonePriceLine(normalized) !== null) return true;
  // Email address
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(normalized)) return true;
  // URL
  if (/https?:\/\//i.test(normalized)) return true;
  // Amazon order ID
  if (ORDER_ID_PATTERN.test(normalized)) return true;
  // Postal code (〒100-0001 or 100-0001)
  if (/(?:〒\s*)?\d{3}-\d{4}/.test(normalized)) return true;
  // Japanese address pattern (prefecture + city/ward/town/street)
  if (
    /(?:東京都|北海道|(?:京都|大阪)府|[\u4e00-\u9faf]{2,3}県).*(?:市|区|町|村|丁目|番地|\d+-\d+)/.test(
      normalized,
    )
  ) {
    return true;
  }
  // Japanese phone number
  if (/(?:TEL|電話|携帯)?[:：]?\s*0\d{1,4}[-\s]?\d{1,4}[-\s]?\d{3,4}/i.test(normalized)) {
    return true;
  }
  // Recipient salutation
  if (/様(?:、|,|\s|$)/.test(normalized)) return true;
  // Payment card masks
  if (/(?:末尾|下4桁|\*{4}|••••|Visa|Mastercard|JCB|AMEX|American Express)/i.test(normalized)) {
    return true;
  }
  // Pure quantity or date lines
  if (/^(?:数量|個数)\s*[:：]?\s*\d+$/.test(normalized)) return true;
  if (/^\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日$/.test(normalized)) return true;
  return false;
}

function sanitizeItemTitle(raw: string): string | null {
  const cleaned = raw
    .replace(/\s+/g, " ")
    .replace(/^[「『"']|[」』"']$/g, "")
    .trim();
  if (!cleaned || containsPiiOrNoise(cleaned)) return null;
  return cleaned.length > 180 ? `${cleaned.slice(0, 179)}…` : cleaned;
}

function extractSubjectItemTitle(subject: string | undefined): string | null {
  if (!subject) return null;
  const normalized = subject.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!normalized) return null;

  // Physical: 注文済み: 「商品名...」 / 注文済み: 「商品名」ほか2点
  const quoted = normalized.match(/注文済み\s*[:：]\s*[「『"](.+?)[」』"]/);
  if (quoted?.[1]) {
    return sanitizeItemTitle(quoted[1]);
  }

  // Physical without quotes: 注文済み: 商品名
  const ordered = normalized.match(/注文済み\s*[:：]\s*(.+)$/);
  if (ordered?.[1]) {
    const stripped = ordered[1].replace(/\s*(?:ほか|他)\s*\d+\s*点.*$/, "").trim();
    return sanitizeItemTitle(stripped);
  }

  // Digital: Amazon.co.jpでのご注文: <title>
  const digital = normalized.match(/Amazon\.co\.jpでのご注文\s*[:：]\s*(.+)$/);
  if (digital?.[1]) {
    const stripped = digital[1].replace(/\s*(?:ほか|他)\s*\d+\s*点.*$/, "").trim();
    return sanitizeItemTitle(stripped);
  }

  return null;
}

function extractTotalAmount(lines: readonly string[]): number | null {
  const totalLabelPatterns: ReadonlyArray<RegExp> = [
    /^(?:ご請求額|お支払い合計|お支払い金額|請求額)(?:\s*[:：]\s*(.+))?$/,
    /^(?:注文合計)(?:\s*[:：]\s*(.+))?$/,
    /^(?:合計)(?:\s*[:：]\s*(.+))?$/,
    /^(?:商品の小計|小計)(?:\s*[:：]\s*(.+))?$/,
  ];

  for (const labelPattern of totalLabelPatterns) {
    // Search from bottom up so we get the final order summary total
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const normalized = lines[i]!.normalize("NFKC").trim();
      const match = normalized.match(labelPattern);
      if (match) {
        if (match[1]) {
          const sameLine = parsePositiveAmountString(match[1]);
          if (sameLine !== null) return sameLine;
        }
        // Check next 1-2 lines for stacked layout like "合計\n2724 JPY"
        for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j += 1) {
          const nextAmount = parseStandalonePriceLine(lines[j]!);
          if (nextAmount !== null) return nextAmount;
          if (SUMMARY_START_LABEL.test(lines[j]!.normalize("NFKC"))) break;
        }
      }
      // Also support space-separated "合計 2724 JPY" without colon
      const split = splitTrailingPrice(normalized);
      if (split && labelPattern.test(split.text)) {
        return split.amount;
      }
    }
  }

  return null;
}

function extractOrderDate(lines: readonly string[], fallbackDate?: string): string | null {
  // 1. Explicit order date label in body (avoid delivery date lines)
  for (let i = 0; i < lines.length; i += 1) {
    const normalized = lines[i]!.normalize("NFKC");
    if (/^(?:注文日|ご注文日|注文確定日)/.test(normalized)) {
      const inline = parseDateToIso(normalized);
      if (inline) return inline;
      if (lines[i + 1]) {
        const next = parseDateToIso(lines[i + 1]!);
        if (next) return next;
      }
    }
  }

  // 2. Email send date (Amazon confirmation emails are sent at order time)
  if (fallbackDate) {
    const fromHeader = parseDateToIso(fallbackDate);
    if (fromHeader) return fromHeader;
  }

  // 3. Fallback to first non-delivery date in header lines
  for (const line of lines.slice(0, 20)) {
    const normalized = line.normalize("NFKC");
    if (/(?:お届け|到着|配送|出荷)予定/.test(normalized)) continue;
    const parsed = parseDateToIso(normalized);
    if (parsed) return parsed;
  }

  return null;
}

function isPrefixMatch(shorter: string, longer: string): boolean {
  const cleanShort = shorter.replace(/(?:\.\.\.|…)+$/, "").trim();
  if (cleanShort.length < 4) return false;
  return longer.startsWith(cleanShort);
}

const EXCLUDED_SUBJECT_PATTERN =
  /キャンセル|返品|返金|配達完了|お届け済み|発送済み|出荷のお知らせ/i;

function isAnchoredItemStart(lines: readonly string[], index: number, limit: number): boolean {
  const maxLookahead = Math.min(index + 3, limit - 1);
  for (let j = index + 1; j <= maxLookahead; j += 1) {
    const next = lines[j]!.normalize("NFKC").trim();
    if (
      /^(?:数量|個数|販売|販売元|出荷元|コンディション|状態|形式|Kindle版)/.test(next) ||
      parseStandalonePriceLine(next) !== null
    ) {
      return true;
    }
    if (PII_SECTION_HEADER.test(next) || SUMMARY_START_LABEL.test(next)) {
      return false;
    }
  }
  return false;
}

/**
 * Parse a Japanese Amazon order confirmation email (physical or digital) into a
 * strictly PII-stripped AmazonOrder record.
 * Never retains recipient name, delivery address, phone number, email address,
 * payment card details, raw order ID, or raw email body.
 */
export function parseAmazonOrderEmail(email: RawAmazonEmail): AmazonOrder | null {
  if (email.subject && EXCLUDED_SUBJECT_PATTERN.test(email.subject.normalize("NFKC"))) {
    return null;
  }

  const rawLines = htmlToLines(email.body);
  if (rawLines.length === 0) return null;

  // Truncate footer noise
  let endIndex = rawLines.length;
  for (let i = 1; i < rawLines.length; i += 1) {
    if (FOOTER_STOP_LINE.test(rawLines[i]!.normalize("NFKC"))) {
      endIndex = i;
      break;
    }
  }
  const lines = rawLines.slice(0, endIndex);

  const kind = detectOrderKind(email, lines);
  if (!kind) return null;

  const orderDate = extractOrderDate(lines, email.fallbackDate);
  if (!orderDate) return null;

  const rawTextForOrderId = `${email.subject ?? ""} ${lines.join(" ")}`;
  const orderIdMatch = rawTextForOrderId.match(ORDER_ID_PATTERN);
  const dedupeKey = orderIdMatch?.[1]
    ? hashAmazonDedupeKey("order", orderIdMatch[1])
    : hashAmazonDedupeKey("thread", email.threadId);

  const totalAmount = extractTotalAmount(lines);

  // Determine where the order summary block begins so we don't parse summary/fee lines as items.
  let summaryStartIdx = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    const normalized = lines[i]!.normalize("NFKC").trim();
    if (SUMMARY_START_LABEL.test(normalized)) {
      summaryStartIdx = i;
      break;
    }
  }

  const itemAmounts: number[] = [];
  const bodyItems: string[] = [];
  let inPiiBlock = false;
  let barePiiHeaderLine = -1;
  let lastCleanCandidate: string | null = null;

  for (let i = 0; i < summaryStartIdx; i += 1) {
    const line = lines[i]!;
    const normalized = line.normalize("NFKC").trim();

    if (PII_SECTION_HEADER.test(normalized)) {
      inPiiBlock = true;
      const isBareHeader =
        /^(?:お届け先|配送先|配達先|お届け先住所|請求先|請求先住所|受取人|宛先|お支払い方法|支払い方法|お支払い情報|注文者|配送オプション|お届け日時指定)[:：]?$/i.test(
          normalized,
        );
      barePiiHeaderLine = isBareHeader ? i : -1;
      lastCleanCandidate = null;
      continue;
    }

    // Leave PII block on clear item/order boundaries
    if (
      inPiiBlock &&
      (/^(?:注文番号|ご注文番号|注文内容|ご注文内容|お届け予定|到着予定|数量|販売)/.test(
        normalized,
      ) ||
        ORDER_ID_PATTERN.test(normalized) ||
        parseStandalonePriceLine(normalized) !== null)
    ) {
      inPiiBlock = false;
    }

    // Check for standalone item price line
    const standalonePrice = parseStandalonePriceLine(normalized);
    if (standalonePrice !== null) {
      inPiiBlock = false;
      if (standalonePrice > 0) {
        itemAmounts.push(standalonePrice);
        if (lastCleanCandidate) {
          bodyItems.push(lastCleanCandidate);
          lastCleanCandidate = null;
        }
      }
      continue;
    }

    // Check for inline "Item Title  1362 JPY" or "Item Title  ￥ 500"
    const trailing = splitTrailingPrice(normalized);
    if (trailing && trailing.amount > 0 && !SUMMARY_START_LABEL.test(trailing.text)) {
      const candidate = sanitizeItemTitle(trailing.text);
      if (candidate) {
        inPiiBlock = false;
        itemAmounts.push(trailing.amount);
        bodyItems.push(candidate);
        lastCleanCandidate = null;
        continue;
      }
    }

    if (inPiiBlock) {
      // Never treat the immediate line after a bare PII header (e.g., recipient name) as an item.
      if (barePiiHeaderLine >= 0 && i === barePiiHeaderLine + 1) {
        continue;
      }
      const anchoredCandidate = sanitizeItemTitle(line);
      if (anchoredCandidate && isAnchoredItemStart(lines, i, summaryStartIdx)) {
        inPiiBlock = false;
        lastCleanCandidate = anchoredCandidate;
      }
      continue;
    }

    // Metadata lines between title and price (e.g., 数量: 1, 販売: Amazon.co.jp, Kindle版)
    // keep lastCleanCandidate intact so it stays anchored to the upcoming price line.
    if (/^(?:数量|個数|販売|販売元|出荷元|コンディション|状態|形式|Kindle版)/.test(normalized)) {
      continue;
    }

    const candidate = sanitizeItemTitle(line);
    if (candidate) {
      lastCleanCandidate = candidate;
    }
  }

  const finalTotal =
    totalAmount ??
    (itemAmounts.length > 0 ? itemAmounts.reduce((sum, amount) => sum + amount, 0) : null);
  if (finalTotal === null || finalTotal <= 0) return null;

  const finalItemAmounts = itemAmounts.length > 0 ? itemAmounts : [finalTotal];

  // Combine body items with subject title without duplicating truncated subject prefixes
  const subjectTitle = extractSubjectItemTitle(email.subject);
  const items: string[] = [...bodyItems];
  if (subjectTitle) {
    const alreadyCovered = items.some(
      (existing) =>
        existing === subjectTitle ||
        isPrefixMatch(subjectTitle, existing) ||
        isPrefixMatch(existing, subjectTitle),
    );
    if (!alreadyCovered) {
      items.unshift(subjectTitle);
    }
  }

  if (items.length === 0) return null;

  const validated = amazonOrderSchema.safeParse({
    dedupeKey,
    orderDate,
    totalAmount: finalTotal,
    itemAmounts: finalItemAmounts,
    items,
    kind,
  });

  return validated.success ? validated.data : null;
}

/**
 * Atomically write the Amazon orders cache JSON with 0600 permissions.
 */
export function writeAmazonOrdersCacheAtomic(
  outPath: string,
  orders: readonly AmazonOrder[],
): AmazonOrdersCache {
  const sorted = [...orders].sort(
    (a, b) => b.orderDate.localeCompare(a.orderDate) || a.dedupeKey.localeCompare(b.dedupeKey),
  );
  const payload = amazonOrdersCacheSchema.parse({
    schema_version: 1,
    updated_at: new Date().toISOString(),
    orders: sorted,
  });

  mkdirSync(dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, outPath);
    chmodSync(outPath, 0o600);
  } catch (error) {
    rmSync(tmpPath, { force: true });
    throw error;
  }

  return payload;
}
