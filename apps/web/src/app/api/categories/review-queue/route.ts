import {
  getCategoryReviewQueue,
  type ReviewQueueStatus,
} from "@mf-dashboard/db/queries/category-review";
import { NextResponse } from "next/server";

const VALID_STATUSES = new Set<ReviewQueueStatus>(["needs_review", "opaque", "abstained"]);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const groupIdParam = searchParams.get("groupId")?.trim() || undefined;
  const statusParam = searchParams.get("status")?.trim() || undefined;

  if (statusParam && !VALID_STATUSES.has(statusParam as ReviewQueueStatus)) {
    return NextResponse.json({ error: "invalid status filter" }, { status: 400 });
  }

  const queue = await getCategoryReviewQueue({ groupId: groupIdParam });
  const items = statusParam
    ? queue.items.filter((item) => item.status === statusParam)
    : queue.items;

  return NextResponse.json(
    {
      items,
      counts: queue.counts,
      taxonomy: queue.taxonomy,
    },
    {
      headers: {
        "cache-control": "no-store",
      },
    },
  );
}
