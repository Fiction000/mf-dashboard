import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TransactionTableClient } from "./transaction-table.client";
import type { Transaction } from "./types";

const routerRefreshMock = vi.fn<() => void>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefreshMock }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  routerRefreshMock.mockReset();
});

describe("TransactionTableClient 1-click transfer toggle", () => {
  const sampleTransactions: Transaction[] = [
    {
      id: 1,
      mfId: "tx-food-1",
      date: "2026-05-05",
      category: "食費",
      subCategory: "食料品",
      description: "スーパーA",
      amount: 10000,
      type: "expense",
      isTransfer: false,
      isExcludedFromCalculation: false,
      accountName: "銀行A",
    },
    {
      id: 2,
      mfId: "tx-rent-1",
      date: "2026-05-10",
      category: "住宅",
      subCategory: "家賃・地代",
      description: "振込*User B",
      amount: 100000,
      type: "expense",
      isTransfer: false,
      isExcludedFromCalculation: false,
      accountName: "銀行A",
    },
    {
      id: 3,
      mfId: "tx-card-repay-1",
      date: "2026-05-27",
      category: "振替",
      subCategory: "カード返済・口座移動",
      description: "口座振替 PayPayカード",
      amount: 40000,
      type: "expense",
      isTransfer: false,
      isExcludedFromCalculation: false,
      accountName: "銀行A",
    },
  ];

  it("toggles rent transfer between 住宅 and 振替 in 1 click and immediately updates KPI totals", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ mode: "transaction" }), { status: 200 })),
      );

    render(<TransactionTableClient transactions={sampleTransactions} allowEditing />);

    // Initial state: food (10,000) + rent (100,000) = 110,000; excluded transfer = 40,000 (1件)
    expect(screen.getByText(/振替カテゴリとして支出集計から除外/)).toBeTruthy();
    expect(screen.getByText(/（1件）/)).toBeTruthy();

    // 1-click switch rent (振込*User B) -> 振替 / 家族精算
    const toTransferButtons = screen.getAllByRole("button", {
      name: "振込*User B を振替に変更",
    });
    fireEvent.click(toTransferButtons[0]!);

    await waitFor(() => expect(screen.getByText(/（2件）/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "transaction",
          mfId: "tx-rent-1",
          category: "振替",
          subCategory: "家族精算",
        }),
      }),
    );

    // 1-click switch back -> 住宅 / 家賃・地代
    const toHousingButtons = screen.getAllByRole("button", {
      name: "振込*User B を住宅費に変更",
    });
    fireEvent.click(toHousingButtons[0]!);

    await waitFor(() => expect(screen.getByText(/（1件）/)).toBeTruthy());
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/categories/resolve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "transaction",
          mfId: "tx-rent-1",
          category: "住宅",
          subCategory: "家賃・地代",
        }),
      }),
    );
    expect(routerRefreshMock).toHaveBeenCalledTimes(2);
  });
});
