import type { Browser, Locator, Page } from "playwright";
import { afterAll, describe, expect, test, vi } from "vitest";
import { launchCrawlerChromium } from "../browser/launch.js";
import {
  buildMonthRange,
  extractCashFlowFromPage,
  isExactEmptyCashFlowNotice,
  isSupportedCashFlowAmount,
  parseDetailRow,
  resolveCashFlowDate,
  resolveCashFlowPeriod,
  scrapeCashFlowHistory,
  extractCashFlowWithReread,
  verifyCashFlowRowsComplete,
} from "./cash-flow-history.js";

describe("buildMonthRange", () => {
  test.each([
    ["2023-01", { from: "2023/01/01", to: "2023/01/31" }],
    ["2023-02", { from: "2023/02/01", to: "2023/02/28" }],
    ["2024-02", { from: "2024/02/01", to: "2024/02/29" }],
    ["2023-04", { from: "2023/04/01", to: "2023/04/30" }],
    ["2023-12", { from: "2023/12/01", to: "2023/12/31" }],
  ])("%s の月初/月末範囲を返す", (month, expected) => {
    expect(buildMonthRange(month)).toEqual(expected);
  });
});

describe("resolveCashFlowPeriod", () => {
  test("月跨ぎの表示範囲を保持する", () => {
    expect(resolveCashFlowPeriod("2026/7/26 - 2026/8/25", "2026-08")).toEqual({
      periodStart: "2026-07-26",
      periodEnd: "2026-08-25",
    });
  });

  test("表示範囲がなければ対象月の月初月末を使う", () => {
    expect(resolveCashFlowPeriod("2026年8月", "2026-08")).toEqual({
      periodStart: "2026-08-01",
      periodEnd: "2026-08-31",
    });
  });
});

describe("resolveCashFlowDate", () => {
  const period = { periodStart: "2026-12-26", periodEnd: "2027-01-25" };

  test.each([
    ["12/31", "2026-12-31"],
    ["01/01", "2027-01-01"],
  ])("年跨ぎ期間の %s を %s として解釈する", (dateText, expected) => {
    expect(resolveCashFlowDate(dateText, 2027, period)).toBe(expected);
  });
});

describe("isSupportedCashFlowAmount", () => {
  test.each(["0", "1,000", "-1,000", "¥1,000円", "▲ 1,000", "-1,000\n(振替)"])(
    "%j を対応する金額形式として受け入れる",
    (value) => {
      expect(isSupportedCashFlowAmount(value)).toBe(true);
    },
  );

  test.each(["", "--", "取得中", "1,23", "1.5", "取得中(振替)"])(
    "%j を月次置換可能な金額として扱わない",
    (value) => {
      expect(isSupportedCashFlowAmount(value)).toBe(false);
    },
  );
});

function createDetailTableLocator(hasEmptyNotice: boolean, count = 1): Locator {
  let detailTable: Locator;
  detailTable = {
    count: vi.fn<() => Promise<number>>().mockResolvedValue(count),
    first: vi.fn<() => Locator>(() => detailTable),
    waitFor: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    evaluate: vi.fn<() => Promise<boolean>>().mockResolvedValue(hasEmptyNotice),
  } as unknown as Locator;
  return detailTable;
}

describe("isExactEmptyCashFlowNotice", () => {
  test.each([
    "収入・支出履歴がありません。",
    "収入・支出履歴がありません。金融機関を登録するかカレンダー内の ✎ マークを押してマニュアル入力してください。",
    "収入・支出履歴がありません。金融機関を登録するかカレンダー内の マークを押してマニュアル入力してください。",
    "  収入・支出履歴がありません。\n  金融機関を登録するかカレンダー内の\n  ✏️\n  マークを押してマニュアル入力してください。  ",
  ])("%j を明示的な空状態文言として受け入れる", (text) => {
    expect(isExactEmptyCashFlowNotice(text)).toBe(true);
  });

  test.each([
    "",
    "収入・支出履歴がありません",
    "「収入・支出履歴がありません」と表示されたらヘルプを確認してください",
    "※収入・支出履歴がありません。ヘルプをご確認ください。",
    "収入・支出履歴がありません。別のエラーが発生しました。",
  ])("%j を空状態文言として扱わない", (text) => {
    expect(isExactEmptyCashFlowNotice(text)).toBe(false);
  });
});

