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
});
