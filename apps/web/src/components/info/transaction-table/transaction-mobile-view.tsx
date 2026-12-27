import {
  isEffectiveTransfer,
  isTransferCategory,
  isTransferLikeDescription,
} from "@mf-dashboard/meta/categories";
import { ArrowLeftRight } from "lucide-react";
import { getCategoryColor } from "../../../lib/colors";
import { formatDate } from "../../../lib/format";
import { cn } from "../../../lib/utils";
import { AmountDisplay } from "../../ui/amount-display";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { EmptyState } from "../../ui/empty-state";
import { TypeBadge } from "../../ui/type-badge";
import type { Transaction } from "./types";

interface TransactionMobileViewProps {
  transactions: Transaction[];
  allowEditing?: boolean;
  togglingMfId?: string | null;
  onQuickToggleTransfer?: (transaction: Transaction) => void;
}

function canQuickToggle(transaction: Transaction): boolean {
  if (!transaction.mfId || transaction.isTransfer || transaction.type === "transfer") {
    return false;
  }
  return (
    isTransferCategory(transaction.category) ||
    transaction.category === "住宅" ||
    isTransferLikeDescription(transaction.description)
  );
}

export function TransactionMobileView({
  transactions,
  allowEditing = false,
  togglingMfId = null,
  onQuickToggleTransfer,
}: TransactionMobileViewProps) {
  if (transactions.length === 0) {
    return (
      <div className="md:hidden">
        <EmptyState message="取引が見つかりません" />
      </div>
    );
  }

  return (
    <div className="md:hidden space-y-3">
      {transactions.map((transaction) => {
        const effectiveTransfer = isEffectiveTransfer(transaction);
        const isAppTransfer = !transaction.isTransfer && isTransferCategory(transaction.category);
        const showToggle = allowEditing && onQuickToggleTransfer && canQuickToggle(transaction);
        const isBusy = togglingMfId !== null;
        const categoryLabel =
          isAppTransfer && transaction.subCategory
            ? `${transaction.category}・${transaction.subCategory}`
            : (transaction.category ?? "振替");

        return (
          <div
            key={transaction.id}
            className={cn(
              "p-4 rounded-lg border bg-background",
              effectiveTransfer && "bg-muted/30",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm font-medium text-foreground truncate">
                {transaction.description || "-"}
              </p>
              <AmountDisplay
                amount={transaction.amount}
                type={
                  effectiveTransfer
                    ? "neutral"
                    : transaction.type === "income"
                      ? "income"
                      : transaction.type === "expense"
                        ? "expense"
                        : "neutral"
                }
                size="sm"
                weight="semibold"
                className={cn("whitespace-nowrap", effectiveTransfer && "text-transfer")}
              />
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              {formatDate(transaction.date)}
              {transaction.accountName && <span> / {transaction.accountName}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <Badge
                style={{
                  backgroundColor: `color-mix(in srgb, ${getCategoryColor(transaction.category ?? "振替")} 15%, transparent)`,
                  borderColor: getCategoryColor(transaction.category ?? "振替"),
                }}
                className="text-sm border text-foreground"
              >
                {categoryLabel}
              </Badge>
              <TypeBadge type={transaction.type} isTransfer={effectiveTransfer} />
              {showToggle && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  aria-label={
                    isAppTransfer
                      ? `${transaction.description || transaction.mfId} を住宅費に変更`
                      : `${transaction.description || transaction.mfId} を振替に変更`
                  }
                  onClick={() => onQuickToggleTransfer(transaction)}
                  className="h-8 px-2.5 text-xs"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                  {isAppTransfer ? "住宅費にする" : "振替にする"}
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
