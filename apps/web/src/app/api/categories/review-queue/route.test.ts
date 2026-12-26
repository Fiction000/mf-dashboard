import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CategoryReviewQueueResult } from "@mf-dashboard/db/queries/category-review";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getQueueMock =
  vi.fn<(options?: { groupId?: string }) => Promise<CategoryReviewQueueResult>>();

vi.mock("@mf-dashboard/db/queries/category-review", () => ({
  getCategoryReviewQueue: getQueueMock,
}));

const { GET } = await import("./route");

const sampleQueue: CategoryReviewQueueResult = {
  items: [
    {
      mfId: "tx-1",
      date: "2026-12-10",
      amount: 1200,
      type: "expense",
      description: "Review Cafe/iD",
      normalizedMerchant: "review cafe",
      accountName: "Card A",
      rawCategory: "未分類",
      rawSubCategory: "未分類",
      status: "needs_review",
      isOpaque: false,
      confidence: 0.74,
      topCandidates: [
        { category: "食費", subCategory: "カフェ", probability: 0.74 },
        { category: "食費", subCategory: "外食", probability: 0.2 },
      ],
      merchantTransactionCount: 2,
    },
    {
      mfId: "tx-2",
      date: "2026-12-09",
      amount: 3400,
      type: "expense",
      description: "AMAZON.CO.JP",
      normalizedMerchant: "amazon.co.jp",
      accountName: "Card A",
      rawCategory: "日用品",
      rawSubCategory: "日用品",
      status: "opaque",
      isOpaque: true,
      confidence: 1,
      topCandidates: [],
      merchantTransactionCount: 4,
    },
  ],
  counts: { all: 2, needs_review: 1, opaque: 1, abstained: 0 },
  taxonomy: {
    expense: [
      { category: "食費", subCategory: "カフェ" },
      { category: "教養・教育", subCategory: "書籍" },
    ],
    income: [{ category: "収入", subCategory: "給与" }],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/categories/review-queue", () => {
  it("returns all review queue items, counts, and taxonomy", async () => {
    getQueueMock.mockResolvedValue(sampleQueue);

    const response = await GET(
      new Request("http://localhost/api/categories/review-queue?groupId=group-a"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(getQueueMock).toHaveBeenCalledWith({ groupId: "group-a" });
    const body = (await response.json()) as CategoryReviewQueueResult;
    expect(body.items).toHaveLength(2);
    expect(body.counts.opaque).toBe(1);
    expect(body.items[0]?.topCandidates).toHaveLength(2);
  });

  it("filters items by status while keeping total counts", async () => {
    getQueueMock.mockResolvedValue(sampleQueue);

    const response = await GET(
      new Request("http://localhost/api/categories/review-queue?status=opaque"),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as CategoryReviewQueueResult;
    expect(body.items.map((i) => i.mfId)).toEqual(["tx-2"]);
    expect(body.counts.all).toBe(2);
  });

  it("returns 400 on invalid status filter", async () => {
    const response = await GET(
      new Request("http://localhost/api/categories/review-queue?status=unknown"),
    );

    expect(response.status).toBe(400);
    expect(getQueueMock).not.toHaveBeenCalled();
  });

  it("attaches Apple receipt hints to APPLE COM BILL items when cache is configured", async () => {
    const dir = mkdtempSync(join(tmpdir(), "apple-receipts-"));
    try {
      const cachePath = join(dir, "apple-receipts.json");
      writeFileSync(
        cachePath,
        JSON.stringify({
          schema_version: 1,
          updated_at: "2026-12-27T00:00:00Z",
          receipts: [
            {
              id: "r-1",
              date: "2026-12-09",
              total_yen: 480,
              items: [{ app: "radiko", plan: "エリアフリー", amount_yen: 480 }],
            },
          ],
        }),
      );
      vi.stubEnv("DEMO_MODE", "false");
      vi.stubEnv("APPLE_RECEIPTS_JSON_PATH", cachePath);
      getQueueMock.mockResolvedValue({
        ...sampleQueue,
        items: [
          {
            ...sampleQueue.items[1]!,
            mfId: "tx-apple",
            date: "2026-12-10",
            amount: 480,
            description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
            normalizedMerchant: "apple com bill",
          },
        ],
      });

      const response = await GET(new Request("http://localhost/api/categories/review-queue"));
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        items: Array<{
          mfId: string;
          appleHint?: { matched: boolean; recommendedCategory: string };
        }>;
      };
      expect(body.items[0]?.appleHint).toMatchObject({
        matched: true,
        recommendedCategory: "趣味・娯楽",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
