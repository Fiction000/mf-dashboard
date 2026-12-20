import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDbPath, getDbUrl } from "./db-path";

beforeEach(() => {
  vi.stubEnv("DB_PATH", undefined);
  vi.stubEnv("DATABASE_URL", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it("uses the explicit DB_PATH first", () => {
  vi.stubEnv("DB_PATH", "demo.db");
  vi.stubEnv("DATABASE_URL", "file:other.db");
  expect(getDbPath()).toBe("demo.db");
});

const absolute = resolve("data/test file.db");
it.each([
  [pathToFileURL(absolute).href, absolute],
  ["file:./data/demo.db", resolve("data/demo.db")],
  ["file:data/sample.db", resolve("data/sample.db")],
  ["file:../test%20file.db", resolve("../test file.db")],
  ["data/sample.db", "data/sample.db"],
  [absolute, absolute],
])("resolves the local DATABASE_URL %s", (url, expected) => {
  vi.stubEnv("DATABASE_URL", url);
  expect(getDbPath()).toBe(expected);
});

it.each([
  "libsql://example.com/db",
  "https://example.com/db",
  "http://example.com/db",
  "file://remote.example.com/db",
  "file://",
  "file:",
  "file:///broken%zz",
  "file:bad%00name.db",
  "file://[",
])("falls back to the default path for %s", (url) => {
  const fallback = getDbPath();
  vi.stubEnv("DATABASE_URL", url);
  expect(getDbPath()).toBe(fallback);
});
describe("getDbUrl", () => {
  it.each(["#", "?"])("DB path内の%sをURL delimiterとして扱わない", (delimiter) => {
    const databasePath = resolve(`data/demo${delimiter}archive.db`);
    vi.stubEnv("DB_PATH", databasePath);

    expect(getDbUrl()).toBe(pathToFileURL(databasePath).href);
  });
});
