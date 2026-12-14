import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { applyCategoryClassifications } from "../packages/analytics/src/category-classifier/apply.ts";

interface CliOptions {
  dbPath: string;
  dryRun: boolean;
  force: boolean;
  enableTier2: boolean;
  concurrency: number;
  usdJpy: number;
}

function parseArgs(argv: string[]): CliOptions {
  const args = argv.filter((arg) => arg !== "--");
  let dbPath = "";
  let dryRun = false;
  let force = false;
  let enableTier2 = true;
  let concurrency = 5;
  let usdJpy = 155;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--db" && args[i + 1]) {
      dbPath = args[++i]!;
    } else if (arg?.startsWith("--db=")) {
      dbPath = arg.slice("--db=".length);
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--no-tier2") {
      enableTier2 = false;
    } else if (arg === "--concurrency" && args[i + 1]) {
      concurrency = Number.parseInt(args[++i]!, 10) || 5;
    } else if (arg === "--usd-jpy" && args[i + 1]) {
      usdJpy = Number.parseFloat(args[++i]!) || 155;
    }
  }

  if (!dbPath) {
    throw new Error(
      "Usage: pnpm classify:apply -- --db <sqlite-path> [--dry-run] [--force] [--no-tier2] [--concurrency 5]",
    );
  }

  const resolvedDbPath = resolve(dbPath);
  if (!existsSync(resolvedDbPath)) {
    throw new Error(`SQLite database not found: ${resolvedDbPath}`);
  }

  return {
    dbPath: resolvedDbPath,
    dryRun,
    force,
    enableTier2,
    concurrency,
    usdJpy,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const summary = await applyCategoryClassifications({
    dbPath: options.dbPath,
    dryRun: options.dryRun,
    force: options.force,
    enableTier2: options.enableTier2,
    concurrency: options.concurrency,
    usdJpy: options.usdJpy,
    apiKey: process.env.GEMINI_API_KEY ?? "",
    paidTierConfirmed: process.env.GEMINI_DECISIONS_PAID_TIER === "true",
  });

  console.log(JSON.stringify(summary, null, 2));
}

await main();
