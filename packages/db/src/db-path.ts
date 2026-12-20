import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function getDbPath(): string {
  if (process.env.DB_PATH) {
    return process.env.DB_PATH;
  }

  const local = process.env.DATABASE_URL;
  if (local) return local.startsWith("file:") ? fileURLToPath(local) : local;

  const cwdDataDir = join(process.cwd(), "data");
  if (existsSync(cwdDataDir)) {
    return join(cwdDataDir, "moneyforward.db");
  }

  const rootDataDir = join(process.cwd(), "..", "..", "data");
  if (existsSync(rootDataDir)) {
    return join(rootDataDir, "moneyforward.db");
  }

  return join(cwdDataDir, "moneyforward.db");
}

export function getDbUrl(): string {
  return pathToFileURL(getDbPath()).href;
}
