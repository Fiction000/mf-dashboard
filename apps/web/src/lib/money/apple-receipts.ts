import { z } from "zod";

const yen = z.number().int().nonnegative();
const isoDate = z.iso.date();

export const appleReceiptsCacheSchema = z.object({
  schema_version: z.literal(1),
  updated_at: z.string(),
  receipts: z.array(
    z.object({
      id: z.string().trim().min(1),
      date: isoDate,
      total_yen: yen,
      items: z
        .array(
          z.object({
            app: z.string().trim().min(1),
            plan: z.string().trim().min(1).optional(),
            amount_yen: yen.optional(),
          }),
        )
        .min(1),
    }),
  ),
});

export type AppleReceipt = z.infer<typeof appleReceiptsCacheSchema>["receipts"][number];
export type AppleReceiptItem = AppleReceipt["items"][number];

export interface AppleReceiptHint {
  matched: boolean;
  receiptDate?: string;
  dayDiff?: number;
  items: Array<{ app: string; plan?: string; amountYen?: number }>;
  recommendedCategory: string;
  recommendedSubCategory: string;
}

export const APPLE_FALLBACK_CATEGORY = {
  category: "デジタル",
  subCategory: "アプリ課金",
} as const;

const APPLE_BILL_PATTERN =
  /apple[.\s/]*(?:com|services|bill|itunes)|itunes|アップルサービス|apple\s*サービス/i;

export function isAppleBillDescription(description: string): boolean {
  return APPLE_BILL_PATTERN.test(description.normalize("NFKC"));
}