describe("verifyCashFlowRowsComplete", () => {
  test.each([
    ["CSVリンクあり(月初空月)", 1],
    ["CSVリンクなし(空月)", 0],
  ])(
    "%s でも集計値が0かつ詳細テーブル直後の空状態文言があれば受け入れる",
    async (_label, csvLinks) => {
      const evaluate = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
      let detailTable: Locator;
      detailTable = {
        count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
        first: vi.fn<() => Locator>(() => detailTable),
        waitFor: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        evaluate,
      } as unknown as Locator;
      const page = {
        locator: vi.fn<(selector: string) => Locator>().mockImplementation((selector) => {
          if (selector === "#cf-detail-table") return detailTable;
          return {
            count: vi.fn<() => Promise<number>>().mockResolvedValue(csvLinks),
          } as unknown as Locator;
        }),
      } as unknown as Page;

      await expect(verifyCashFlowRowsComplete(page, 0, [0, 0, 0])).resolves.toBeUndefined();
      expect(evaluate).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    [
      "CSVリンクあり・空状態なし",
      1,
      [0, 0, 0],
      1,
      false,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "CSVリンクなし・空状態なし",
      0,
      [0, 0, 0],
      1,
      false,
      "csvLink=false, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "詳細テーブルが存在しない",
      0,
      [0, 0, 0],
      0,
      true,
      "csvLink=false, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "詳細テーブルが重複している",
      0,
      [0, 0, 0],
      2,
      true,
      "csvLink=false, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "CSVリンクなし・集計値が非0",
      0,
      [1, 0, 1],
      1,
      true,
      "csvLink=false, nonZeroTotals=true, emptyMessage=true",
    ],
    [
      "CSVリンクあり・集計値が非0",
      1,
      [100, 0, 100],
      1,
      true,
      "csvLink=true, nonZeroTotals=true, emptyMessage=true",
    ],
    [
      "集計値が非有限",
      0,
      [Number.NaN, 0, 0],
      1,
      true,
      "csvLink=false, nonZeroTotals=true, emptyMessage=true",
    ],
    ["集計値が空配列", 0, [], 1, true, "csvLink=false, nonZeroTotals=true, emptyMessage=true"],
  ])(
    "%s の0件表示は拒否する",
    async (_label, csvLinks, totals, tableCount, hasEmptyNotice, expectedDetails) => {
      const detailTable = createDetailTableLocator(hasEmptyNotice, tableCount);
      const page = {
        locator: vi.fn<(selector: string) => Locator>().mockImplementation((selector) => {
          if (selector === "#cf-detail-table") return detailTable;
          return {
            count: vi.fn<() => Promise<number>>().mockResolvedValue(csvLinks),
          } as unknown as Locator;
        }),
      } as unknown as Page;

      await expect(verifyCashFlowRowsComplete(page, 0, totals)).rejects.toThrow(
        `Could not verify an explicit empty cash flow period (${expectedDetails})`,
      );
    },
  );

  test("詳細行が存在する場合は空期間チェックを行わない", async () => {
    const locator = vi.fn<(selector: string) => Locator>();
    const page = { locator } as unknown as Page;

    await expect(verifyCashFlowRowsComplete(page, 1, [1000, 0, 1000])).resolves.toBeUndefined();
    expect(locator).not.toHaveBeenCalled();
  });
});

