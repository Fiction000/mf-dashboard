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
import { SortableTableHead } from "../../ui/sortable-table-head";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "../../ui/table";
import { TypeBadge } from "../../ui/type-badge";
import type { SortColumn, Transaction } from "./types";

interface TransactionDesktopViewProps {
  transactions: Transaction[];
  sortColumn: SortColumn;
  sortDirection: "asc" | "desc";
  onSort: (column: string) => void;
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

export function TransactionDesktopView({
  transactions,
  sortColumn,
  sortDirection,
  onSort,
  allowEditing = false,
  togglingMfId = null,
  onQuickToggleTransfer,
}: TransactionDesktopViewProps) {
  // Scrollable table content must be focusable for keyboard panning.
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <section className="hidden md:block overflow-x-auto" aria-label="取引一覧" tabIndex={0}>
      <Table>
        <TableHeader>
          <TableRow>
            <SortableTableHead
              column="date"
              label="日付"
              currentSort={sortColumn}
              currentDirection={sortDirection}
              onSort={onSort}
            />
            <SortableTableHead
              column="description"
              label="内容"
              currentSort={sortColumn}
              currentDirection={sortDirection}
              onSort={onSort}
            />
            <SortableTableHead
              column="category"
              label="カテゴリ"
              currentSort={sortColumn}
              currentDirection={sortDirection}
              onSort={onSort}
            />
            <SortableTableHead
              column="type"
              label="種別"
              currentSort={sortColumn}
              currentDirection={sortDirection}
              onSort={onSort}
            />
            <SortableTableHead
              column="accountName"
              label="保有金融機関"
              currentSort={sortColumn}
              currentDirection={sortDirection}
              onSort={onSort}
            />
            <SortableTableHead
              column="amount"
              label="金額"
              currentSort={sortColumn}
              currentDirection={sortDirection}
              onSort={onSort}
              className="text-right"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {transactions.length > 0 ? (
            transactions.map((transaction) => {
              const effectiveTransfer = isEffectiveTransfer(transaction);
              const isAppTransfer =
                !transaction.isTransfer && isTransferCategory(transaction.category);
              const showToggle =
                allowEditing && onQuickToggleTransfer && canQuickToggle(transaction);
              const isBusy = togglingMfId !== null;
              const categoryLabel =
                isAppTransfer && transaction.subCategory
                  ? `${transaction.category}・${transaction.subCategory}`
                  : (transaction.category ?? "振替");

              return (
                <TableRow key={transaction.id} className={cn(effectiveTransfer && "bg-muted/30")}>
                  <TableCell className="whitespace-nowrap">
                    {formatDate(transaction.date)}
                  </TableCell>
                  <TableCell className="max-w-[300px] truncate">
                    {transaction.description || "-"}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        style={{
                          backgroundColor: `color-mix(in srgb, ${getCategoryColor(transaction.category ?? "振替")} 15%, transparent)`,
                          borderColor: getCategoryColor(transaction.category ?? "振替"),
                        }}
                        className="border text-foreground"
                      >
                        {categoryLabel}
                      </Badge>
                      {showToggle && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          aria-label={
                            isAppTransfer
                              ? `${transaction.description || transaction.mfId} を住宅費に変更`
                              : `${transaction.description || transaction.mfId} を振替に変更`
                          }
                          onClick={() => onQuickToggleTransfer(transaction)}
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <ArrowLeftRight className="h-3 w-3" />
                          {isAppTransfer ? "住宅費にする" : "振替にする"}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <TypeBadge type={transaction.type} isTransfer={effectiveTransfer} />
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {transaction.accountName || "-"}
                  </TableCell>
                  <TableCell className="text-right">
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
                      className={effectiveTransfer ? "text-transfer" : undefined}
                    />
                  </TableCell>
                </TableRow>
              );
            })
          ) : (
            <TableRow>
              <TableCell colSpan={6}>
                <EmptyState message="取引が見つかりません" />
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </section>
  );
}
