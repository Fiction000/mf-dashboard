import { getAccountByMfId } from "@mf-dashboard/db";
import { getHoldingsByAccountId } from "@mf-dashboard/db";
import { WalletIcon } from "lucide-react";
import { AmountDisplay } from "../ui/amount-display";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { EmptyState } from "../ui/empty-state";
import { MetricLabel } from "../ui/metric-label";
import type { AccountCardOverride } from "./account-card";

interface AccountSummaryCardProps {
  mfId: string;
  groupId?: string;
  override?: AccountCardOverride;
}

export async function AccountSummaryCard({ mfId, groupId, override }: AccountSummaryCardProps) {
  const account = await getAccountByMfId(mfId, groupId);

  if (!account) {
    return <EmptyState icon={WalletIcon} title="サマリー" />;
  }

  const holdings = await getHoldingsByAccountId(account.id, groupId);
  const assets = holdings.filter((h) => h.type === "asset" && h.amount);
  const liabilities = holdings.filter((h) => h.type === "liability" && h.amount);

  const holdingsTotal = assets.reduce((sum, h) => sum + (h.amount || 0), 0);
  const liabilitiesTotal = liabilities.reduce((sum, h) => sum + (h.amount || 0), 0);
  const isApiSuspended = Boolean(override?.apiSuspended);
  const hasManualBalance = override?.manualBalance !== undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle icon={WalletIcon}>サマリー</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div>
            <MetricLabel
              title={
                isApiSuspended && hasManualBalance
                  ? "手動残高"
                  : isApiSuspended
                    ? "総資産（API停止前の古い残高）"
                    : "総資産"
              }
            />
            <div>
              {isApiSuspended && hasManualBalance ? (
                <>
                  <AmountDisplay amount={override!.manualBalance!} size="2xl" weight="bold" />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {override?.manualBalanceAsOf ? `${override.manualBalanceAsOf}時点・` : ""}
                    MF旧残高: {account.totalAssets.toLocaleString("ja-JP")}円
                  </p>
                </>
              ) : isApiSuspended ? (
                <>
                  <AmountDisplay
                    amount={account.totalAssets}
                    size="2xl"
                    weight="bold"
                    className="text-muted-foreground line-through"
                  />
                  <p className="mt-1 text-xs text-warning-foreground">
                    現在残高は未確認（budget.json で手動上書き可）
                  </p>
                </>
              ) : (
                <AmountDisplay amount={account.totalAssets} size="2xl" weight="bold" />
              )}
            </div>
          </div>
          {holdingsTotal > 0 && (
            <div>
              <MetricLabel title="保有資産" />
              <div>
                <AmountDisplay amount={holdingsTotal} size="xl" weight="semibold" />
              </div>
            </div>
          )}
          {liabilitiesTotal > 0 && (
            <div>
              <MetricLabel title="負債" />
              <div>
                <AmountDisplay
                  amount={-liabilitiesTotal}
                  type="balance"
                  size="xl"
                  weight="semibold"
                />
              </div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
