import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resolveTransactionMock = vi.fn<(input: unknown) => Promise<unknown>>();
const resolveTransactionsBulkMock = vi.fn<(inputs: unknown) => Promise<unknown[]>>();
const resolveMerchantRuleMock = vi.fn<(input: unknown) => Promise<unknown>>();
const deleteMerchantRuleMock = vi.fn<(id: number) => Promise<boolean>>();
const revalidatePathMock = vi.fn<(path: string, type?: "layout" | "page") => void>();

vi.mock("@mf-dashboard/db/queries/category-review", () => ({
  resolveCategoryReviewTransaction: resolveTransactionMock,
  resolveCategoryReviewTransactionsBulk: resolveTransactionsBulkMock,
  resolveCategoryReviewMerchantRule: resolveMerchantRuleMock,
  deleteCategoryReviewMerchantRule: deleteMerchantRuleMock,
}));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

const { POST } = await import("./route");

function postResolve(body: unknown, headers: HeadersInit = {}) {
  const requestHeaders = new Headers({
    "content-type": "application/json",
    origin: "http://localhost",
  });
  new Headers(headers).forEach((value, key) => requestHeaders.set(key, value));

  return new Request("http://localhost/api/categories/resolve", {
    method: "POST",
    headers: requestHeaders,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/categories/resolve", () => {
  it("upserts a per-transaction override in transaction mode (including opaque merchants) and revalidates", async () => {
    resolveTransactionMock.mockResolvedValue({
      id: 1,
      mfId: "tx-amazon-1",
      category: "教養・教育",
      subCategory: "書籍",
      note: "technical book",
    });

    const response = await POST(
      postResolve({
        mode: "transaction",
        mfId: "tx-amazon-1",
        category: "教養・教育",
        subCategory: "書籍",
        note: "technical book",
      }),
    );

    expect(response.status).toBe(200);
    expect(resolveTransactionMock).toHaveBeenCalledWith({
      mfId: "tx-amazon-1",
      category: "教養・教育",
      subCategory: "書籍",
      note: "technical book",
    });
    expect(resolveMerchantRuleMock).not.toHaveBeenCalled();
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");
  });

  it("upserts a high-priority user merchant rule in merchant_rule mode and revalidates", async () => {
    resolveMerchantRuleMock.mockResolvedValue({
      id: 10,
      matchType: "exact_normalized",
      pattern: "review cafe",
      txType: "expense",
      category: "食費",
      subCategory: "カフェ",
      priority: 1000,
      enabled: true,
      source: "user",
    });

    const response = await POST(
      postResolve({
        mode: "merchant_rule",
        normalizedMerchant: "Review Cafe/iD",
        txType: "expense",
        category: "食費",
        subCategory: "カフェ",
      }),
    );

    expect(response.status).toBe(200);
    expect(resolveMerchantRuleMock).toHaveBeenCalledWith({
      normalizedMerchant: "review cafe",
      txType: "expense",
      category: "食費",
      subCategory: "カフェ",
    });
    expect(resolveTransactionMock).not.toHaveBeenCalled();
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");
  });

  it.each([
    [{ mode: "unknown" }, "unknown mode"],
    [{ mode: "transaction", mfId: "", category: "食費", subCategory: "外食" }, "empty mfId"],
    [{ mode: "transaction", mfId: "tx-1", category: "  ", subCategory: "外食" }, "blank category"],
    [
      {
        mode: "merchant_rule",
        normalizedMerchant: "cafe",
        txType: "transfer",
        category: "食費",
        subCategory: "カフェ",
      },
      "invalid txType",
    ],
    [
      {
        mode: "merchant_rule",
        normalizedMerchant: "iD/",
        txType: "expense",
        category: "食費",
        subCategory: "カフェ",
      },
      "empty merchant after normalization",
    ],
    ["{not-json", "malformed JSON"],
  ])("returns 400 for invalid body (%s)", async (body, _label) => {
    const response = await POST(postResolve(body));
    expect(response.status).toBe(400);
    expect(resolveTransactionMock).not.toHaveBeenCalled();
    expect(resolveMerchantRuleMock).not.toHaveBeenCalled();
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests with 403", async () => {
    const response = await POST(
      postResolve(
        { mode: "transaction", mfId: "tx-1", category: "食費", subCategory: "カフェ" },
        { origin: "https://attacker.example" },
      ),
    );
    expect(response.status).toBe(403);
    expect(resolveTransactionMock).not.toHaveBeenCalled();
  });

  it("rejects non-JSON content-type with 415", async () => {
    const response = await POST(
      postResolve(
        { mode: "transaction", mfId: "tx-1", category: "食費", subCategory: "カフェ" },
        { "content-type": "text/plain" },
      ),
    );
    expect(response.status).toBe(415);
    expect(resolveTransactionMock).not.toHaveBeenCalled();
  });

  it("rejects writes in hosted demo mode (VERCEL=1) with 403", async () => {
    vi.stubEnv("VERCEL", "1");
    const response = await POST(
      postResolve({ mode: "transaction", mfId: "tx-1", category: "食費", subCategory: "カフェ" }),
    );
    expect(response.status).toBe(403);
    expect(resolveTransactionMock).not.toHaveBeenCalled();
  });

  it("bulk-resolves deduplicated transaction overrides in bulk_transaction mode", async () => {
    resolveTransactionsBulkMock.mockResolvedValue([
      { id: 1, mfId: "tx-1", category: "デジタル", subCategory: "アプリ課金" },
      { id: 2, mfId: "tx-2", category: "デジタル", subCategory: "アプリ課金" },
    ]);

    const response = await POST(
      postResolve({
        mode: "bulk_transaction",
        mfIds: ["tx-1", "tx-2", "tx-1"],
        category: "デジタル",
        subCategory: "アプリ課金",
        note: "bulk fallback",
      }),
    );

    expect(response.status).toBe(200);
    expect(resolveTransactionsBulkMock).toHaveBeenCalledWith([
      { mfId: "tx-1", category: "デジタル", subCategory: "アプリ課金", note: "bulk fallback" },
      { mfId: "tx-2", category: "デジタル", subCategory: "アプリ課金", note: "bulk fallback" },
    ]);
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");
  });

  it("bulk-resolves per-item category overrides in bulk_overrides mode", async () => {
    resolveTransactionsBulkMock.mockResolvedValue([
      { id: 1, mfId: "tx-amz-1", category: "食費", subCategory: "食料品" },
      { id: 2, mfId: "tx-amz-2", category: "教養・教育", subCategory: "書籍" },
    ]);

    const response = await POST(
      postResolve({
        mode: "bulk_overrides",
        entries: [
          {
            mfId: "tx-amz-1",
            category: "食費",
            subCategory: "食料品",
            note: "Amazon注文(物理): サンプル天然水",
          },
          {
            mfId: "tx-amz-2",
            category: "教養・教育",
            subCategory: "書籍",
            note: "Amazon注文(デジタル): 実践ガイド",
          },
          {
            mfId: "tx-amz-1",
            category: "食費",
            subCategory: "食料品",
            note: "Amazon注文(物理): サンプル天然水",
          },
        ],
      }),
    );

    expect(response.status).toBe(200);
    expect(resolveTransactionsBulkMock).toHaveBeenCalledWith([
      {
        mfId: "tx-amz-1",
        category: "食費",
        subCategory: "食料品",
        note: "Amazon注文(物理): サンプル天然水",
      },
      {
        mfId: "tx-amz-2",
        category: "教養・教育",
        subCategory: "書籍",
        note: "Amazon注文(デジタル): 実践ガイド",
      },
    ]);
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");
  });

  it("supports regex/any 振替 merchant rules, rejects invalid regex, and deletes user rules", async () => {
    resolveMerchantRuleMock.mockResolvedValue({
      id: 42,
      matchType: "regex",
      pattern: "^(?:振込\\*|ことら送金\\s+)user a$",
      txType: "any",
      category: "振替",
      subCategory: "カード返済・口座移動",
      priority: 1000,
      enabled: true,
      source: "user",
    });

    const regexRes = await POST(
      postResolve({
        mode: "merchant_rule",
        normalizedMerchant: "^(?:振込\\*|ことら送金\\s+)user a$",
        matchType: "regex",
        txType: "any",
        category: "振替",
        subCategory: "カード返済・口座移動",
      }),
    );
    expect(regexRes.status).toBe(200);
    expect(resolveMerchantRuleMock).toHaveBeenCalledWith({
      normalizedMerchant: "^(?:振込\\*|ことら送金\\s+)user a$",
      matchType: "regex",
      txType: "any",
      category: "振替",
      subCategory: "カード返済・口座移動",
    });

    const invalidRegexRes = await POST(
      postResolve({
        mode: "merchant_rule",
        normalizedMerchant: "[unclosed",
        matchType: "regex",
        txType: "any",
        category: "振替",
        subCategory: "その他振替",
      }),
    );
    expect(invalidRegexRes.status).toBe(400);

    deleteMerchantRuleMock.mockResolvedValue(true);
    const deleteRes = await POST(postResolve({ mode: "delete_rule", ruleId: 42 }));
    expect(deleteRes.status).toBe(200);
    expect(deleteMerchantRuleMock).toHaveBeenCalledWith(42);
  });
});

it("accepts the public HTTPS origin over a loopback hop and ignores forged forwarding headers", async () => {
  vi.stubEnv("MONEY_PUBLIC_HOST", "budget.example.com");
  const payload = {
    mode: "transaction",
    mfId: "tx-local",
    category: "食費",
    subCategory: "カフェ",
  };
  const headers = { host: "budget.example.com", origin: "https://budget.example.com" };
  expect((await POST(postResolve(payload, headers))).status).toBe(200);
  expect(
    (
      await POST(
        postResolve(payload, {
          ...headers,
          origin: "https://other.example.com",
          "x-forwarded-host": "other.example.com",
          "x-forwarded-proto": "https",
        }),
      )
    ).status,
  ).toBe(403);
  expect(resolveTransactionMock).toHaveBeenCalledTimes(1);
});
