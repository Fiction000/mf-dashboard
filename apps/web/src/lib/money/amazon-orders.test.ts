import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AMAZON_DIGITAL_FALLBACK_CATEGORY,
  AMAZON_FALLBACK_CATEGORY,
  amazonOrderSchema,
  amazonOrdersCacheSchema,
  getDemoAmazonOrders,
  isAmazonTransactionDescription,
  matchAmazonOrder,
  recommendAmazonCategory,
  type AmazonOrder,
} from "./amazon-orders";
import {
  hashAmazonDedupeKey,
  parseAmazonOrderEmail,
  writeAmazonOrdersCacheAtomic,
} from "./amazon-orders-parser";

const physicalSingleHtml = `
<html><body>
<div>User A様、ご注文ありがとうございます。</div>
<div>注文番号 249-0000001-0000001</div>
<div>お届け先</div>
<div>User A</div>
<div>〒100-0001</div>
<div>東京都千代田区千代田1-1-1</div>
<div>090-0000-0000</div>
<div>user-a@example.com</div>
<div>お支払い方法</div>
<div>Visa 末尾 0000</div>
<div>お届け予定日: 2026年12月12日</div>
<table>
  <tr><td><a>サントリー 天然水 ラベルレス 2L×9本</a></td></tr>
  <tr><td>数量: 1</td></tr>
  <tr><td>1443 JPY</td></tr>
</table>
<div>商品の小計: 1443 JPY</div>
<div>配送料・手数料: 0 JPY</div>
<div>合計</div>
<div>1443 JPY</div>
<div>このEメールアドレスは配信専用です。</div>
</body></html>
`;

const physicalMultiSplitHtml = `
<html><body>
<div>注文番号: 503-0000002-0000002</div>
<div>お届け先: User B 〒150-0001 東京都渋谷区神宮前1-2-3 080-0000-0000</div>
<div>スコッティ ファイン 洗って使えるペーパータオル 6ロール</div>
<div>数量: 1</div>
<div>1362 JPY</div>
<div>伊藤園 おーいお茶 緑茶 525ml×24本</div>
<div>数量: 1</div>
<div>1554 JPY</div>
<div>小計 2916 JPY</div>
<div>配送料 0 JPY</div>
<div>合計</div>
<div>2916 JPY</div>
</body></html>
`;

const physicalQuantityTwoText = `
注文番号 250-0000003-0000003
お届け先
User A
〒100-0001 東京都千代田区千代田1-1-1

単三アルカリ乾電池 20本パック
数量: 2
1362 JPY

合計
2724 JPY
`;

const digitalKindleHtml = `
<html><body>
<div>Amazon.co.jpをご利用いただき、ありがとうございます。</div>
<div>User A様</div>
<div>注文番号: D01-0000004-0000004</div>
<div>注文日: 2026年12月12日</div>
<div>ご注文内容:</div>
<div>実践 TypeScript ガイド (Kindle版)</div>
<div>販売: Amazon Services International LLC</div>
<div>価格: ￥ 500</div>
<div>小計: ￥ 500</div>
<div>消費税: ￥ 45</div>
<div>注文合計: ￥ 500</div>
</body></html>
`;