function parseJapaneseDate(text: string): string | null {
  const jp = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (jp) {
    const year = jp[1];
    const month = jp[2]!.padStart(2, "0");
    const day = jp[3]!.padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  return iso ? iso[1]! : null;
}

function parseYenLine(line: string): number | null {
  const normalized = line.normalize("NFKC").trim();
  const match = normalized.match(/^(?:¥|￥)\s*([\d,]+)$|^([\d,]+)\s*円$/);
  if (!match) return null;
  const digits = (match[1] ?? match[2] ?? "").replaceAll(",", "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function htmlToLines(body: string): string[] {
  const withoutBlocks = body
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&yen;/gi, "¥")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
  const text = withoutBlocks.replace(/<[^>]+>/g, "\n");
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
}

const STORE_HEADERS = new Set([
  "App Store",
  "Apple Services",
  "Apple Books",
  "Apple Music",
  "Apple TV",
  "iTunes Store",
  "iTunes",
  "iCloud+",
  "iCloud",
]);

const SKIP_META_LINE =
  /^(?:アプリ内購入|iOSアプリ|iPadOSアプリ|macOSアプリ|tvOSアプリ|watchOSアプリ|サブスクリプション|更新日[:：].*|領収書|問題を報告する|小計|合計|JCT.*|税込.*|\d+%|）を含む|.*アプリ内課金一覧|無料)$/i;

function isNoiseLine(line: string): boolean {
  if (SKIP_META_LINE.test(line)) return true;
  if (parseYenLine(line) !== null) return true;
  if (/^\d{8,}$/.test(line)) return true;
  if (/^[A-Z0-9]{8,}$/.test(line)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(line)) return true;
  if (
    /^(?:注文番号|ご注文番号|書類番号|書類|日付|請求先|APPLE ACCOUNT|Apple Account)[:：]?$/i.test(
      line,
    )
  )
    return true;
  return false;
}

function buildItemFromBlock(block: string[], amount?: number): AppleReceiptItem | null {
  const cleaned = block.filter((line) => !isNoiseLine(line) && !STORE_HEADERS.has(line));
  if (cleaned.length === 0) return null;
  const app = cleaned[0]!;
  // In classic App Store receipts, trailing single-token lines can be device/account nicknames or developer names.
  // Prefer a descriptive plan line if present.
  const planCandidate = cleaned.slice(1).find((line) => {
    if (line.length > 80) return false;
    // Skip short ASCII-only device/owner label when there are 3+ lines (app, plan/dev, device)
    if (cleaned.length >= 3 && line === cleaned.at(-1)) return false;
    return true;
  });
  return {
    app,
    ...(planCandidate && planCandidate !== app ? { plan: planCandidate } : {}),
    ...(amount !== undefined ? { amount_yen: amount } : {}),
  };
}

/**
 * Parse a Japanese Apple receipt email (HTML or plain text) into a PII-free record.
 * Supports both classic App Store / combined-billing receipts and modern subscription receipts.
 */
export function parseAppleReceiptEmail(
  body: string,
  id: string,
  fallbackDate?: string,
): AppleReceipt | null {
  const rawLines = htmlToLines(body);
  if (rawLines.length === 0) return null;

  // Classic Apple emails include a duplicate mobile copy starting at a second "領収書" heading.
  let endIndex = rawLines.length;
  for (let i = 1; i < rawLines.length; i += 1) {
    if (
      rawLines[i] === "領収書" ||
      rawLines[i]!.startsWith("Copyright ©") ||
      rawLines[i]!.startsWith("サブスクリプションおよび購入に関してご不明な点")
    ) {
      endIndex = i;
      break;
    }
  }
  const lines = rawLines.slice(0, endIndex);

  // Extract receipt date
  let date: string | null = null;
  const dateLabelIdx = lines.findIndex((l) => l === "日付");
  if (dateLabelIdx >= 0 && lines[dateLabelIdx + 1]) {
    date = parseJapaneseDate(lines[dateLabelIdx + 1]!);
  }
  if (!date) {
    for (const line of lines.slice(0, 12)) {
      const parsed = parseJapaneseDate(line);
      if (parsed) {
        date = parsed;
        break;
      }
    }
  }
  if (!date && fallbackDate) {
    date = parseJapaneseDate(fallbackDate);
  }
  if (!date) return null;

  // Extract total amount (tax-inclusive)
  let totalYen: number | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i] === "合計" && lines[i + 1]) {
      const parsed = parseYenLine(lines[i + 1]!);
      if (parsed !== null) {
        totalYen = parsed;
        break;
      }
    }
  }
  if (totalYen === null) {
    // Modern subscription receipts show 小計 -> ¥NNN and payment line -> ¥NNN under 請求とお支払い
    const billingIdx = lines.findIndex((l) => l === "請求とお支払い");
    if (billingIdx >= 0) {
      for (let i = lines.length - 1; i > billingIdx; i -= 1) {
        const parsed = parseYenLine(lines[i]!);
        if (parsed !== null) {
          totalYen = parsed;
          break;
        }
      }
    }
  }

  const items: AppleReceiptItem[] = [];

  // Format A: Classic receipt with "問題を報告する" followed by ¥NNN for each item
  const reportIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] === "問題を報告する") {
      reportIndices.push(i);
    }
  }

  if (reportIndices.length > 0) {
    let cursor = 0;
    for (let i = 0; i < reportIndices[0]!; i += 1) {
      if (lines[i] === "書類番号" || lines[i] === "ご注文番号") {
        cursor = Math.max(cursor, i + 2);
      }
    }
    for (const reportIdx of reportIndices) {
      // Find item amount right after 問題を報告する
      let itemAmount: number | undefined;
      for (let j = reportIdx + 1; j <= Math.min(reportIdx + 3, lines.length - 1); j += 1) {
        const parsed = parseYenLine(lines[j]!);
        if (parsed !== null) {
          itemAmount = parsed;
          break;
        }
      }
      const segment = lines.slice(cursor, reportIdx);
      const item = buildItemFromBlock(segment, itemAmount);
      if (item) items.push(item);
      // Advance cursor past item price and optional JCT tax breakdown lines
      cursor = reportIdx + 1;
      while (
        cursor < lines.length &&
        (parseYenLine(lines[cursor]!) !== null ||
          /^(?:JCT|税込|\d+%|）を含む|無料)/i.test(lines[cursor]!))
      ) {
        cursor += 1;
      }
    }
  } else {
    // Format B: Modern subscription receipt (items between Apple Account email and 請求とお支払い)
    const billingIdx = lines.findIndex(
      (l) => l === "請求とお支払い" || l === "小計" || l === "合計",
    );
    const accountIdx = lines.findIndex((l) => /^Apple Account[:：]?$/i.test(l));
    let startIdx = accountIdx >= 0 ? accountIdx + 2 : 0;
    if (startIdx < lines.length && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lines[startIdx]!)) {
      startIdx += 1;
    }
    const itemLines = lines.slice(startIdx, billingIdx >= 0 ? billingIdx : lines.length);
    let block: string[] = [];
    for (const line of itemLines) {
      const amount = parseYenLine(line);
      if (amount !== null) {
        const item = buildItemFromBlock(block, amount);
        if (item) items.push(item);
        block = [];
      } else {
        block.push(line);
      }
    }
    if (block.length > 0 && items.length === 0) {
      const item = buildItemFromBlock(block, totalYen ?? undefined);
      if (item) items.push(item);
    }
  }

  if (totalYen === null) {
    const sumItems = items.reduce((acc, item) => acc + (item.amount_yen ?? 0), 0);
    if (items.some((item) => item.amount_yen !== undefined)) {
      totalYen = sumItems;
    }
  }
  if (totalYen === null || items.length === 0) return null;

  return {
    id,
    date,
    total_yen: totalYen,
    items,
  };
}

