import type { AccountStatusType } from "@mf-dashboard/db/types";
import { formatLastUpdated } from "../../lib/format";
import { AccountStatusBadge } from "../ui/account-status-badge";
import { AmountDisplay } from "../ui/amount-display";
import { Badge } from "../ui/badge";
import { Card, CardContent } from "../ui/card";

export interface AccountCardOverride {
  apiSuspended: boolean;
  suspendedSince?: string;
  reason?: string;
  manualBalance?: number;
  manualBalanceAsOf?: string;
  manualBalanceNote?: string;
}

type AccountCardProps = {
  mfId: string;
  name: string;
  type: string;
  status: AccountStatusType;
  lastUpdated: string | null;
  totalAssets: number;
  groupId?: string;
  override?: AccountCardOverride;
};

function shortDate(value?: string) {
  return value ? value.slice(5).replace("-", "/") : undefined;
}

export function AccountCard({
  mfId,
  name,
  type,
  status,
  lastUpdated,
  totalAssets,
  groupId,
  override,
}: AccountCardProps) {
  const basePath = groupId ? `/${groupId}/accounts` : "/accounts";
  const href = `${basePath}/${mfId}`;
  const isLinkable = mfId !== "unknown";
  const isApiSuspended = Boolean(override?.apiSuspended);
  const hasManualBalance = override?.manualBalance !== undefined;
  const formattedUpdated = formatLastUpdated(lastUpdated);

  return (
    <Card
      href={isLinkable ? href : undefined}
      className={isLinkable ? "border-primary/30 hover:border-primary transition-colors" : ""}
    >
      <CardContent className="pt-6">
        <div className="flex items-start justify-between gap-2 mb-4">
          <span className="font-semibold text-foreground">{name}</span>
          <Badge variant="outline">{type}</Badge>
        </div>

        <div className="mb-3 space-y-1">
          {isApiSuspended && hasManualBalance ? (
            <>
              <AmountDisplay amount={override!.manualBalance!} size="2xl" weight="bold" />
              <p className="text-xs text-muted-foreground">
                手動残高
                {override?.manualBalanceAsOf
                  ? `（${shortDate(override.manualBalanceAsOf)}時点）`
                  : ""}
                ・MF旧残高 {totalAssets.toLocaleString("ja-JP")}円
              </p>
            </>
          ) : isApiSuspended ? (
            <>
              <AmountDisplay
                amount={totalAssets}
                size="2xl"
                weight="bold"
                className="text-muted-foreground line-through"
              />
              <p className="text-xs font-medium text-warning-foreground">
                API停止前の古い残高
                {formattedUpdated ? `（${formattedUpdated}時点）` : ""}・現在残高は未確認
              </p>
            </>
          ) : (
            <AmountDisplay amount={totalAssets} size="2xl" weight="bold" />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 min-h-5">
          <div className="flex items-center gap-2">
            {isApiSuspended ? (
              <Badge variant="warning">
                API停止中
                {override?.suspendedSince ? ` (${shortDate(override.suspendedSince)}〜)` : ""}
              </Badge>
            ) : (
              type !== "手動" && <AccountStatusBadge status={status} />
            )}
          </div>
          {(isApiSuspended || type !== "手動") && formattedUpdated && (
            <span className="text-sm text-muted-foreground">取得日時: {formattedUpdated}</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
