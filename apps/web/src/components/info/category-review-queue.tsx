import { getCategoryReviewQueue } from "@mf-dashboard/db/queries/category-review";
import { CategoryReviewQueueClient } from "./category-review-queue.client";

interface CategoryReviewQueueProps {
  groupId?: string;
}

export async function CategoryReviewQueue({ groupId }: CategoryReviewQueueProps) {
  const queue = await getCategoryReviewQueue({ groupId });

  return (
    <CategoryReviewQueueClient
      initialItems={queue.items}
      taxonomy={queue.taxonomy}
      allowEditing={process.env.VERCEL !== "1"}
    />
  );
}
