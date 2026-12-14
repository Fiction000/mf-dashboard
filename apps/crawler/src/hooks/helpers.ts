import type { Locator, Page } from "playwright";

/**
 * Money Forward ページから CSRF トークンを取得する
 */
export async function getCsrfToken(page: Page): Promise<string | null> {
  const token = await page
    .locator("meta[name='csrf-token']")
    .getAttribute("content")
    .catch(() => null);

  return token || null;
}

/**
 * CF ページのトランザクション行を取得する
 * 事前に /cf ページへ遷移済みであること
 */
export function getTransactionRows(page: Page): Locator {
  return page.locator("#cf-detail-table tbody tr[id^='js-transaction-']");
}

/**
 * トランザクション行から ID を取得する
 */
export async function getTransactionId(row: Locator): Promise<string | null> {
  const id = await row
    .locator("input[name='user_asset_act[id]']")
    .getAttribute("value")
    .catch(() => null);

  return id || null;
}
