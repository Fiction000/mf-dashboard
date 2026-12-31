import type {
  CategoryReviewQueueItem,
  CategoryTaxonomyByType,
} from "@mf-dashboard/db/queries/category-review";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CategoryReviewQueueClient } from "./category-review-queue.client";

const routerRefreshMock = vi.fn<() => void>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefreshMock }),
}));

const taxonomy: CategoryTaxonomyByType = {
  expense: [
    { category: "食費", subCategory: "カフェ" },
    { category: "食費", subCategory: "外食" },
    { category: "教養・教育", subCategory: "書籍" },
    { category: "日用品", subCategory: "日用品" },
  ],
  income: [
    { category: "収入", subCategory: "給与" },
    { category: "収入", subCategory: "その他入金" },
  ],
};

const baseItems: CategoryReviewQueueItem[] = [
  {
    mfId: "tx-cafe-1",
    date: "2026-12-10",
    amount: 780,
    type: "expense",
    description: "Roastery Alpha/iD",
    normalizedMerchant: "roastery alpha",
    accountName: "Card A",
    rawCategory: "未分類",
    rawSubCategory: "未分類",
    status: "needs_review",
    isOpaque: false,
    confidence: 0.76,
    topCandidates: [
      { category: "食費", subCategory: "カフェ", probability: 0.76 },
      { category: "食費", subCategory: "外食", probability: 0.19 },
    ],
    merchantTransactionCount: 2,
  },
  {
    mfId: "tx-cafe-2",
    date: "2026-12-05",
    amount: 640,
    type: "expense",
    description: "Roastery Alpha/NFC",
    normalizedMerchant: "roastery alpha",
    accountName: "Card A",
    rawCategory: "未分類",
    rawSubCategory: "未分類",
    status: "needs_review",
    isOpaque: false,
    confidence: 0.76,
    topCandidates: [
      { category: "食費", subCategory: "カフェ", probability: 0.76 },
      { category: "食費", subCategory: "外食", probability: 0.19 },
    ],
    merchantTransactionCount: 2,
  },
  {
    mfId: "tx-amazon-1",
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
    merchantTransactionCount: 1,
  },
  {
    mfId: "tx-abstained-1",
    date: "2026-12-08",
    amount: 5000,
    type: "expense",
    description: "振込 User A",
    normalizedMerchant: "振込 user a",
    accountName: "Bank A",
    rawCategory: "未分類",
    rawSubCategory: "未分類",
    status: "abstained",
    isOpaque: false,
    confidence: null,
    topCandidates: [],
    merchantTransactionCount: 1,
  },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  routerRefreshMock.mockReset();
});

