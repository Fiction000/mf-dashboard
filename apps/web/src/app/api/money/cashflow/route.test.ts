// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getDbPath } from "@mf-dashboard/db/db-path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePathMock = vi.fn<(path: string, type?: "layout" | "page") => void>();

vi.mock("@mf-dashboard/db/db-path", () => ({ getDbPath: vi.fn<typeof getDbPath>() }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

const { GET, POST } = await import("./route");

let dir: string;
let budgetPath: string;
let dbPath: string;

function sha256(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function postJson(body: unknown, headers: HeadersInit = {}) {
  const requestHeaders = new Headers({
    "content-type": "application/json",
    origin: "http://localhost",
  });
  new Headers(headers).forEach((value, key) => requestHeaders.set(key, value));

  return new Request("http://localhost/api/money/cashflow/", {
    method: "POST",
    headers: requestHeaders,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), "cashflow-api-"));
  budgetPath = join(dir, "budget.json");
  dbPath = join(dir, "mf.db");

  vi.stubEnv("DEMO_MODE", "false");
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("MONEY_PUBLIC_HOST", undefined);
  vi.stubEnv("BUDGET_JSON_PATH", budgetPath);

  writeFileSync(
    budgetPath,
    JSON.stringify(
      {
        schema_version: 1,
        family: {
          account: 30,
          cap: 120000,
          buffer: 5000,
          special_threshold: 20001,
          special_tags: ["特別費"],
          large_purchase_tags: ["旅行"],
        },
        personal: {
          account: 82,
          cap: 40000,
          insurance: 5000,
          keywords: ["保険"],
        },
        paypay_cap: 30000,
        clusters: {
          digital: 15000,
          convenience: 5000,
          visits: 6,
        },
        bank_account: 83,
        debits: [
          {
            name: "Legacy Debit",
            amount: 12000,
            date: "2026-04-27",
            status: "estimated",
          },
        ],
        account_overrides: [
          {
            account: 83,
            api_suspended: true,
            suspended_since: "2026-03-01",
            reason: "API suspended",
            manual_balance: 100000,
            manual_balance_as_of: "2026-04-20",
            manual_balance_note: "Initial note",
          },
        ],
        custom_preserved_key: "keep-me",
      },
      null,
      2,
    ),
  );

  vi.mocked(getDbPath).mockReturnValue(dbPath);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE accounts(id INTEGER, name TEXT, is_active INTEGER);
      CREATE TABLE account_statuses(account_id INTEGER, status TEXT, last_updated TEXT, total_assets INTEGER, error_message TEXT);
      CREATE TABLE transaction_category_overrides(mf_id TEXT, category TEXT, sub_category TEXT, note TEXT);
      CREATE TABLE merchant_category_rules(id INTEGER, match_type TEXT, pattern TEXT, tx_type TEXT, category TEXT, sub_category TEXT, priority INTEGER, enabled INTEGER);
      CREATE TABLE merchant_ai_classifications(normalized_merchant TEXT, tx_type TEXT, category TEXT, sub_category TEXT, status TEXT, is_opaque INTEGER);
      CREATE TABLE transactions(date TEXT, account_id INTEGER, type TEXT, amount INTEGER, mf_id TEXT, description TEXT, category TEXT, sub_category TEXT, is_transfer INTEGER, is_excluded_from_calculation INTEGER);
      INSERT INTO accounts VALUES (83, 'Bank A', 1), (30, 'Family Card', 1), (771, 'Saison Card', 1);
      INSERT INTO account_statuses VALUES
        (83, 'error', '2026-04-15T10:00:00', 88000, 'suspended'),
        (30, 'ok', '2026-04-20T10:00:00', 0, NULL),
        (771, 'ok', '2026-04-20T10:00:00', 0, NULL);
      INSERT INTO transactions VALUES
        ('2026-04-05', 30, 'expense', 30001, 'fam-1', 'Grocery A', '食費', '食料品', 0, 0),
        ('2026-04-12', 30, 'expense', 10000, 'fam-2', 'Card Repayment', '振替', 'カード返済', 0, 0),
        ('2026-04-15', 771, 'expense', 14500, 'sai-1', 'Shop B', '日用品', '日用品', 0, 0),
        ('2026-05-08', 771, 'expense', 5500, 'sai-2', 'Shop C', '日用品', '日用品', 0, 0),
        ('2026-05-15', 771, 'expense', 9000, 'sai-out', 'Outside Window', '日用品', '日用品', 0, 0);
    `);
  } finally {
    db.close();
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("GET /api/money/cashflow", () => {
  it("returns 200 with no-store header and parsed starting balance", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { startingBalance: { amount: number; source: string } };
    expect(body.startingBalance).toMatchObject({ amount: 100000, source: "manual" });
  });

  it("returns 404 when BUDGET_JSON_PATH is unset outside demo mode", async () => {
    vi.stubEnv("BUDGET_JSON_PATH", undefined);
    const res = GET();
    expect(res.status).toBe(404);
  });

  it("returns synthetic read-only data in DEMO_MODE", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    const res = GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isDemo: boolean; readOnly: boolean };
    expect(body).toMatchObject({ isDemo: true, readOnly: true });
  });
});

describe("POST /api/money/cashflow security and validation", () => {
  it("returns 403 in DEMO_MODE and leaves budget.json untouched", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    const before = sha256(budgetPath);
    const res = await POST(
      postJson({
        action: "update_bank_balance",
        manual_balance: 50000,
        manual_balance_as_of: "2026-04-21",
      }),
    );
    expect(res.status).toBe(403);
    expect(sha256(budgetPath)).toBe(before);
  });

  it("rejects cross-origin requests and non-JSON content types", async () => {
    const badOrigin = await POST(
      postJson(
        { action: "update_bank_balance", manual_balance: 50000 },
        { origin: "https://evil.example.com" },
      ),
    );
    expect(badOrigin.status).toBe(403);

    vi.stubEnv("MONEY_PUBLIC_HOST", "budget.example.com");
    const badPublicOrigin = await POST(
      postJson(
        { action: "update_bank_balance", manual_balance: 50000 },
        { host: "budget.example.com", origin: "http://budget.example.com" },
      ),
    );
    expect(badPublicOrigin.status).toBe(403);

    vi.stubEnv("MONEY_PUBLIC_HOST", undefined);
    const badContentType = await POST(
      new Request("http://localhost/api/money/cashflow/", {
        method: "POST",
        headers: { origin: "http://localhost", "content-type": "text/plain" },
        body: "{}",
      }),
    );
    expect(badContentType.status).toBe(415);
  });

  it("returns 400 on invalid Zod payload", async () => {
    const res = await POST(
      postJson({
        action: "upsert_income",
        name: "Salary",
        amount: -1,
        date: "not-a-date",
        status: "confirmed",
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("POST /api/money/cashflow atomic writes and CRUD", () => {
  it("updates manual bank balance while preserving account_overrides metadata and unrelated keys", async () => {
    const res = await POST(
      postJson({
        action: "update_bank_balance",
        manual_balance: 155000,
        manual_balance_as_of: "2026-04-21",
        manual_balance_note: "Updated after check",
      }),
    );
    expect(res.status).toBe(200);
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");

    const disk = JSON.parse(readFileSync(budgetPath, "utf8")) as Record<string, unknown>;
    expect(disk.custom_preserved_key).toBe("keep-me");
    expect(disk.account_overrides).toEqual([
      {
        account: 83,
        api_suspended: true,
        suspended_since: "2026-03-01",
        reason: "API suspended",
        manual_balance: 155000,
        manual_balance_as_of: "2026-04-21",
        manual_balance_note: "Updated after check",
      },
    ]);

    // Ensure no temp files remain in directory
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("adds, edits (including legacy debits without id), and deletes incomes, debits, and cash_buffers", async () => {
    // Add income
    const addInc = await POST(
      postJson({
        action: "upsert_income",
        name: "Salary",
        amount: 270000,
        date: "2026-04-25",
        status: "estimated",
        note: "Draft",
      }),
    );
    expect(addInc.status).toBe(200);
    const incData = (await addInc.json()) as {
      data: { incomes: Array<{ id?: string; name: string; status: string }> };
    };
    const incId = incData.data.incomes[0]?.id;
    expect(incId).toBeTruthy();

    // Update income to confirmed
    const updInc = await POST(
      postJson({
        action: "upsert_income",
        id: incId,
        name: "Salary",
        amount: 275000,
        date: "2026-04-25",
        status: "confirmed",
      }),
    );
    expect(updInc.status).toBe(200);

    // Edit legacy debit without id using legacyIndex
    const editLegacyDebit = await POST(
      postJson({
        action: "upsert_debit",
        legacyIndex: 0,
        name: "Legacy Debit",
        amount: 12000,
        date: "2026-04-27",
        status: "confirmed",
        paid: true,
        point_offset: 1500,
        note: "Paid with points",
      }),
    );
    expect(editLegacyDebit.status).toBe(200);
    const editedDebitBody = (await editLegacyDebit.json()) as {
      data: { debits: Array<{ id?: string; paid?: boolean; point_offset?: number }> };
    };
    expect(editedDebitBody.data.debits[0]).toMatchObject({
      paid: true,
      point_offset: 1500,
    });

    // Add and delete cash buffer
    const addBuf = await POST(
      postJson({
        action: "upsert_cash_buffer",
        name: "Wallet A",
        amount: 22000,
        as_of: "2026-04-21",
        note: "PayPay reference",
      }),
    );
    expect(addBuf.status).toBe(200);
    const bufBody = (await addBuf.json()) as {
      data: { cashBuffers: Array<{ id?: string; amount: number }> };
    };
    const bufId = bufBody.data.cashBuffers[0]?.id;
    expect(bufId).toBeTruthy();

    const delBuf = await POST(postJson({ action: "delete_cash_buffer", id: bufId }));
    expect(delBuf.status).toBe(200);

    const delInc = await POST(postJson({ action: "delete_income", id: incId }));
    expect(delInc.status).toBe(200);

    const disk = JSON.parse(readFileSync(budgetPath, "utf8")) as {
      incomes: unknown[];
      cash_buffers: unknown[];
    };
    expect(disk.incomes).toEqual([]);
    expect(disk.cash_buffers).toEqual([]);
  });

  it("generates next-month template using read-only MF DB card spend without mutating SQLite", async () => {
    const dbHashBefore = sha256(dbPath);

    const res = await POST(
      postJson({
        action: "generate_template",
        targetMonth: "2026-05",
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      template: {
        incomes: Array<{ name: string; date: string }>;
        debits: Array<{ name: string; date: string; amount: number }>;
        prefilled: { familyCardHalf: number | null; saisonCardSpend: number | null };
      };
    };

    // Family card spend in 2026-04: 30001 (10000 振替 excluded) -> ceil(30001/2) = 15001
    // Saison card spend in 2026-04-11..2026-05-10: 14500 + 5500 = 20000 (9000 on 05-15 excluded)
    expect(body.template.prefilled).toEqual({
      familyCardHalf: 15001,
      saisonCardSpend: 20000,
    });
    expect(body.template.incomes).toHaveLength(1);
    const familyDebit = body.template.debits.find((d) => d.name === "家賃・家族精算");
    const saisonDebit = body.template.debits.find((d) => d.name === "セゾンカード");
    expect(familyDebit).toMatchObject({ date: "2026-05-25", amount: 15001 });
    expect(saisonDebit).toMatchObject({ date: "2026-06-04", amount: 20000 });

    // Second run skips all existing items
    const secondRes = await POST(
      postJson({
        action: "generate_template",
        targetMonth: "2026-05",
      }),
    );
    expect(secondRes.status).toBe(200);
    const secondBody = (await secondRes.json()) as {
      template: { incomes: unknown[]; debits: unknown[]; skipped: string[] };
    };
    expect(secondBody.template.incomes).toEqual([]);
    expect(secondBody.template.debits).toEqual([]);
    expect(secondBody.template.skipped.length).toBeGreaterThanOrEqual(6);

    // Verify SQLite DB is byte-for-byte unchanged
    expect(sha256(dbPath)).toBe(dbHashBefore);
  });
});