describe("parseAmazonOrderEmail", () => {
  it("parses physical JPY single-item HTML emails and strips all PII", () => {
    const parsed = parseAmazonOrderEmail({
      threadId: "thread-phys-1",
      from: "Amazon.co.jp <auto-confirm@amazon.co.jp>",
      subject: "注文済み: 「サントリー 天然水 ラベルレス 2L×9本」",
      body: physicalSingleHtml,
      fallbackDate: "2026-12-10T03:00:00Z",
    });

    expect(parsed).toEqual({
      dedupeKey: hashAmazonDedupeKey("order", "249-0000001-0000001"),
      orderDate: "2026-12-10",
      totalAmount: 1443,
      itemAmounts: [1443],
      items: ["サントリー 天然水 ラベルレス 2L×9本"],
      kind: "physical",
    });

    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain("User A");
    expect(serialized).not.toContain("100-0001");
    expect(serialized).not.toContain("千代田区");
    expect(serialized).not.toContain("090-0000-0000");
    expect(serialized).not.toContain("user-a@example.com");
    expect(serialized).not.toContain("249-0000001-0000001");
    expect(serialized).not.toContain("Visa");
  });

  it("parses multi-item physical emails with separate itemAmounts and avoids duplicating truncated subject titles", () => {
    const parsed = parseAmazonOrderEmail({
      threadId: "thread-phys-2",
      from: "auto-confirm@amazon.co.jp",
      subject: "注文済み: 「スコッティ ファイン...」ほか1点",
      body: physicalMultiSplitHtml,
      fallbackDate: "2026-12-11T16:30:00Z", // 2026-12-12 01:30 JST
    });

    expect(parsed).toEqual({
      dedupeKey: hashAmazonDedupeKey("order", "503-0000002-0000002"),
      orderDate: "2026-12-12",
      totalAmount: 2916,
      itemAmounts: [1362, 1554],
      items: [
        "スコッティ ファイン 洗って使えるペーパータオル 6ロール",
        "伊藤園 おーいお茶 緑茶 525ml×24本",
      ],
      kind: "physical",
    });
    expect(JSON.stringify(parsed)).not.toContain("渋谷区");
    expect(JSON.stringify(parsed)).not.toContain("User B");
  });

  it("parses physical orders with quantity > 1 (unit price 1362 JPY, total 2724 JPY)", () => {
    const parsed = parseAmazonOrderEmail({
      threadId: "thread-phys-3",
      from: "auto-confirm@amazon.co.jp",
      subject: "注文済み: 「単三アルカリ乾電池 20本パック」",
      body: physicalQuantityTwoText,
      fallbackDate: "2026-12-13",
    });

    expect(parsed).toEqual({
      dedupeKey: hashAmazonDedupeKey("order", "250-0000003-0000003"),
      orderDate: "2026-12-13",
      totalAmount: 2724,
      itemAmounts: [1362],
      items: ["単三アルカリ乾電池 20本パック"],
      kind: "physical",
    });
  });

  it("parses digital ￥ order emails and ignores tax/subtotal fee lines", () => {
    const parsed = parseAmazonOrderEmail({
      threadId: "thread-dig-1",
      from: "Amazon.co.jp <digital-no-reply@amazon.co.jp>",
      subject: "Amazon.co.jpでのご注文: 実践 TypeScript ガイド (Kindle版)",
      body: digitalKindleHtml,
      fallbackDate: "2026-12-12T05:00:00Z",
    });

    expect(parsed).toEqual({
      dedupeKey: hashAmazonDedupeKey("order", "D01-0000004-0000004"),
      orderDate: "2026-12-12",
      totalAmount: 500,
      itemAmounts: [500],
      items: ["実践 TypeScript ガイド (Kindle版)"],
      kind: "digital",
    });
    expect(JSON.stringify(parsed)).not.toContain("D01-0000004-0000004");
    expect(JSON.stringify(parsed)).not.toContain("User A");
  });

  it("falls back to subject title and hashed thread ID when body only has total", () => {
    const parsed = parseAmazonOrderEmail({
      threadId: "thread-minimal-1",
      from: "auto-confirm@amazon.co.jp",
      subject: "注文済み: 「サンプル珈琲豆 500g」",
      body: "合計: 1,980 JPY",
      fallbackDate: "2026-12-14",
    });

    expect(parsed).toEqual({
      dedupeKey: hashAmazonDedupeKey("thread", "thread-minimal-1"),
      orderDate: "2026-12-14",
      totalAmount: 1980,
      itemAmounts: [1980],
      items: ["サンプル珈琲豆 500g"],
      kind: "physical",
    });
  });

  it("ignores cancellation, refund, and delivery notification emails", () => {
    expect(
      parseAmazonOrderEmail({
        threadId: "thread-cancel",
        from: "auto-confirm@amazon.co.jp",
        subject: "キャンセル済み: 「サンプル商品」",
        body: "合計 1443 JPY",
        fallbackDate: "2026-12-14",
      }),
    ).toBeNull();

    expect(
      parseAmazonOrderEmail({
        threadId: "thread-shipped",
        from: "auto-confirm@amazon.co.jp",
        subject: "発送済み: 「サンプル商品」",
        body: "合計 1443 JPY",
        fallbackDate: "2026-12-14",
      }),
    ).toBeNull();
  });
});

