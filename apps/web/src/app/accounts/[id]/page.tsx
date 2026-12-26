import { getAccountByMfId, getAllAccountMfIds, isDatabaseAvailable } from "@mf-dashboard/db";
import { mfUrls } from "@mf-dashboard/meta/urls";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { AccountCardOverride } from "../../../components/info/account-card";
import { AccountSummaryCard } from "../../../components/info/account-summary-card";
import { HoldingsTable } from "../../../components/info/holdings-table";
import { TransactionTable } from "../../../components/info/transaction-table/transaction-table";
import { UnrealizedGainCard } from "../../../components/info/unrealized-gain-card";
import { PageLayout } from "../../../components/layout/page-layout";
import { AccountStatusBadge } from "../../../components/ui/account-status-badge";
import { Badge } from "../../../components/ui/badge";
import { formatLastUpdated } from "../../../lib/format";
import { readAccountOverrides } from "../../../lib/money/read";

export async function generateStaticParams() {
  if (!isDatabaseAvailable()) return [{ id: "_" }];
  const mfIds = await getAllAccountMfIds();
  if (mfIds.length === 0) return [{ id: "_" }];
  return mfIds.map((id) => ({ id }));
}

export async function generateMetadata({ params }: PageProps<"/accounts/[id]">): Promise<Metadata> {
  const { id } = await params;
  const account = await getAccountByMfId(id);
  return {
    title: account?.name ?? "アカウント詳細",
  };
}

export async function AccountDetailContent({ id, groupId }: { id: string; groupId?: string }) {
  const account = await getAccountByMfId(id, groupId);
  if (!account) {
    notFound();
  }

  const rawOverride = readAccountOverrides().get(account.id);
  const override: AccountCardOverride | undefined = rawOverride
    ? {
        apiSuspended: rawOverride.api_suspended,
        suspendedSince: rawOverride.suspended_since,
        reason: rawOverride.reason,
        manualBalance: rawOverride.manual_balance,
        manualBalanceAsOf: rawOverride.manual_balance_as_of,
        manualBalanceNote: rawOverride.manual_balance_note,
      }
    : undefined;

  const showPath = account.type === "手動" ? "show_manual" : "show";
  const mfUrl = mfUrls.accountDetail(account.mfId, showPath);

  return (
    <PageLayout
      title={account.name}
      href={mfUrl}
      options={
        <>
          {override?.apiSuspended ? (
            <Badge variant="warning">API停止中</Badge>
          ) : (
            account.type !== "手動" && <AccountStatusBadge status={account.status} />
          )}
          <Badge variant="outline">{account.categoryName}</Badge>
          {(override?.apiSuspended || account.type !== "手動") &&
            formatLastUpdated(account.lastUpdated, true) && (
              <span className="text-sm text-muted-foreground">
                最終更新: {formatLastUpdated(account.lastUpdated, true)}
              </span>
            )}
        </>
      }
    >
      {override?.apiSuspended && (
        <div className="p-4 bg-warning border border-warning-foreground/20 rounded-lg text-sm text-warning-foreground space-y-1">
          <p className="font-semibold">
            API連携停止中{override.suspendedSince ? `（${override.suspendedSince}〜）` : ""}
          </p>
          {override.reason && <p>{override.reason}</p>}
          <p>
            MF上の残高 {account.totalAssets.toLocaleString("ja-JP")}円
            {formatLastUpdated(account.lastUpdated, true)
              ? `（${formatLastUpdated(account.lastUpdated, true)}時点）`
              : ""}
            はAPI停止前の古い残高です。
            {override.manualBalance !== undefined
              ? `手動残高（${override.manualBalance.toLocaleString("ja-JP")}円）で上書き表示しています。`
              : "現在残高は未確認のため、必要に応じて budget.json で手動残高を設定してください。"}
          </p>
        </div>
      )}

      {!override?.apiSuspended && account.errorMessage && (
        <div className="p-4 bg-destructive/10 border border-destructive/20 rounded-lg text-destructive">
          {account.errorMessage}
        </div>
      )}

      <AccountSummaryCard mfId={id} groupId={groupId} override={override} />
      <UnrealizedGainCard mfId={id} groupId={groupId} />
      <HoldingsTable mfId={id} type="asset" groupId={groupId} />
      <HoldingsTable mfId={id} type="liability" groupId={groupId} />
      <TransactionTable mfId={id} groupId={groupId} />
    </PageLayout>
  );
}

export default async function AccountDetailPage({ params }: PageProps<"/accounts/[id]">) {
  const { id } = await params;
  return <AccountDetailContent id={id} />;
}
