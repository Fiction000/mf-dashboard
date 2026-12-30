import type { Metadata } from "next";
import { CashflowTracker } from "../../components/info/cashflow-tracker";
import { PageLayout } from "../../components/layout/page-layout";
import { waitForRuntimeData } from "../../lib/runtime-rendering";

export const metadata: Metadata = {
  title: "資金繰り・支払予定",
};

export async function CashflowContent() {
  await waitForRuntimeData();

  return (
    <PageLayout title="資金繰り・支払予定">
      <CashflowTracker />
    </PageLayout>
  );
}

export default function CashflowPage() {
  return <CashflowContent />;
}
