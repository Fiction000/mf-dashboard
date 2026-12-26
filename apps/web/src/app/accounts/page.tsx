import { getAccountsGroupedByCategory } from "@mf-dashboard/db";
import type { AccountStatusType } from "@mf-dashboard/db/types";
import { mfUrls } from "@mf-dashboard/meta/urls";
import type { Metadata } from "next";
import type { AccountCardOverride } from "../../components/info/account-card";
import { PageLayout } from "../../components/layout/page-layout";
import { Badge } from "../../components/ui/badge";
import { readAccountOverrides } from "../../lib/money/read";
import { AccountListClient } from "./account-list.client";

export const metadata: Metadata = {
  title: "連携サービス一覧",
};

interface GroupedAccounts {
  categoryName: string;
  accounts: {
    id: number;
    mfId: string;
    name: string;
    type: string;
    status: AccountStatusType;
    lastUpdated: string | null;
    totalAssets: number;
  }[];
}

function AccountStatusBadges({
  groupedAccounts,
  apiSuspendedCount,
}: {
  groupedAccounts: GroupedAccounts[];
  apiSuspendedCount: number;
}) {
  // 自動連携のみカウント（手動はステータス不明のため除外）
  const allAccounts = groupedAccounts.flatMap((group) => group.accounts);
  const autoAccounts = allAccounts.filter((a) => a.type !== "手動");
  const okCount = autoAccounts.filter((a) => a.status === "ok").length;
  const errorCount = autoAccounts.filter((a) => a.status === "error").length;

  return (
    <>
      <Badge variant="success">正常: {okCount}件</Badge>
      <Badge variant="destructive">エラー: {errorCount}件</Badge>
      {apiSuspendedCount > 0 && <Badge variant="warning">API停止中: {apiSuspendedCount}件</Badge>}
    </>
  );
}

export async function AccountsContent({ groupId }: { groupId?: string }) {
  const groupedAccounts = await getAccountsGroupedByCategory(groupId);
  const overrideMap = readAccountOverrides();
  const overrides: Record<number, AccountCardOverride> = {};
  let apiSuspendedCount = 0;
  for (const [accountId, item] of overrideMap) {
    overrides[accountId] = {
      apiSuspended: item.api_suspended,
      suspendedSince: item.suspended_since,
      reason: item.reason,
      manualBalance: item.manual_balance,
      manualBalanceAsOf: item.manual_balance_as_of,
      manualBalanceNote: item.manual_balance_note,
    };
    if (item.api_suspended) apiSuspendedCount += 1;
  }

  return (
    <PageLayout
      title="連携サービス一覧"
      href={mfUrls.accounts}
      options={
        <AccountStatusBadges
          groupedAccounts={groupedAccounts}
          apiSuspendedCount={apiSuspendedCount}
        />
      }
    >
      <AccountListClient
        groupedAccounts={groupedAccounts}
        groupId={groupId}
        overrides={overrides}
      />
    </PageLayout>
  );
}

export default function AccountsPage() {
  return <AccountsContent />;
}
