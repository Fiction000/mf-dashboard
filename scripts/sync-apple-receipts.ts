import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  appleReceiptsCacheSchema,
  parseAppleReceiptEmail,
  type AppleReceipt,
} from "../apps/web/src/lib/money/apple-receipts";

interface SearchResult {
  threads?: Array<{
    id: string;
    date?: string;
    internalDateIso?: string;
  }>;
  nextPageToken?: string;
}

interface MessageResult {
  body?: string;
  headers?: { date?: string };
}

function parseArgs(argv: string[]) {
  let out = process.env.APPLE_RECEIPTS_JSON_PATH ?? "";
  let query = 'subject:"Apple からの領収書です" after:2025/07/01';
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
    throw new Error("Missing output path: pass --out <path> or set APPLE_RECEIPTS_JSON_PATH");
  }
  return { out, query, max };
}

function runGog(args: string[]): string {
  return execFileSync("gog", args, {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
}

function loadExisting(path: string): Map<string, AppleReceipt> {
  if (!existsSync(path)) return new Map();
  try {
    const parsed = appleReceiptsCacheSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) return new Map();
    return new Map(parsed.data.receipts.map((r) => [r.id, r]));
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
    if (existing.has(thread.id)) {
      skipped += 1;
      continue;
    }
    try {
      const msgRaw = runGog(["gmail", "get", thread.id, "--json"]);
      const msg = JSON.parse(msgRaw) as MessageResult;
      fetched += 1;
      const fallbackDate = thread.internalDateIso?.slice(0, 10) ?? thread.date?.slice(0, 10);
      const parsed = parseAppleReceiptEmail(msg.body ?? "", thread.id, fallbackDate);
      if (parsed) {
        existing.set(parsed.id, parsed);
        parsedNew += 1;
      }
    } catch {
      // Skip unreadable messages without failing the whole sync
    }
  }

  const receipts = Array.from(existing.values()).sort(
    (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
  );

  const payload = appleReceiptsCacheSchema.parse({
    schema_version: 1,
    updated_at: new Date().toISOString(),
    receipts,
  });

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(payload, null, 2) + "\n", { mode: 0o600 });
  chmodSync(out, 0o600);

  console.log(
    JSON.stringify({
      threads: threads.length,
      cached: skipped,
      fetched,
      parsedNew,
      totalReceipts: receipts.length,
    }),
  );
}

main();
