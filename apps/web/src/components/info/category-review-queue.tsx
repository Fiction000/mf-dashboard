import { getCategoryReviewQueue } from "@mf-dashboard/db/queries/category-review";
import { matchAppleReceipt, type AppleReceiptHint } from "../../lib/money/apple-receipts";
import { readAppleReceipts } from "../../lib/money/read";
import { CategoryReviewQueueClient } from "./category-review-queue.client";

interface CategoryReviewQueueProps {
  groupId?: string;
}

export async function CategoryReviewQueue({ groupId }: CategoryReviewQueueProps) {
  const queue = await getCategoryReviewQueue({ groupId });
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
      taxonomy={queue.taxonomy}
      appleHints={appleHints}
      allowEditing={process.env.VERCEL !== "1"}
    />
  );
}
