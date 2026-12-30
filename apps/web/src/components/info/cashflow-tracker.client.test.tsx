import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoCashflowData, type CashflowPageData } from "../../lib/money/cashflow";
import { CashflowTrackerClient } from "./cashflow-tracker.client";

const refreshMock = vi.fn<() => void>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CashflowTrackerClient", () => {
  it("renders summary KPI cards, safe status badge, and disables edit controls in demo mode", () => {
    const demo = createDemoCashflowData("2026-04-20");
    render(<CashflowTrackerClient initialData={demo} />);

    expect(screen.getByText("開始銀行残高")).toBeTruthy();
    expect(screen.getByText("予定収入合計")).toBeTruthy();
    expect(screen.getByText("予定引き落とし合計")).toBeTruthy();
    expect(screen.getByText("最低予測残高")).toBeTruthy();
    expect(screen.getByText("現金・電子マネー残高")).toBeTruthy();
    expect(screen.getByText(/安全（期間中の最低残高/)).toBeTruthy();
    expect(screen.getByText(/デモモード/)).toBeTruthy();

    expect(screen.getByRole("button", { name: /手動残高を更新/ }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(
      screen.getByRole("button", { name: /翌月テンプレート生成/ }).hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByRole("button", { name: /収入を追加/ }).hasAttribute("disabled")).toBe(true);
  });

  it("highlights negative projected balance rows and shows warning badge", () => {
    const base: CashflowPageData = {
      ...createDemoCashflowData("2026-04-20"),
      isDemo: false,
      readOnly: false,
      startingBalance: {
        ...createDemoCashflowData("2026-04-20").startingBalance,
        amount: 20000,
        manualBalance: 20000,
      },
      incomes: [],
      debits: [
        {
          id: "d-neg",
          key: "deb:d-neg",
          index: 0,
          name: "Large Bill",
          amount: 50000,
          date: "2026-04-25",
          status: "confirmed",
        },
      ],
    };

    const { container } = render(<CashflowTrackerClient initialData={base} />);
    expect(screen.getByText(/残高不足の警告/)).toBeTruthy();
    const negativeRows = container.querySelectorAll('tr[data-negative="true"]');
    expect(negativeRows).toHaveLength(1);
    expect(negativeRows[0]?.textContent).toContain("-30,000円");
  });

  it("submits template generation action to /api/money/cashflow/ and refreshes state", async () => {
    const initial: CashflowPageData = {
      ...createDemoCashflowData("2026-04-20"),
      isDemo: false,
      readOnly: false,
    };
    const fetchMock = vi.fn<() => Promise<Response>>(async () =>
      Response.json({
        data: initial,
        template: {
          targetMonth: "2026-05",
          incomes: [
            { id: "t1", name: "給与", amount: 280000, date: "2026-05-25", status: "estimated" },
          ],
          debits: [],
          skipped: [],
          prefilled: { familyCardHalf: 35000, saisonCardSpend: 21000 },
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<CashflowTrackerClient initialData={initial} />);
    fireEvent.click(screen.getByRole("button", { name: /翌月テンプレート生成/ }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("status").textContent).toContain("2026-05 のテンプレートを 1件 追加");
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });
});