// Exception per AGENTS.md crawler test layering: verifies DOM-scoped empty-state vs.
// unrelated <aside>/loading/hidden failure branches that cannot be safely triggered in read-only E2E.
describe("extractCashFlowFromPage (empty period DOM fixtures)", () => {
  let browser: Browser | undefined;

  afterAll(async () => {
    await browser?.close();
    browser = undefined;
  });

  async function renderCashFlowHtml(bodyHtml: string): Promise<Page> {
    browser ??= await launchCrawlerChromium({ headless: true });
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><body>${bodyHtml}</body></html>`);
    return page;
  }

  const headerAndSummary = `
    <div class="fc-header-title"><h2>2027/1/1 - 2027/1/31</h2></div>
    <table id="monthly_total_table_kakeibo">
      <tbody><tr><td>0円</td><td>-</td><td>0円</td><td>=</td><td>0円</td></tr></tbody>
    </table>
  `;
  const csvDownload = `<a href="/cf/csv?from=2027%2F01%2F01&month=1&year=2027">ダウンロード</a>`;

  test("2027-01-01 のような月初空月(0円集計・CSVリンクあり・テーブル直後の空状態文言)を0件として返す", async () => {
    const page = await renderCashFlowHtml(`
      ${headerAndSummary}
      <div id="in-out">
        <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
        <p>収入・支出履歴がありません。金融機関を登録するかカレンダー内の <i class="icon-pencil"></i> マークを押してマニュアル入力してください。</p>
      </div>
      <section><h3>家計簿データの出力</h3>${csvDownload}</section>
    `);
    try {
      await expect(extractCashFlowFromPage(page)).resolves.toEqual({
        month: "2027-01",
        periodStart: "2027-01-01",
        periodEnd: "2027-01-31",
        isComplete: true,
        totalIncome: 0,
        totalExpense: 0,
        balance: 0,
        items: [],
      });
    } finally {
      await page.close();
    }
  });

  test("1階層wrapper内の空テーブル直後に空状態文言がありCSVリンクがなくても0件として返す", async () => {
    const page = await renderCashFlowHtml(`
      ${headerAndSummary}
      <div id="in-out">
        <div class="table-wrap">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
        </div>
        <div class="empty-notice"><p>収入・支出履歴がありません。金融機関を登録するかカレンダー内の <span>✎</span> マークを押してマニュアル入力してください。</p></div>
      </div>
    `);
    try {
      await expect(extractCashFlowFromPage(page)).resolves.toMatchObject({
        month: "2027-01",
        isComplete: true,
        items: [],
      });
    } finally {
      await page.close();
    }
  });

  test.each([
    [
      "読み込み中テーブルと無関係なasideの引用文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
        </div>
        <aside>「収入・支出履歴がありません」と表示されたらヘルプを確認してください</aside>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "テーブル直後のasideに完全一致文言があっても拒否する",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <aside>収入・支出履歴がありません。</aside>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "テーブルと空状態文言の間に読み込み中要素がある",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <div class="loading">読み込み中...</div>
          <p>収入・支出履歴がありません。</p>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "別セクションの見出しをまたいだ空状態文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <h2>家計簿データの出力</h2>
          <p>収入・支出履歴がありません。</p>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "非表示の空状態文言のみ",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <p style="display: none">収入・支出履歴がありません。</p>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "div配下のhiddenな空状態文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <div><p hidden>収入・支出履歴がありません。</p></div>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "div配下のaside内にある空状態文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <div><aside>収入・支出履歴がありません。</aside></div>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "div配下のaria-hiddenな空状態文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <div><p aria-hidden="true">収入・支出履歴がありません。</p></div>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "div配下のopacity:0な空状態文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <div><p style="opacity: 0">収入・支出履歴がありません。</p></div>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "div配下の見出し要素内にある空状態文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <div><h2>収入・支出履歴がありません。</h2></div>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "非表示の詳細テーブルと表示中の空状態文言",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table" style="display: none"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
          <p>収入・支出履歴がありません。</p>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
    [
      "空状態文言が一切ない壊れたページ",
      `
        ${headerAndSummary}
        <div id="in-out">
          <table id="cf-detail-table"><thead><tr><th>日付</th></tr></thead><tbody></tbody></table>
        </div>
        ${csvDownload}
      `,
      "csvLink=true, nonZeroTotals=false, emptyMessage=false",
    ],
  ])("%s は拒否する", async (_label, bodyHtml, expectedDetails) => {
    const page = await renderCashFlowHtml(bodyHtml);
    try {
      await expect(extractCashFlowFromPage(page)).rejects.toThrow(
        `Could not verify an explicit empty cash flow period (${expectedDetails})`,
      );
    } finally {
      await page.close();
    }
  });
});

describe("scrapeCashFlowHistory", () => {
  test("前月 navigation の失敗を対象月の callback に通知する", async () => {
    const detailTable = createDetailTableLocator(true);
    let csvLink: Locator;
    csvLink = {
      first: vi.fn<() => Locator>(() => csvLink),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
      getAttribute: vi
        .fn<(name: string) => Promise<string | null>>()
        .mockResolvedValue("/cf/csv?year=2026&month=7"),
    } as unknown as Locator;
    let monthHeader: Locator;
    monthHeader = {
      first: vi.fn<() => Locator>(() => monthHeader),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue("2026年7月"),
    } as unknown as Locator;
    const amountCell = {
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue("0"),
    } as unknown as Locator;
    const summaryCells = {
      nth: vi.fn<(index: number) => Locator>().mockReturnValue(amountCell),
    } as unknown as Locator;
    const summaryRow = {
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(summaryCells),
    } as unknown as Locator;
    const summaryRows = {
      first: vi.fn<() => Locator>().mockReturnValue(summaryRow),
    } as unknown as Locator;
    const detailRows = {
      count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
    } as unknown as Locator;
    let previousButton: Locator;
    previousButton = {
      first: vi.fn<() => Locator>(() => previousButton),
      click: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    } as unknown as Locator;
    const page = {
      goto: vi.fn<() => Promise<null>>().mockResolvedValue(null),
      evaluate: vi.fn<(callback: unknown, argument: string) => Promise<void>>().mockResolvedValue(),
      locator: vi.fn<(selector: string) => Locator>().mockImplementation((selector) => {
        if (selector === "#cf-detail-table") return detailTable;
        if (selector === "a[href*='/cf/csv']") return csvLink;
        if (selector === ".fc-header-title h2") return monthHeader;
        if (selector === "#monthly_total_table_kakeibo tbody tr") return summaryRows;
        if (selector === "#cf-detail-table tbody > tr") return detailRows;
        if (selector === "button.fc-button-prev, span.fc-button-prev") return previousButton;
        return {
          count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
        } as unknown as Locator;
      }),
      waitForResponse: vi
        .fn<() => Promise<never>>()
        .mockRejectedValue(new Error("Navigation Timeout")),
    } as unknown as Page;
    const onMonthFailure = vi.fn<(month: string, error: unknown) => void>();

    await expect(scrapeCashFlowHistory(page, 2, { onMonthFailure })).rejects.toThrow(/Timeout/);
    expect(onMonthFailure).toHaveBeenCalledWith("2026-07", expect.any(Error));
  });

  test("前月レスポンス本文の受信失敗を履歴末尾として扱わない", async () => {
    const self = <T extends object>(value: T): T & { first: () => T } =>
      Object.assign(value, { first: () => value });
    const csvLink = self({
      count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
      getAttribute: vi
        .fn<() => Promise<string | null>>()
        .mockResolvedValue("/cf/csv?year=2026&month=7"),
    });
    const monthHeader = self({
      count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue("2026年7月"),
    });
    const amountCell = {
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue("0"),
    };
    const summaryRows = self({
      locator: vi
        .fn<(selector: string) => unknown>()
        .mockReturnValue({ nth: vi.fn<(index: number) => unknown>().mockReturnValue(amountCell) }),
    });
    const previousButton = self({
      click: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    });
    const detailTable = createDetailTableLocator(true);
    const page = {
      goto: vi.fn<() => Promise<null>>().mockResolvedValue(null),
      evaluate: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      waitForFunction: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      waitForResponse: vi.fn<() => Promise<unknown>>().mockResolvedValue({
        finished: vi
          .fn<() => Promise<Error>>()
          .mockResolvedValue(new Error("response body failed")),
      }),
      locator: vi.fn<(selector: string) => unknown>((selector) => {
        if (selector === "#cf-detail-table") return detailTable;
        if (selector === "a[href*='/cf/csv']") return csvLink;
        if (selector === ".fc-header-title h2") return monthHeader;
        if (selector === "#monthly_total_table_kakeibo tbody tr") return summaryRows;
        if (selector === "#cf-detail-table tbody > tr") {
          return { count: vi.fn<() => Promise<number>>().mockResolvedValue(0) };
        }
        if (selector === "button.fc-button-prev, span.fc-button-prev") return previousButton;
        return self({ count: vi.fn<() => Promise<number>>().mockResolvedValue(0) });
      }),
    } as unknown as Page;
    const onMonthFailure = vi.fn<(month: string, error: unknown) => void>();

    await expect(scrapeCashFlowHistory(page, 2, { onMonthFailure })).rejects.toThrow(
      "response body failed",
    );
    expect(onMonthFailure).toHaveBeenCalledWith("2026-07", expect.any(Error));
  });

  test("IDのない取引行をselectorで除外せず月次抽出を失敗させる", async () => {
    let monthHeader: Locator;
    monthHeader = {
      first: vi.fn<() => Locator>(() => monthHeader),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue("2026年7月"),
    } as unknown as Locator;

    const amountCell = {
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue("0"),
    } as unknown as Locator;
    const summaryCells = {
      nth: vi.fn<(index: number) => Locator>().mockReturnValue(amountCell),
    } as unknown as Locator;
    const summaryRow = {
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(summaryCells),
    } as unknown as Locator;
    const summaryRows = {
      first: vi.fn<() => Locator>().mockReturnValue(summaryRow),
    } as unknown as Locator;

    const texts = new Map([
      [1, "07/01"],
      [2, "Transaction A"],
      [3, "1,000"],
    ]);
    const cells = {
      nth: vi.fn<(index: number) => Locator>((index) => {
        return {
          textContent: vi
            .fn<() => Promise<string | null>>()
            .mockResolvedValue(texts.get(index) ?? ""),
        } as unknown as Locator;
      }),
    } as unknown as Locator;
    const rowWithoutId = {
      getAttribute: vi.fn<(name: string) => Promise<string | null>>().mockResolvedValue(""),
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
    } as unknown as Locator;
    const detailRows = {
      count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
      nth: vi.fn<(index: number) => Locator>().mockReturnValue(rowWithoutId),
    } as unknown as Locator;
    let missing: Locator;
    missing = {
      first: vi.fn<() => Locator>(() => missing),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
    } as unknown as Locator;
    const page = {
      locator: vi.fn<(selector: string) => Locator>().mockImplementation((selector) => {
        if (selector === ".fc-header-title h2") return monthHeader;
        if (selector === "#monthly_total_table_kakeibo tbody tr") return summaryRows;
        if (selector === "#cf-detail-table tbody > tr") return detailRows;
        return missing;
      }),
    } as unknown as Page;

    await expect(extractCashFlowFromPage(page)).rejects.toThrow(
      "Incomplete cash flow transaction row",
    );
  });

  test("空の集計セルを完全な月次結果として扱わない", async () => {
    let monthHeader: Locator;
    monthHeader = {
      first: vi.fn<() => Locator>(() => monthHeader),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue("2026年7月"),
    } as unknown as Locator;
    const emptyCell = {
      textContent: vi.fn<() => Promise<string | null>>().mockResolvedValue(""),
    } as unknown as Locator;
    const summaryCells = {
      nth: vi.fn<() => Locator>().mockReturnValue(emptyCell),
    } as unknown as Locator;
    const summaryRow = {
      locator: vi.fn<() => Locator>().mockReturnValue(summaryCells),
    } as unknown as Locator;
    const summaryRows = {
      first: vi.fn<() => Locator>().mockReturnValue(summaryRow),
    } as unknown as Locator;
    let missing: Locator;
    missing = {
      first: vi.fn<() => Locator>(() => missing),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
    } as unknown as Locator;
    const page = {
      locator: vi.fn<(selector: string) => Locator>().mockImplementation((selector) => {
        if (selector === ".fc-header-title h2") return monthHeader;
        if (selector === "#monthly_total_table_kakeibo tbody tr") return summaryRows;
        return missing;
      }),
    } as unknown as Page;

    await expect(extractCashFlowFromPage(page)).rejects.toThrow("complete cash flow summary");
  });
});

describe("parseDetailRow", () => {
  test("正常に取得した空の内容欄を保持する", async () => {
    const missingChild = {
      count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
    } as unknown as Locator;
    const accountCell = {
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(missingChild),
      textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(""),
    } as unknown as Locator;
    const texts = new Map([
      [1, "07/01"],
      [2, ""],
      [3, "1,000"],
      [5, ""],
      [6, ""],
    ]);
    const cells = {
      nth: vi.fn<(index: number) => Locator>((index) => {
        if (index === 4) return accountCell;
        return {
          textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(texts.get(index) ?? ""),
        } as unknown as Locator;
      }),
    } as unknown as Locator;
    const row = {
      getAttribute: vi
        .fn<Locator["getAttribute"]>()
        .mockImplementation(async (name) => (name === "id" ? "js-transaction-row-a" : "")),
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
    } as unknown as Locator;

    await expect(parseDetailRow(row, 2026)).resolves.toMatchObject({ description: "" });
  });

  test("内容欄の取得に失敗したら月次置換へ進まない", async () => {
    const texts = new Map([
      [1, "07/01"],
      [3, "1,000"],
    ]);
    const cells = {
      nth: vi.fn<(index: number) => Locator>((index) => {
        return {
          textContent: vi.fn<Locator["textContent"]>().mockImplementation(async () => {
            if (index === 2) throw new Error("Detached cell");
            return texts.get(index) ?? "";
          }),
        } as unknown as Locator;
      }),
    } as unknown as Locator;
    const row = {
      getAttribute: vi
        .fn<Locator["getAttribute"]>()
        .mockImplementation(async (name) => (name === "id" ? "js-transaction-row-a" : "")),
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
    } as unknown as Locator;

    await expect(parseDetailRow(row, 2026)).rejects.toThrow(
      "Incomplete cash flow transaction row (description)",
    );
  });

  test("必須セルを取得できない行があれば部分的な月次結果を返さない", async () => {
    const emptyCell = {
      textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(""),
    } as unknown as Locator;
    const cells = {
      nth: vi.fn<(index: number) => Locator>().mockReturnValue(emptyCell),
    } as unknown as Locator;
    const row = {
      getAttribute: vi
        .fn<Locator["getAttribute"]>()
        .mockImplementation(async (name) => (name === "id" ? "js-transaction-row-a" : "")),
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
    } as unknown as Locator;

    await expect(parseDetailRow(row, 2026)).rejects.toThrow("Incomplete cash flow transaction row");
  });

  test("取引IDを取得できない行があれば月次置換へ進まない", async () => {
    const texts = new Map([
      [1, "2026/07/01"],
      [2, "Transaction A"],
      [3, "1,000"],
    ]);
    const cells = {
      nth: vi.fn<(index: number) => Locator>((index) => {
        return {
          textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(texts.get(index) ?? ""),
        } as unknown as Locator;
      }),
    } as unknown as Locator;
    const row = {
      getAttribute: vi.fn<Locator["getAttribute"]>().mockResolvedValue(""),
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
    } as unknown as Locator;

    await expect(parseDetailRow(row, 2026)).rejects.toThrow("Incomplete cash flow transaction row");
  });

  test.each(["", "invalid", "02/30"])(
    "日付 %j を有効な日付として取得できない行があれば月次置換へ進まない",
    async (dateText) => {
      const texts = new Map([
        [1, dateText],
        [2, "Transaction A"],
        [3, "1,000"],
      ]);
      const cells = {
        nth: vi.fn<(index: number) => Locator>((index) => {
          return {
            textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(texts.get(index) ?? ""),
          } as unknown as Locator;
        }),
      } as unknown as Locator;
      const row = {
        getAttribute: vi
          .fn<Locator["getAttribute"]>()
          .mockImplementation(async (name) => (name === "id" ? "js-transaction-row-a" : "")),
        locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
      } as unknown as Locator;

      await expect(parseDetailRow(row, 2026)).rejects.toThrow(
        "Incomplete cash flow transaction row",
      );
    },
  );

  test.each(["--", "取得中", "1,23"])(
    "金額 %j を数値として取得できない行があれば月次置換へ進まない",
    async (amountText) => {
      const texts = new Map([
        [1, "2026/07/01"],
        [2, "Transaction A"],
        [3, amountText],
      ]);
      const cells = {
        nth: vi.fn<(index: number) => Locator>((index) => {
          return {
            textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(texts.get(index) ?? ""),
          } as unknown as Locator;
        }),
      } as unknown as Locator;
      const row = {
        getAttribute: vi
          .fn<Locator["getAttribute"]>()
          .mockImplementation(async (name) => (name === "id" ? "js-transaction-row-a" : "")),
        locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
      } as unknown as Locator;

      await expect(parseDetailRow(row, 2026)).rejects.toThrow(
        "Incomplete cash flow transaction row",
      );
    },
  );

  test.each([5, 6])(
    "カテゴリ列 %i の取得に失敗した行があれば月次置換へ進まない",
    async (failedColumn) => {
      const texts = new Map([
        [1, "2026/07/01"],
        [2, "Transaction A"],
        [3, "1,000"],
        [5, ""],
        [6, ""],
      ]);
      const cells = {
        nth: vi.fn<(index: number) => Locator>((index) => {
          return {
            textContent: vi.fn<Locator["textContent"]>().mockImplementation(async () => {
              if (index === failedColumn) throw new Error("Detached cell");
              return texts.get(index) ?? "";
            }),
          } as unknown as Locator;
        }),
      } as unknown as Locator;
      const row = {
        getAttribute: vi
          .fn<Locator["getAttribute"]>()
          .mockImplementation(async (name) => (name === "id" ? "js-transaction-row-a" : "")),
        locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
      } as unknown as Locator;

      await expect(parseDetailRow(row, 2026)).rejects.toThrow(
        "Incomplete cash flow transaction row",
      );
    },
  );

  test("行classの取得に失敗したら月次置換へ進まない", async () => {
    const texts = new Map([
      [1, "2026/07/01"],
      [2, "Transaction A"],
      [3, "1,000"],
    ]);
    const cells = {
      nth: vi.fn<(index: number) => Locator>((index) => {
        return {
          textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(texts.get(index) ?? ""),
        } as unknown as Locator;
      }),
    } as unknown as Locator;
    const row = {
      getAttribute: vi.fn<Locator["getAttribute"]>().mockImplementation(async (name) => {
        if (name === "id") return "js-transaction-row-a";
        throw new Error("Detached row");
      }),
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
    } as unknown as Locator;

    await expect(parseDetailRow(row, 2026)).rejects.toThrow("Incomplete cash flow transaction row");
  });

  test("口座セルの取得に失敗したら月次置換へ進まない", async () => {
    const missingChild = {
      count: vi.fn<() => Promise<number>>().mockResolvedValue(0),
    } as unknown as Locator;
    const accountCell = {
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(missingChild),
      textContent: vi.fn<Locator["textContent"]>().mockRejectedValue(new Error("Detached cell")),
    } as unknown as Locator;
    const texts = new Map([
      [1, "2026/07/01"],
      [2, "Transaction A"],
      [3, "1,000"],
      [5, "Category A"],
      [6, "Subcategory A"],
    ]);
    const cells = {
      nth: vi.fn<(index: number) => Locator>((index) => {
        if (index === 4) return accountCell;
        return {
          textContent: vi.fn<Locator["textContent"]>().mockResolvedValue(texts.get(index) ?? ""),
        } as unknown as Locator;
      }),
    } as unknown as Locator;
    const row = {
      getAttribute: vi
        .fn<Locator["getAttribute"]>()
        .mockImplementation(async (name) => (name === "id" ? "js-transaction-row-a" : "")),
      locator: vi.fn<(selector: string) => Locator>().mockReturnValue(cells),
    } as unknown as Locator;

    await expect(parseDetailRow(row, 2026)).rejects.toThrow("Incomplete cash flow transaction row");
  });
});

describe("extractCashFlowWithReread", () => {
  const data = { month: "2026-11" } as Awaited<ReturnType<typeof extractCashFlowFromPage>>;
  const incomplete = () =>
    new Error("Incomplete cash flow transaction row (date, description, amount)");

  test("MF の再描画で行が一時的に空なら、同じ月を読み直して成功する", async () => {
    const extract = vi
      .fn<() => Promise<typeof data>>()
      .mockRejectedValueOnce(incomplete())
      .mockResolvedValueOnce(data);
    const page = {} as Page;

    await expect(
      extractCashFlowWithReread(page, "2026-11", {
        extract,
        settle: async () => undefined,
        displayedMonth: async () => "2026-11",
      }),
    ).resolves.toBe(data);
    expect(extract).toHaveBeenCalledTimes(2);
  });

  test("読み直しても空のままなら、元のエラーで失敗する", async () => {
    const extract = vi.fn<() => Promise<typeof data>>().mockRejectedValue(incomplete());

    await expect(
      extractCashFlowWithReread({} as Page, "2026-11", {
        extract,
        settle: async () => undefined,
        displayedMonth: async () => "2026-11",
      }),
    ).rejects.toThrow("Incomplete cash flow transaction row");
    expect(extract).toHaveBeenCalledTimes(3);
  });

  test("再描画で別の月に戻っていたら、読み直さずに失敗する", async () => {
    const extract = vi.fn<() => Promise<typeof data>>().mockRejectedValue(incomplete());

    await expect(
      extractCashFlowWithReread({} as Page, "2026-10", {
        extract,
        settle: async () => undefined,
        displayedMonth: async () => "2026-11",
      }),
    ).rejects.toThrow("Incomplete cash flow transaction row");
    expect(extract).toHaveBeenCalledTimes(1);
  });

  test("待っている間に別の月へ描き直されたら、読み直さずに失敗する", async () => {
    const extract = vi.fn<() => Promise<typeof data>>().mockRejectedValue(incomplete());
    const displayedMonth = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("2026-11")
      .mockResolvedValue("2026-10");

    await expect(
      extractCashFlowWithReread({} as Page, "2026-11", {
        extract,
        settle: async () => undefined,
        displayedMonth,
      }),
    ).rejects.toThrow("Incomplete cash flow transaction row");
    expect(extract).toHaveBeenCalledTimes(1);
  });

  test("読み直しの直前に別の月へ描き直されても、その月のデータを返さずに失敗する", async () => {
    const otherMonth = { month: "2026-10" } as typeof data;
    const extract = vi
      .fn<() => Promise<typeof data>>()
      .mockRejectedValueOnce(incomplete())
      .mockResolvedValueOnce(otherMonth);
    const settle = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

    await expect(
      extractCashFlowWithReread({} as Page, "2026-11", {
        extract,
        settle,
        displayedMonth: async () => "2026-11",
      }),
    ).rejects.toThrow("Incomplete cash flow transaction row");
    expect(settle).toHaveBeenCalledTimes(1);
  });

  test("最初の読み取りで別の月のデータが返ったら、その月として保存せずに失敗する", async () => {
    const extract = vi
      .fn<() => Promise<typeof data>>()
      .mockResolvedValue({ month: "2026-10" } as typeof data);

    await expect(
      extractCashFlowWithReread({} as Page, "2026-11", {
        extract,
        settle: async () => undefined,
        displayedMonth: async () => "2026-11",
      }),
    ).rejects.toThrow("Cash flow page showed 2026-10 while reading 2026-11");
    expect(extract).toHaveBeenCalledTimes(1);
  });

  test("行が空になる以外のエラーは読み直さない", async () => {
    const extract = vi
      .fn<() => Promise<typeof data>>()
      .mockRejectedValue(new Error("Could not verify the complete cash flow summary"));

    await expect(
      extractCashFlowWithReread({} as Page, "2026-11", {
        extract,
        settle: async () => undefined,
        displayedMonth: async () => "2026-11",
      }),
    ).rejects.toThrow("complete cash flow summary");
    expect(extract).toHaveBeenCalledTimes(1);
  });
});
