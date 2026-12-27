import {
  getCategoryReviewQueue,
  listCategoryReviewUserRules,
} from "@mf-dashboard/db/queries/category-review";
import { matchAppleReceipt, type AppleReceiptHint } from "../../lib/money/apple-receipts";
import { readAppleReceipts } from "../../lib/money/read";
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
  const appleHints: Record<string, AppleReceiptHint> = {};
  for (const item of queue.items) {
    const hint = matchAppleReceipt(item, receipts);
    if (hint) {
      appleHints[item.mfId] = hint;
    }
  }

  return (
    <CategoryReviewQueueClient
      initialItems={queue.items}
      initialRules={initialRules}
      taxonomy={queue.taxonomy}
      appleHints={appleHints}
      allowEditing={process.env.VERCEL !== "1"}
    />
  );
}
