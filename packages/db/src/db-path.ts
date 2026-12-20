import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

function localDatabasePath(value: string) {
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  if (!/^file:/i.test(value)) return undefined;

  const path = value.slice("file:".length);
  if (!path || /^[?#]/.test(path)) return undefined;
  try {
    // Relative SQLite file URLs are relative to the process, not the filesystem root.
    const url = path.startsWith("/")
      ? new URL(value)
      : new URL(path, pathToFileURL(resolve(".") + sep));
    const local = fileURLToPath(url);
    return local.endsWith(sep) || local.includes("\0") ? undefined : local;
  } catch {
    return undefined;
  }
}

export function getDbPath(): string {
  if (process.env.DB_PATH) {
    return process.env.DB_PATH;
  }

  const local = process.env.DATABASE_URL && localDatabasePath(process.env.DATABASE_URL.trim());
  if (local) return local;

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
