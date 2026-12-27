"use client";

import {
  isTransferCategory,
  suggestTransferSubCategory,
  TRANSFER_CATEGORY,
} from "@mf-dashboard/meta/categories";
import { ListOrdered } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { withBasePath } from "../../../lib/base-path";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { Pagination } from "../../ui/pagination";
import { Select } from "../../ui/select";
import { useDateFilter } from "../date-filter-context";
import { TransactionDesktopView } from "./transaction-desktop-view";
import { TransactionFilters } from "./transaction-filters";
import { TransactionKpiSummary } from "./transaction-kpi-summary";
import { TransactionMobileView } from "./transaction-mobile-view";
import type { Transaction } from "./types";
import { useTransactionFiltering } from "./use-transaction-filtering";

function getDateRange(transactions: Transaction[]): { start: string; end: string } | null {
  if (transactions.length === 0) return null;

  let minDate = transactions[0].date;
  let maxDate = transactions[0].date;

  for (const t of transactions) {
    if (t.date < minDate) minDate = t.date;
    if (t.date > maxDate) maxDate = t.date;
  }

  return { start: minDate, end: maxDate };
}

function formatDateRange(range: { start: string; end: string }): string {
  const formatDate = (dateStr: string) => {
    const [year, month, day] = dateStr.split("-");
    return `${year}/${month}/${day}`;
  };

  return `${formatDate(range.start)} 〜 ${formatDate(range.end)}`;
}

interface TransactionTableClientProps {
  transactions: Transaction[];
  pageSize?: number;
  isMonthView?: boolean;
  showYearSelector?: boolean;
  allowEditing?: boolean;
}

export function TransactionTableClient({
  transactions,
  pageSize = 50,
  isMonthView = false,
  showYearSelector = false,
  allowEditing = false,
}: TransactionTableClientProps) {
  const router = useRouter();
  const scrollTargetRef = useRef<HTMLDivElement>(null);
  const dateFilter = useDateFilter();
  const selectedDate = dateFilter?.selectedDate ?? null;
  const onDateChange = dateFilter?.onDateChange;

  const [localOverrides, setLocalOverrides] = useState<
    Record<string, { category: string; subCategory: string }>
  >({});
  const [togglingMfId, setTogglingMfId] = useState<string | null>(null);
  const [toggleFeedback, setToggleFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const effectiveTransactions = useMemo(
    () =>
      transactions.map((t) => {
        if (!t.mfId) return t;
        const override = localOverrides[t.mfId];
        if (!override) return t;
        return {
          ...t,
          category: override.category,
          subCategory: override.subCategory,
        };
      }),
    [transactions, localOverrides],
  );

  const dateRange = getDateRange(effectiveTransactions);

  const {
    searchText,
    selectedCategories,
    selectedTypes,
    selectedAccounts,
    selectedYear,
    sortColumn,
    sortDirection,
    categories,
    categoryCount,
    accounts,
    accountCount,
    typeOptions,
    availableYears,
    paginatedTransactions,
    filteredAndSortedTransactions,
    kpi,
    totalPages,
    currentPage,
    handleSort,
    handleSearchChange,
    handleYearChange,
    handleCategoriesChange,
    handleTypesChange,
    handleAccountsChange,
    handleRemoveCategory,
    handleRemoveType,
    handleRemoveAccount,
    handleClearFilters,
    setCurrentPage,
  } = useTransactionFiltering({
    transactions: effectiveTransactions,
    selectedDate,
    pageSize,
    yearFilterEnabled: showYearSelector,
  });

  async function handleQuickToggleTransfer(transaction: Transaction) {
    if (!allowEditing || !transaction.mfId || togglingMfId !== null) return;

    const currentlyTransfer = isTransferCategory(transaction.category);
    const next = currentlyTransfer
      ? { category: "住宅", subCategory: "家賃・地代" }
      : {
          category: TRANSFER_CATEGORY,
          subCategory: suggestTransferSubCategory(transaction.description, transaction.category),
        };

    setTogglingMfId(transaction.mfId);
    setToggleFeedback(null);

    try {
      const response = await fetch(withBasePath("/api/categories/resolve"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "transaction",
          mfId: transaction.mfId,
          category: next.category,
          subCategory: next.subCategory,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `保存に失敗しました (HTTP ${response.status})`);
      }

      const targetMfId = transaction.mfId;
      setLocalOverrides((prev) => ({
        ...prev,
        [targetMfId]: next,
      }));
      setToggleFeedback({
        kind: "success",
        message: `「${transaction.description || targetMfId}」を ${next.category} / ${next.subCategory} に切り替えました。`,
      });
      router.refresh();
    } catch (error) {
      setToggleFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? `切り替えに失敗しました: ${error.message}`
            : "切り替えに失敗しました。もう一度お試しください。",
      });
    } finally {
      setTogglingMfId(null);
    }
  }

  const yearSelector =
    showYearSelector && selectedYear ? (
      <Select
        options={availableYears.map((year) => ({ value: year, label: `${year}年` }))}
        value={selectedYear}
        onChange={handleYearChange}
        className="w-28"
        aria-label="年を選択"
        textCenter
      />
    ) : null;

  return (
    <Card ref={scrollTargetRef} className="scroll-mt-20">
      <CardHeader
        className="pb-4"
        action={
          yearSelector ??
          (!isMonthView && !selectedDate && dateRange ? (
            <span className="text-sm text-muted-foreground">{formatDateRange(dateRange)}</span>
          ) : undefined)
        }
      >
        <CardTitle icon={ListOrdered}>詳細一覧</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <TransactionKpiSummary kpi={kpi} />

        {toggleFeedback && (
          <div
            role={toggleFeedback.kind === "error" ? "alert" : "status"}
            className={
              toggleFeedback.kind === "error"
                ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                : "rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-foreground"
            }
          >
            {toggleFeedback.message}
          </div>
        )}

        <TransactionFilters
          searchText={searchText}
          selectedCategories={selectedCategories}
          selectedTypes={selectedTypes}
          selectedAccounts={selectedAccounts}
          selectedDate={selectedDate}
          categories={categories}
          categoryCount={categoryCount}
          accounts={accounts}
          accountCount={accountCount}
          typeOptions={typeOptions}
          transactionCount={kpi.count}
          onSearchChange={handleSearchChange}
          onCategoriesChange={handleCategoriesChange}
          onTypesChange={handleTypesChange}
          onAccountsChange={handleAccountsChange}
          onRemoveCategory={handleRemoveCategory}
          onRemoveType={handleRemoveType}
          onRemoveAccount={handleRemoveAccount}
          onRemoveDate={() => onDateChange?.(null)}
          onClearAll={() => handleClearFilters(onDateChange)}
        />

        <TransactionDesktopView
          transactions={paginatedTransactions}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={handleSort}
          allowEditing={allowEditing}
          togglingMfId={togglingMfId}
          onQuickToggleTransfer={handleQuickToggleTransfer}
        />

        <TransactionMobileView
          transactions={paginatedTransactions}
          allowEditing={allowEditing}
          togglingMfId={togglingMfId}
          onQuickToggleTransfer={handleQuickToggleTransfer}
        />

        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          pageSize={pageSize}
          totalItems={filteredAndSortedTransactions.length}
          onPageChange={setCurrentPage}
          scrollTargetRef={scrollTargetRef}
        />
      </CardContent>
    </Card>
  );
}
