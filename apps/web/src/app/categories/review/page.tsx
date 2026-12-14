import type { Metadata } from "next";
import { CategoryReviewQueue } from "../../../components/info/category-review-queue";
import { PageLayout } from "../../../components/layout/page-layout";

export const metadata: Metadata = {
  title: "要確認キュー",
};

export async function CategoryReviewContent({ groupId }: { groupId?: string }) {
  return (
    <PageLayout title="要確認キュー">
      <CategoryReviewQueue groupId={groupId} />
    </PageLayout>
  );
}

export default function CategoryReviewPage() {
  return <CategoryReviewContent />;
}
