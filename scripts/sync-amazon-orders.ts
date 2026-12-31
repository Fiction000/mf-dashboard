import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { amazonOrdersCacheSchema, type AmazonOrder } from "../apps/web/src/lib/money/amazon-orders";
import {
  hashAmazonDedupeKey,
  parseAmazonOrderEmail,
  writeAmazonOrdersCacheAtomic,
} from "../apps/web/src/lib/money/amazon-orders-parser";

interface SearchResult {
  threads?: Array<{
    id: string;
    date?: string;
    subject?: string;
    from?: string;
    internalDateIso?: string;
  }>;
  nextPageToken?: string;
}

interface MessageResult {
  body?: string;
  subject?: string;
  from?: string;
  date?: string;
  headers?: {
    date?: string;
    subject?: string;
    from?: string;
  };
}

const DEFAULT_QUERY =
  "(from:auto-confirm@amazon.co.jp OR from:digital-no-reply@amazon.co.jp) after:2025/07/01";

function parseArgs(argv: string[]) {
  let out = process.env.AMAZON_ORDERS_JSON_PATH ?? "";
  let query = DEFAULT_QUERY;
  let max = 250;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) {
      out = argv[i + 1]!;
      i += 1;
    } else if (arg === "--query" && argv[i + 1]) {
      query = argv[i + 1]!;
      i += 1;
    } else if (arg === "--max" && argv[i + 1]) {
      max = Number(argv[i + 1]);
      i += 1;
    }
  }
  if (!out) {
    throw new Error("Missing output path: pass --out <path> or set AMAZON_ORDERS_JSON_PATH");
  }
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error("Invalid --max value: expected a positive integer");
  }
  return { out, query, max };
}

function runGog(args: string[]): string {
  return execFileSync("gog", args, {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
}

function loadExisting(path: string): Map<string, AmazonOrder> {
  if (!existsSync(path)) return new Map();
  try {
    const parsed = amazonOrdersCacheSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) return new Map();
    return new Map(parsed.data.orders.map((order) => [order.dedupeKey, order]));
  } catch {
    return new Map();
  }
}

function main() {
  const { out, query, max } = parseArgs(process.argv.slice(2));
  const existing = loadExisting(out);

  const searchRaw = runGog(["gmail", "search", query, "--max", String(max), "--json"]);
  const search = JSON.parse(searchRaw) as SearchResult;
  const threads = search.threads ?? [];

  let fetched = 0;
  let parsedNew = 0;
  let skipped = 0;

  for (const thread of threads) {
    const threadDedupeKey = hashAmazonDedupeKey("thread", thread.id);
    if (existing.has(threadDedupeKey)) {
      skipped += 1;
      continue;
    }
    try {
      const msgRaw = runGog(["gmail", "get", thread.id, "--json"]);
      const msg = JSON.parse(msgRaw) as MessageResult;
      fetched += 1;
      const fallbackDate = thread.internalDateIso ?? msg.headers?.date ?? msg.date ?? thread.date;
      const parsed = parseAmazonOrderEmail({
        threadId: thread.id,
        from: msg.headers?.from ?? msg.from ?? thread.from,
        subject: msg.headers?.subject ?? msg.subject ?? thread.subject,
        body: msg.body ?? "",
        fallbackDate,
      });
      if (!parsed) continue;
      if (existing.has(parsed.dedupeKey)) {
        skipped += 1;
        continue;
      }
      existing.set(parsed.dedupeKey, parsed);
      parsedNew += 1;
    } catch {
      // Skip unreadable messages without failing the whole sync
    }
  }

  const payload = writeAmazonOrdersCacheAtomic(out, Array.from(existing.values()));

  console.log(
    JSON.stringify({
      threads: threads.length,
      cached: skipped,
      fetched,
      parsedNew,
      totalOrders: payload.orders.length,
    }),
  );
}

main();
