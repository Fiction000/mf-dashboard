import { describe, expect, it } from "vitest";
import {
  APPLE_FALLBACK_CATEGORY,
  isAppleBillDescription,
  matchAppleReceipt,
  parseAppleReceiptEmail,
  recommendAppleCategory,
  type AppleReceipt,
} from "./apple-receipts";

const classicSingleHtml = `
<html><body>
<div>領収書</div>
<div>APPLE ACCOUNT</div><div>user-a@example.com</div>
<div>請求先</div><div>Card .... 0000</div><div>User A</div><div>100-0001</div>
<div>日付</div><div>2025年12月2日</div>
<div>ご注文番号</div><div>MML5K2H5T5</div>
<div>書類番号</div><div>702227824691</div>
<div>App Store</div>
<div>Sample Utility Pro</div>
<div>月額プラン</div>
<div>アプリ内購入</div>
<div>DeviceA</div>
<div>問題を報告する</div><div>¥1,200</div>
<div>合計</div><div>¥1,200</div>
<div>Copyright © 2025 iTunes K.K.</div>
<div>領収書</div>
<div>App Store</div>
<div>Sample Utility Pro</div>
<div>問題を報告する</div><div>¥1,200</div>
<div>合計</div><div>¥1,200</div>
</body></html>
`;

const classicCombinedHtml = `
<html><body>
<div>領収書</div>
<div>日付</div><div>2025年11月19日</div>
<div>ご注文番号</div><div>MML5K2H5T6</div>
<div>書類番号</div><div>702227824692</div>
<div>App Store</div>
<div>Notion Workspace</div>
<div>Plus Plan</div>
<div>アプリ内購入</div>
<div>問題を報告する</div><div>¥1,500</div>
<div>JCT（</div><div>10%</div><div>）を含む</div><div>¥136</div>
<div>App Store</div>
<div>Readwise Reader</div>
<div>Monthly</div>
<div>アプリ内購入</div>
<div>問題を報告する</div><div>¥980</div>
<div>JCT（</div><div>10%</div><div>）を含む</div><div>¥89</div>
<div>小計</div><div>¥2,255</div>
<div>JCT10%課税</div><div>¥225</div>
<div>合計</div><div>¥2,480</div>
</body></html>
`;

const modernSubscriptionHtml = `
<html><body>
<div>領収書</div>
<div>2025年11月30日</div>
<div>注文番号：</div><div>ORD003</div>
<div>書類：</div><div>DOC003</div>
<div>Apple Account：</div><div>user-a@example.com</div>
<div>radiko</div>
<div>radikoサービスアプリ内課金一覧</div>
<div>ラジコプレミアム エリアフリープラン（月額）</div>
<div>更新日：2025年12月20日</div>
<div>¥480</div>
<div>請求とお支払い</div>
<div>User A様</div>
<div>小計</div><div>¥480</div>
<div>Visa •••• 0000 (Apple Pay)</div><div>¥480</div>
</body></html>
`;

describe("parseAppleReceiptEmail", () => {
  it("parses classic single-item receipts and ignores the duplicate mobile copy and PII", () => {
    const parsed = parseAppleReceiptEmail(classicSingleHtml, "msg-1");
    expect(parsed).toEqual({
      id: "msg-1",
      date: "2025-12-02",
      total_yen: 1200,
      items: [{ app: "Sample Utility Pro", plan: "月額プラン", amount_yen: 1200 }],
    });
    expect(JSON.stringify(parsed)).not.toContain("user-a@example.com");
    expect(JSON.stringify(parsed)).not.toContain("MML5K2H5T5");
    expect(JSON.stringify(parsed)).not.toContain("702227824691");
  });

  it("parses combined multi-item receipts with tax-inclusive total", () => {
    const parsed = parseAppleReceiptEmail(classicCombinedHtml, "msg-2");
    expect(parsed).toEqual({
      id: "msg-2",
      date: "2025-11-19",
      total_yen: 2480,
      items: [
        { app: "Notion Workspace", plan: "Plus Plan", amount_yen: 1500 },
        { app: "Readwise Reader", plan: "Monthly", amount_yen: 980 },
      ],
    });
  });

  it("parses modern subscription receipts", () => {
    const parsed = parseAppleReceiptEmail(modernSubscriptionHtml, "msg-3");
    expect(parsed).toEqual({
      id: "msg-3",
      date: "2025-11-30",
      total_yen: 480,
      items: [
        {
          app: "radiko",
          plan: "ラジコプレミアム エリアフリープラン（月額）",
          amount_yen: 480,
        },
      ],
    });
  });
});

describe("matchAppleReceipt and recommendAppleCategory", () => {
  const receipts: AppleReceipt[] = [
    {
      id: "r1",
      date: "2025-11-30",
      total_yen: 480,
      items: [{ app: "radiko", plan: "エリアフリー", amount_yen: 480 }],
    },
    {
      id: "r2",
      date: "2025-12-01",
      total_yen: 1500,
      items: [{ app: "Goodnotes", plan: "年額", amount_yen: 1500 }],
    },
    {
      id: "r3",
      date: "2025-12-10",
      total_yen: 2480,
      items: [
        { app: "Notion", amount_yen: 1500 },
        { app: "Readwise", amount_yen: 980 },
      ],
    },
  ];

  it("recognizes full-width and ASCII Apple bill descriptions", () => {
    expect(isAppleBillDescription("ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ")).toBe(true);
    expect(isAppleBillDescription("APPLE COM BILL")).toBe(true);
    expect(isAppleBillDescription("アップルサービス")).toBe(true);
    expect(isAppleBillDescription("AMAZON.CO.JP")).toBe(false);
  });

  it("matches MF and PayPay APPLE COM BILL rows within ±3 days and exact amount", () => {
    // PayPay same-day match
    const paypayMatch = matchAppleReceipt(
      { date: "2025-11-30", amount: 480, description: "APPLE COM BILL" },
      receipts,
    );
    expect(paypayMatch).toEqual({
      matched: true,
      receiptDate: "2025-11-30",
      dayDiff: 0,
      items: [{ app: "radiko", plan: "エリアフリー", amountYen: 480 }],
      recommendedCategory: "趣味・娯楽",
      recommendedSubCategory: "映画・音楽・ゲーム",
    });

    // MF +3 day boundary match
    const boundaryMatch = matchAppleReceipt(
      { date: "2025-12-04", amount: 1500, description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ" },
      receipts,
    );
    expect(boundaryMatch).toMatchObject({
      matched: true,
      receiptDate: "2025-12-01",
      dayDiff: 3,
      recommendedCategory: "通信費",
      recommendedSubCategory: "情報サービス",
    });

    // +4 days is outside ±3 day window -> unmatched fallback
    const outsideWindow = matchAppleReceipt(
      { date: "2025-12-05", amount: 1500, description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ" },
      receipts,
    );
    expect(outsideWindow).toEqual({
      matched: false,
      items: [],
      recommendedCategory: APPLE_FALLBACK_CATEGORY.category,
      recommendedSubCategory: APPLE_FALLBACK_CATEGORY.subCategory,
    });
  });

  it("returns null for non-Apple merchants and recommends fallback for unknown apps", () => {
    expect(
      matchAppleReceipt({ date: "2025-12-01", amount: 1500, description: "LOCAL CAFE" }, receipts),
    ).toBeNull();
    expect(recommendAppleCategory([{ app: "Mystery App X" }])).toEqual(APPLE_FALLBACK_CATEGORY);
  });
});