describe("amazonOrdersCacheSchema and writeAmazonOrdersCacheAtomic", () => {
  it("rejects unknown PII properties via strict Zod schema", () => {
    const withPii = {
      dedupeKey: hashAmazonDedupeKey("order", "249-0000001-0000001"),
      orderDate: "2026-12-10",
      totalAmount: 1443,
      itemAmounts: [1443],
      items: ["サンプル天然水"],
      kind: "physical",
      recipientName: "User A",
      deliveryAddress: "Tokyo",
    };

    expect(amazonOrderSchema.safeParse(withPii).success).toBe(false);
    expect(
      amazonOrdersCacheSchema.safeParse({
        schema_version: 1,
        updated_at: "2026-12-15T00:00:00Z",
        orders: [withPii],
      }).success,
    ).toBe(false);
  });

  it("atomically writes valid JSON with 0600 permissions", () => {
    const dir = mkdtempSync(join(tmpdir(), "amazon-orders-atomic-"));
    try {
      const outPath = join(dir, "nested", "amazon-orders.json");
      const demoOrders = getDemoAmazonOrders();
      const written = writeAmazonOrdersCacheAtomic(outPath, demoOrders);

      expect(written.orders).toHaveLength(demoOrders.length);
      const raw = JSON.parse(readFileSync(outPath, "utf8")) as unknown;
      expect(amazonOrdersCacheSchema.safeParse(raw).success).toBe(true);

      const mode = statSync(outPath).mode & 0o777;
      expect(mode).toBe(0o600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("isAmazonTransactionDescription, recommendAmazonCategory, and matchAmazonOrder", () => {
  const orders: AmazonOrder[] = [
    {
      dedupeKey: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      orderDate: "2026-12-08",
      totalAmount: 1443,
      itemAmounts: [1443],
      items: ["サントリー 天然水 ラベルレス 2L×9本"],
      kind: "physical",
    },
    {
      dedupeKey: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      orderDate: "2026-12-09",
      totalAmount: 2916,
      itemAmounts: [1362, 1554],
      items: [
        "スコッティ ファイン 洗って使えるペーパータオル 6ロール",
        "伊藤園 おーいお茶 緑茶 525ml×24本",
      ],
      kind: "physical",
    },
    {
      dedupeKey: "cccccccccccccccccccccccccccccccc",
      orderDate: "2026-12-10",
      totalAmount: 500,
      itemAmounts: [500],
      items: ["実践 TypeScript 入門 (Kindle版)"],
      kind: "digital",
    },
    {
      dedupeKey: "dddddddddddddddddddddddddddddddd",
      orderDate: "2026-12-10",
      totalAmount: 1362,
      itemAmounts: [1362],
      items: ["Anker USB-C 充電ケーブル"],
      kind: "physical",
    },
  ];

  it("identifies Amazon-family transaction descriptions and excludes Amazon Pay / unrelated merchants", () => {
    expect(isAmazonTransactionDescription("AMAZON.CO.JP")).toBe(true);
    expect(isAmazonTransactionDescription("ＡＭＡＺＯＮ．ＣＯ．ＪＰ")).toBe(true);
    expect(isAmazonTransactionDescription("Amazon Market Place")).toBe(true);
    expect(isAmazonTransactionDescription("AMZN MKTP JP")).toBe(true);
    expect(isAmazonTransactionDescription("アマゾンジャパン")).toBe(true);
    expect(isAmazonTransactionDescription("KINDLE SVCS")).toBe(true);
    expect(isAmazonTransactionDescription("AMAZON PAY*SHOP A")).toBe(false);
    expect(isAmazonTransactionDescription("APPLE COM BILL")).toBe(false);
  });

  it("recommends categories mapped onto the existing taxonomy from item titles", () => {
    expect(recommendAmazonCategory(["サントリー 天然水 2L×9本"], "physical")).toEqual({
      category: "食費",
      subCategory: "食料品",
      matchedByRule: true,
    });
    expect(recommendAmazonCategory(["スコッティ ペーパータオル 6ロール"], "physical")).toEqual({
      category: "日用品",
      subCategory: "日用品",
      matchedByRule: true,
    });
    expect(recommendAmazonCategory(["実践 TypeScript 入門 (Kindle版)"], "digital")).toEqual({
      category: "教養・教育",
      subCategory: "書籍",
      matchedByRule: true,
    });
    expect(recommendAmazonCategory(["Anker USB-C 充電器"], "physical")).toEqual({
      category: "特別な支出",
      subCategory: "家具・家電",
      matchedByRule: true,
    });
    expect(recommendAmazonCategory(["謎の雑貨アイテム"], "physical")).toEqual({
      ...AMAZON_FALLBACK_CATEGORY,
      matchedByRule: false,
    });
    expect(recommendAmazonCategory(["タイトルのみの電子作品"], "digital")).toEqual({
      ...AMAZON_DIGITAL_FALLBACK_CATEGORY,
      matchedByRule: false,
    });
  });

  it("prioritizes exact totalAmount match over itemAmounts split match", () => {
    // 1362 matches both order d (totalAmount: 1362) and order b (itemAmounts: [1362, 1554])
    const hint = matchAmazonOrder(
      { date: "2026-12-10", amount: 1362, description: "AMAZON.CO.JP" },
      orders,
    );
    expect(hint).toMatchObject({
      matched: true,
      orderDate: "2026-12-10",
      dayDiff: 0,
      kind: "physical",
      matchType: "total",
      confidence: "high",
      items: ["Anker USB-C 充電ケーブル"],
      recommendedCategory: "特別な支出",
      recommendedSubCategory: "家具・家電",
    });
  });

  it("matches split credit-card charges via itemAmounts and selects the matching item title", () => {
    const splitHint = matchAmazonOrder(
      { date: "2026-12-11", amount: 1554, description: "Amazon Market Place" },
      orders,
    );
    expect(splitHint).toEqual({
      matched: true,
      orderDate: "2026-12-09",
      dayDiff: 2,
      kind: "physical",
      matchType: "item_split",
      confidence: "medium",
      orderTotalAmount: 2916,
      orderItemCount: 2,
      items: ["伊藤園 おーいお茶 緑茶 525ml×24本"],
      recommendedCategory: "食費",
      recommendedSubCategory: "食料品",
      categoryMatchedByRule: true,
    });
  });

  it("respects the ±5 day window boundary (+5 matched, +6 unmatched)", () => {
    const onBoundary = matchAmazonOrder(
      { date: "2026-12-13", amount: 1443, description: "AMAZON.CO.JP" },
      orders,
    );
    expect(onBoundary).toMatchObject({
      matched: true,
      orderDate: "2026-12-08",
      dayDiff: 5,
      matchType: "total",
      confidence: "high",
      recommendedCategory: "食費",
      recommendedSubCategory: "食料品",
    });

    const outsideBoundary = matchAmazonOrder(
      { date: "2026-12-14", amount: 1443, description: "AMAZON.CO.JP" },
      orders,
    );
    expect(outsideBoundary).toEqual({
      matched: false,
      items: [],
      recommendedCategory: AMAZON_FALLBACK_CATEGORY.category,
      recommendedSubCategory: AMAZON_FALLBACK_CATEGORY.subCategory,
      categoryMatchedByRule: false,
    });
  });

  it("degrades gracefully by returning null when no cached orders exist or for non-Amazon descriptions", () => {
    expect(
      matchAmazonOrder({ date: "2026-12-10", amount: 1443, description: "AMAZON.CO.JP" }, []),
    ).toBeNull();
    expect(
      matchAmazonOrder({ date: "2026-12-10", amount: 1443, description: "LOCAL CAFE" }, orders),
    ).toBeNull();
  });
});