const CATEGORY_RULES: ReadonlyArray<{
  pattern: RegExp;
  category: string;
  subCategory: string;
}> = [
  {
    pattern:
      /icloud|apple one|notion|readwise|goodnotes|todoist|1password|chatgpt|openai|claude|anthropic|perplexity|cursor|raycast|reeder|structured|portal|cloudflare|proton|google one|dropbox|evernote|bear|things|fantastical|obsidian|vpn|bitwarden|tailscale|superhuman|cron|linear|arc|craft|spark|agenda|ulysses|ia writer/i,
    category: "通信費",
    subCategory: "情報サービス",
  },
  {
    pattern: /new york times|nyt|日経|newspicks|ground news|economist|wsj|新聞/i,
    category: "教養・教育",
    subCategory: "新聞",
  },
  {
    pattern: /kindle|audible|apple books|書籍|ブック|book/i,
    category: "教養・教育",
    subCategory: "書籍",
  },
  {
    pattern: /duolingo|busuu|udemy|coursera|speak|abceed|英語|辞書|学習|anki/i,
    category: "教養・教育",
    subCategory: "習い事",
  },
  {
    pattern:
      /radiko|ラジコ|spotify|youtube|apple music|apple tv|netflix|prime video|disney|nintendo|twitch|u-next|dmm|ビデオ通話|ゲーム|game|マンガ|コミック|comic|ピッコマ|ebook|karaoke|ポッドキャスト|音楽|映画/i,
    category: "趣味・娯楽",
    subCategory: "映画・音楽・ゲーム",
  },
  {
    pattern: /strava|calm|headspace|autosleep|sleep|oura|fitness|workout|ヘルス|フィットネス|瞑想/i,
    category: "健康・医療",
    subCategory: "ボディケア",
  },
  {
    pattern: /cookpad|クックパッド|クラシル|delish/i,
    category: "食費",
    subCategory: "食料品",
  },
];

export function recommendAppleCategory(items: readonly AppleReceiptItem[]): {
  category: string;
  subCategory: string;
} {
  const combinedText = items
    .map((item) => [item.app, item.plan].filter(Boolean).join(" "))
    .join(" ")
    .normalize("NFKC");
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(combinedText)) {
      return { category: rule.category, subCategory: rule.subCategory };
    }
  }
  return { ...APPLE_FALLBACK_CATEGORY };
}

function dayDiffBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86400000);
}

/**
 * Match a single MF or PayPay APPLE COM BILL transaction against Apple receipt records
 * using exact tax-inclusive yen amount and date window (default ±3 days).
 */
export function matchAppleReceipt(
  tx: { date: string; amount: number; description: string },
  receipts: readonly AppleReceipt[],
  windowDays = 3,
): AppleReceiptHint | null {
  if (!isAppleBillDescription(tx.description)) return null;

  const candidates = receipts
    .map((receipt) => ({
      receipt,
      dayDiff: dayDiffBetween(receipt.date, tx.date),
    }))
    .filter(
      ({ receipt, dayDiff }) =>
        receipt.total_yen === tx.amount &&
        Number.isFinite(dayDiff) &&
        Math.abs(dayDiff) <= windowDays,
    )
    .sort((a, b) => {
      const absDiff = Math.abs(a.dayDiff) - Math.abs(b.dayDiff);
      if (absDiff !== 0) return absDiff;
      // Prefer receipt dated on or before card posting date (dayDiff >= 0)
      const orderA = a.dayDiff >= 0 ? 0 : 1;
      const orderB = b.dayDiff >= 0 ? 0 : 1;
      if (orderA !== orderB) return orderA - orderB;
      return a.receipt.id.localeCompare(b.receipt.id);
    });

  const best = candidates[0];
  if (!best) {
    return {
      matched: false,
      items: [],
      recommendedCategory: APPLE_FALLBACK_CATEGORY.category,
      recommendedSubCategory: APPLE_FALLBACK_CATEGORY.subCategory,
    };
  }

  const recommendation = recommendAppleCategory(best.receipt.items);
  return {
    matched: true,
    receiptDate: best.receipt.date,
    dayDiff: best.dayDiff,
    items: best.receipt.items.map((item) => ({
      app: item.app,
      ...(item.plan ? { plan: item.plan } : {}),
      ...(item.amount_yen !== undefined ? { amountYen: item.amount_yen } : {}),
    })),
    recommendedCategory: recommendation.category,
    recommendedSubCategory: recommendation.subCategory,
  };
}