describe("CategoryReviewQueueClient", () => {
  it("resolves a transaction in 1 click via an AI candidate pill and removes it immediately", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ mode: "transaction" }), { status: 200 }));

    render(<CategoryReviewQueueClient initialItems={[baseItems[0]!]} taxonomy={taxonomy} />);

    fireEvent.click(screen.getByRole("button", { name: /食費 \/ カフェ.*76%/ }));

    await waitFor(() => expect(screen.queryByText("Roastery Alpha/iD")).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "transaction",
          mfId: "tx-cafe-1",
          category: "食費",
          subCategory: "カフェ",
        }),
      }),
    );
    expect(routerRefreshMock).toHaveBeenCalledOnce();
    expect(
      screen.getByText("確認が必要な明細はありません。すべてのカテゴリが解決済みです。"),
    ).toBeTruthy();
  });

  it("promotes a merchant rule and removes all matching transactions for that merchant", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ mode: "merchant_rule" }), { status: 200 }));

    render(
      <CategoryReviewQueueClient
        initialItems={[baseItems[0]!, baseItems[1]!, baseItems[2]!]}
        taxonomy={taxonomy}
      />,
    );

    const ruleButtons = screen.getAllByRole("button", { name: "この加盟店を今後もルール化" });
    fireEvent.click(ruleButtons[0]!);

    await waitFor(() => {
      expect(screen.queryByText("Roastery Alpha/iD")).toBeNull();
      expect(screen.queryByText("Roastery Alpha/NFC")).toBeNull();
    });
    expect(screen.getByText("AMAZON.CO.JP")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "merchant_rule",
          normalizedMerchant: "roastery alpha",
          txType: "expense",
          category: "食費",
          subCategory: "カフェ",
        }),
      }),
    );
  });

  it("warns on opaque merchants, disables rule promotion by default, and allows per-transaction confirmation", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ mode: "transaction" }), { status: 200 }));

    render(<CategoryReviewQueueClient initialItems={[baseItems[2]!]} taxonomy={taxonomy} />);

    expect(screen.getByText(/不透明決済は購入品ごとにカテゴリが異なるため/)).toBeTruthy();
    const ruleButton = screen.getByRole<HTMLButtonElement>("button", {
      name: "この加盟店を今後もルール化",
    });
    expect(ruleButton.disabled).toBe(true);

    // Selecting custom category/subCategory and confirming single transaction
    fireEvent.change(screen.getByLabelText("AMAZON.CO.JP の大項目"), {
      target: { value: "教養・教育" },
    });
    fireEvent.click(screen.getByRole("button", { name: "この明細だけ確定" }));

    await waitFor(() => expect(screen.queryByText("AMAZON.CO.JP")).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "transaction",
          mfId: "tx-amazon-1",
          category: "教養・教育",
          subCategory: "書籍",
        }),
      }),
    );
  });

  it("filters by status tabs and shows error feedback without dropping the item on failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "db write error" }), { status: 500 }),
    );

    render(<CategoryReviewQueueClient initialItems={baseItems} taxonomy={taxonomy} />);

    fireEvent.click(screen.getByRole("tab", { name: /不透明決済/ }));
    expect(screen.getByText("AMAZON.CO.JP")).toBeTruthy();
    expect(screen.queryByText("Roastery Alpha/iD")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "この明細だけ確定" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("db write error"));
    expect(screen.getByText("AMAZON.CO.JP")).toBeTruthy();
  });

  it("renders empty state when there are no items", () => {
    render(<CategoryReviewQueueClient initialItems={[]} taxonomy={taxonomy} />);

    expect(
      screen.getByText("確認が必要な明細はありません。すべてのカテゴリが解決済みです。"),
    ).toBeTruthy();
  });

  it("shows matched Apple receipt hints with 1-click confirmation and bulk-resolves unmatched Apple bills", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ mode: "ok" }), { status: 200 })),
      );

    const appleItems: CategoryReviewQueueItem[] = [
      {
        mfId: "tx-apple-1",
        date: "2026-12-02",
        amount: 480,
        type: "expense",
        description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
        normalizedMerchant: "apple com bill",
        accountName: "Card A",
        rawCategory: "通信費",
        rawSubCategory: "その他通信費",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 3,
      },
      {
        mfId: "tx-apple-2",
        date: "2026-08-10",
        amount: 300,
        type: "expense",
        description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
        normalizedMerchant: "apple com bill",
        accountName: "Card A",
        rawCategory: "通信費",
        rawSubCategory: "その他通信費",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 3,
      },
      {
        mfId: "tx-apple-3",
        date: "2026-08-05",
        amount: 100,
        type: "expense",
        description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
        normalizedMerchant: "apple com bill",
        accountName: "Card A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 3,
      },
    ];

    render(
      <CategoryReviewQueueClient
        initialItems={appleItems}
        taxonomy={{
          ...taxonomy,
          expense: [
            ...taxonomy.expense,
            { category: "趣味・娯楽", subCategory: "映画・音楽・ゲーム" },
            { category: "デジタル", subCategory: "アプリ課金" },
          ],
        }}
        appleHints={{
          "tx-apple-1": {
            matched: true,
            receiptDate: "2026-12-02",
            dayDiff: 0,
            items: [{ app: "radiko", plan: "プレミアム", amountYen: 480 }],
            recommendedCategory: "趣味・娯楽",
            recommendedSubCategory: "映画・音楽・ゲーム",
          },
          "tx-apple-2": {
            matched: false,
            items: [],
            recommendedCategory: "デジタル",
            recommendedSubCategory: "アプリ課金",
          },
          "tx-apple-3": {
            matched: false,
            items: [],
            recommendedCategory: "デジタル",
            recommendedSubCategory: "アプリ課金",
          },
        }}
      />,
    );

    expect(screen.getByText("radiko")).toBeTruthy();
    expect(screen.getByText(/未突合 2件を一括分類/)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: /趣味・娯楽 \/ 映画・音楽・ゲーム で確定/ }),
    );
    await waitFor(() => expect(screen.queryByText("radiko")).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "transaction",
          mfId: "tx-apple-1",
          category: "趣味・娯楽",
          subCategory: "映画・音楽・ゲーム",
          note: "Apple領収書: radiko",
        }),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /未突合 2件を一括分類/ }));
    await waitFor(() =>
      expect(
        screen.getByText("確認が必要な明細はありません。すべてのカテゴリが解決済みです。"),
      ).toBeTruthy(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "bulk_transaction",
          mfIds: ["tx-apple-2", "tx-apple-3"],
          category: "デジタル",
          subCategory: "アプリ課金",
          note: "Apple領収書未突合のため一括フォールバック分類",
        }),
      }),
    );
  });

  it("offers 1-click transfer and housing quick actions on remittance items and manages transfer rules", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const rawBody = typeof init?.body === "string" ? init.body : "{}";
      const body = JSON.parse(rawBody) as { mode?: string };
      if (body.mode === "merchant_rule") {
        return new Response(
          JSON.stringify({
            mode: "merchant_rule",
            rule: {
              id: 99,
              matchType: "exact_normalized",
              pattern: "ことら送金 user b",
              txType: "any",
              category: "振替",
              subCategory: "家族精算",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ mode: body.mode ?? "ok" }), { status: 200 });
    });

    const transferItems: CategoryReviewQueueItem[] = [
      {
        mfId: "tx-transfer-rent",
        date: "2026-12-10",
        amount: 100000,
        type: "expense",
        description: "振込*User B",
        normalizedMerchant: "振込*user b",
        accountName: "Bank A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "abstained",
        isOpaque: false,
        confidence: null,
        topCandidates: [],
        merchantTransactionCount: 1,
      },
      {
        mfId: "tx-transfer-repay",
        date: "2026-12-09",
        amount: 45000,
        type: "expense",
        description: "口座振替 PayPayカード",
        normalizedMerchant: "口座振替 paypayカ-ド",
        accountName: "Bank A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "abstained",
        isOpaque: false,
        confidence: null,
        topCandidates: [],
        merchantTransactionCount: 1,
      },
    ];

    render(
      <CategoryReviewQueueClient
        initialItems={transferItems}
        taxonomy={{
          expense: [
            ...taxonomy.expense,
            { category: "住宅", subCategory: "家賃・地代" },
            { category: "振替", subCategory: "カード返済・口座移動" },
            { category: "振替", subCategory: "家族精算" },
            { category: "振替", subCategory: "その他振替" },
          ],
          income: [
            ...taxonomy.income,
            { category: "振替", subCategory: "カード返済・口座移動" },
            { category: "振替", subCategory: "家族精算" },
            { category: "振替", subCategory: "その他振替" },
          ],
        }}
      />,
    );

    // Confirm rent transfer as 住宅 / 家賃・地代 in 1 click
    const housingButtons = screen.getAllByRole("button", { name: /住宅 \/ 家賃・地代 で確定/ });
    fireEvent.click(housingButtons[0]!);
    await waitFor(() => expect(screen.queryByText("振込*User B")).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "transaction",
          mfId: "tx-transfer-rent",
          category: "住宅",
          subCategory: "家賃・地代",
        }),
      }),
    );

    // Confirm card repayment as 振替 / カード返済・口座移動 in 1 click
    fireEvent.click(screen.getByRole("button", { name: /振替 \/ カード返済・口座移動/ }));
    await waitFor(() => expect(screen.queryByText("口座振替 PayPayカード")).toBeNull());

    // Register a new 振替 rule via the rule management panel
    fireEvent.change(screen.getByLabelText(/対象明細パターン/), {
      target: { value: "ことら送金 User B" },
    });
    fireEvent.change(screen.getByLabelText("登録先中項目"), {
      target: { value: "家族精算" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ルールを追加" }));

    await waitFor(() => expect(screen.getByText("ことら送金 user b")).toBeTruthy());
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "merchant_rule",
          normalizedMerchant: "ことら送金 User B",
          matchType: "exact_normalized",
          txType: "any",
          category: "振替",
          subCategory: "家族精算",
        }),
      }),
    );

    // Delete the registered rule
    fireEvent.click(screen.getByRole("button", { name: "ルール「ことら送金 user b」を削除" }));
    await waitFor(() => expect(screen.queryByText("ことら送金 user b")).toBeNull());
  });

  it("shows matched Amazon order hints (total, digital, split) with 1-click accept and bulk high-confidence confirmation", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ mode: "ok" }), { status: 200 })),
      );

    const amazonItems: CategoryReviewQueueItem[] = [
      {
        mfId: "tx-amz-phys",
        date: "2026-12-10",
        amount: 1443,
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
        merchantTransactionCount: 3,
      },
      {
        mfId: "tx-amz-dig",
        date: "2026-12-11",
        amount: 500,
        type: "expense",
        description: "Amazon Market Place",
        normalizedMerchant: "amazon market place",
        accountName: "Card A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 1,
      },
      {
        mfId: "tx-amz-split",
        date: "2026-12-12",
        amount: 1362,
        type: "expense",
        description: "アマゾン",
        normalizedMerchant: "アマゾン",
        accountName: "Card A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 1,
      },
    ];

    render(
      <CategoryReviewQueueClient
        initialItems={amazonItems}
        taxonomy={{
          ...taxonomy,
          expense: [...taxonomy.expense, { category: "食費", subCategory: "食料品" }],
        }}
        amazonHints={{
          "tx-amz-phys": {
            matched: true,
            orderDate: "2026-12-08",
            dayDiff: 2,
            kind: "physical",
            matchType: "total",
            confidence: "high",
            orderTotalAmount: 1443,
            orderItemCount: 1,
            items: ["サンプル天然水 ラベルレス 2L×9本"],
            recommendedCategory: "食費",
            recommendedSubCategory: "食料品",
            categoryMatchedByRule: true,
          },
          "tx-amz-dig": {
            matched: true,
            orderDate: "2026-12-11",
            dayDiff: 0,
            kind: "digital",
            matchType: "total",
            confidence: "high",
            orderTotalAmount: 500,
            orderItemCount: 1,
            items: ["実践 TypeScript 入門 (Kindle版)"],
            recommendedCategory: "教養・教育",
            recommendedSubCategory: "書籍",
            categoryMatchedByRule: true,
          },
          "tx-amz-split": {
            matched: true,
            orderDate: "2026-12-09",
            dayDiff: 3,
            kind: "physical",
            matchType: "item_split",
            confidence: "medium",
            orderTotalAmount: 2916,
            orderItemCount: 2,
            items: ["サンプル ペーパータオル 6ロール"],
            recommendedCategory: "日用品",
            recommendedSubCategory: "日用品",
            categoryMatchedByRule: true,
          },
        }}
      />,
    );

    expect(screen.getByText("サンプル天然水 ラベルレス 2L×9本")).toBeTruthy();
    expect(screen.getByText("実践 TypeScript 入門 (Kindle版)")).toBeTruthy();
    expect(screen.getByText("サンプル ペーパータオル 6ロール")).toBeTruthy();
    expect(screen.getByText(/注文合計 2,916円（全2点中の商品単価一致）/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /高信頼 2件を一括確定/ })).toBeTruthy();

    // 1-click accept on split-charge Amazon item
    fireEvent.click(screen.getByRole("button", { name: /日用品 \/ 日用品 で確定/ }));
    await waitFor(() => expect(screen.queryByText("サンプル ペーパータオル 6ロール")).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "transaction",
          mfId: "tx-amz-split",
          category: "日用品",
          subCategory: "日用品",
          note: "Amazon注文(物理・分割): サンプル ペーパータオル 6ロール",
        }),
      }),
    );

    // Bulk confirm remaining 2 high-confidence total matches
    fireEvent.click(screen.getByRole("button", { name: /高信頼 2件を一括確定/ }));
    await waitFor(() =>
      expect(
        screen.getByText("確認が必要な明細はありません。すべてのカテゴリが解決済みです。"),
      ).toBeTruthy(),
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "bulk_overrides",
          entries: [
            {
              mfId: "tx-amz-phys",
              category: "食費",
              subCategory: "食料品",
              note: "Amazon注文(物理): サンプル天然水 ラベルレス 2L×9本",
            },
            {
              mfId: "tx-amz-dig",
              category: "教養・教育",
              subCategory: "書籍",
              note: "Amazon注文(デジタル): 実践 TypeScript 入門 (Kindle版)",
            },
          ],
        }),
      }),
    );
  });
});
