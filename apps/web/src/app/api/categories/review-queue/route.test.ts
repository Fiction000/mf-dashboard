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

  it("attaches Amazon order hints (total and split) when AMAZON_ORDERS_JSON_PATH is configured", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amazon-orders-"));
    try {
      const cachePath = join(dir, "amazon-orders.json");
      writeFileSync(
        cachePath,
        JSON.stringify({
          schema_version: 1,
          updated_at: "2026-12-15T00:00:00Z",
          orders: [
            {
              dedupeKey: "11111111111111111111111111111111",
              orderDate: "2026-12-08",
              totalAmount: 2916,
              itemAmounts: [1362, 1554],
              items: ["スコッティ ペーパータオル 6ロール", "サントリー 天然水 2L×9本"],
              kind: "physical",
            },
            {
              dedupeKey: "22222222222222222222222222222222",
              orderDate: "2026-12-09",
              totalAmount: 500,
              itemAmounts: [500],
              items: ["実践 TypeScript 入門 (Kindle版)"],
              kind: "digital",
            },
          ],
        }),
      );
      vi.stubEnv("DEMO_MODE", "false");
      vi.stubEnv("AMAZON_ORDERS_JSON_PATH", cachePath);
      getQueueMock.mockResolvedValue({
        ...sampleQueue,
        items: [
          {
            ...sampleQueue.items[1]!,
            mfId: "tx-amazon-split",
            date: "2026-12-10",
            amount: 1362,
            description: "AMAZON.CO.JP",
          },
          {
            ...sampleQueue.items[1]!,
            mfId: "tx-amazon-digital",
            date: "2026-12-09",
            amount: 500,
            description: "Amazon Market Place",
          },
        ],
      });

      const response = await GET(new Request("http://localhost/api/categories/review-queue"));
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        items: Array<{
          mfId: string;
          amazonHint?: {
            matched: boolean;
            kind?: string;
            matchType?: string;
            recommendedCategory: string;
            recommendedSubCategory: string;
            items: string[];
          };
        }>;
      };
      expect(body.items[0]?.amazonHint).toMatchObject({
        matched: true,
        kind: "physical",
        matchType: "item_split",
        recommendedCategory: "日用品",
        recommendedSubCategory: "日用品",
        items: ["スコッティ ペーパータオル 6ロール"],
      });
      expect(body.items[1]?.amazonHint).toMatchObject({
        matched: true,
        kind: "digital",
        matchType: "total",
        recommendedCategory: "教養・教育",
        recommendedSubCategory: "書籍",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("degrades gracefully when AMAZON_ORDERS_JSON_PATH is missing and uses synthetic fixtures in DEMO_MODE", async () => {
    vi.stubEnv("DEMO_MODE", "false");
    vi.stubEnv("AMAZON_ORDERS_JSON_PATH", "/nonexistent/amazon-orders.json");
    getQueueMock.mockResolvedValue({
      ...sampleQueue,
      items: [
        {
          ...sampleQueue.items[1]!,
          mfId: "tx-amazon-missing",
          date: "2026-12-09",
          amount: 1443,
          description: "AMAZON.CO.JP",
        },
      ],
    });

    const missingRes = await GET(new Request("http://localhost/api/categories/review-queue"));
    expect(missingRes.status).toBe(200);
    const missingBody = (await missingRes.json()) as {
      items: Array<{ mfId: string; amazonHint?: unknown }>;
    };
    expect(missingBody.items[0]?.amazonHint).toBeUndefined();

    vi.stubEnv("DEMO_MODE", "true");
    const demoRes = await GET(new Request("http://localhost/api/categories/review-queue"));
    expect(demoRes.status).toBe(200);
    const demoBody = (await demoRes.json()) as {
      items: Array<{
        mfId: string;
        amazonHint?: { matched: boolean; recommendedCategory: string };
      }>;
    };
    expect(demoBody.items[0]?.amazonHint).toMatchObject({
      matched: true,
      recommendedCategory: "食費",
    });
  });
});
