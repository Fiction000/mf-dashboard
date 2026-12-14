import { CategoryReviewContent } from "../../../categories/review/page";

export { metadata } from "../../../categories/review/page";

export default async function GroupCategoryReviewPage({
  params,
}: PageProps<"/[groupId]/categories/review">) {
  const { groupId } = await params;

  return <CategoryReviewContent groupId={groupId} />;
}
