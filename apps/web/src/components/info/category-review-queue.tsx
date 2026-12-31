import {
  getCategoryReviewQueue,
  listCategoryReviewUserRules,
} from "@mf-dashboard/db/queries/category-review";
import { matchAmazonOrder, type AmazonOrderHint } from "../../lib/money/amazon-orders";
import { matchAppleReceipt, type AppleReceiptHint } from "../../lib/money/apple-receipts";
import { readAmazonOrders, readAppleReceipts } from "../../lib/money/read";
import {
  CategoryReviewQueueClient,
  type ReviewUserMerchantRule,
} from "./category-review-queue.client";

interface CategoryReviewQueueProps {
  groupId?: string;
}

export async function CategoryReviewQueue({ groupId }: CategoryReviewQueueProps) {
  const [queue, rawUserRules] = await Promise.all([
    getCategoryReviewQueue({ groupId }),
    listCategoryReviewUserRules(),
  ]);
  const initialRules: ReviewUserMerchantRule[] = rawUserRules.map((rule) => ({
    id: rule.id,
    matchType: rule.matchType,
    pattern: rule.pattern,
    txType: rule.txType,
    category: rule.category,
    subCategory: rule.subCategory,
  }));
  const receipts = readAppleReceipts();
  const amazonOrders = readAmazonOrders();
  const appleHints: Record<string, AppleReceiptHint> = {};
  const amazonHints: Record<string, AmazonOrderHint> = {};
  for (const item of queue.items) {
    const appleHint = matchAppleReceipt(item, receipts);
    if (appleHint) {
      appleHints[item.mfId] = appleHint;
    }
    const amazonHint = matchAmazonOrder(item, amazonOrders);
    if (amazonHint) {
      amazonHints[item.mfId] = amazonHint;
    }
  }

  return (
    <CategoryReviewQueueClient
      initialItems={queue.items}
      initialRules={initialRules}
      taxonomy={queue.taxonomy}
      appleHints={appleHints}
      amazonHints={amazonHints}
      allowEditing={process.env.VERCEL !== "1"}
    />
  );
}
