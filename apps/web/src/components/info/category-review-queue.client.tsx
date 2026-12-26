"use client";

import type {
  CategoryReviewQueueItem,
  CategoryTaxonomyByType,
  ReviewQueueStatus,
} from "@mf-dashboard/db/queries/category-review";
import { AlertTriangle, Check, CheckCircle2, Mail, Sparkles, Tag } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { withBasePath } from "../../lib/base-path";
import { APPLE_FALLBACK_CATEGORY, type AppleReceiptHint } from "../../lib/money/apple-receipts";
import { cn } from "../../lib/utils";
import { AmountDisplay } from "../ui/amount-display";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { EmptyState } from "../ui/empty-state";

type FilterTab = "all" | ReviewQueueStatus;

interface CategoryReviewQueueClientProps {
  initialItems: CategoryReviewQueueItem[];
  taxonomy: CategoryTaxonomyByType;
  appleHints?: Record<string, AppleReceiptHint>;
  allowEditing?: boolean;
  onResolved?: () => void;
}

interface SelectionPair {
  category: string;
  subCategory: string;
}

const FILTER_TABS: ReadonlyArray<{ id: FilterTab; label: string }> = [
  { id: "all", label: "すべて" },
  { id: "needs_review", label: "要確認" },
  { id: "opaque", label: "不透明決済" },
  { id: "abstained", label: "未分類・保留" },
];

const APPLE_FALLBACK_PRESETS: ReadonlyArray<SelectionPair> = [
  { ...APPLE_FALLBACK_CATEGORY },
  { category: "通信費", subCategory: "情報サービス" },
  { category: "趣味・娯楽", subCategory: "映画・音楽・ゲーム" },
];

function getStatusBadge(status: ReviewQueueStatus): {
  label: string;
  variant: "default" | "warning" | "secondary";
} {
  if (status === "needs_review") return { label: "要確認", variant: "default" };
  if (status === "opaque") return { label: "不透明決済", variant: "warning" };
  return { label: "未分類・保留", variant: "secondary" };
}

function getCategoryGroups(
  taxonomy: CategoryTaxonomyByType,
  txType: "expense" | "income",
): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const option of taxonomy[txType]) {
    const existing = groups.get(option.category);
    if (existing) {
      if (!existing.includes(option.subCategory)) {
        existing.push(option.subCategory);
      }
    } else {
      groups.set(option.category, [option.subCategory]);
    }
  }
  return groups;
}

function getDefaultSelection(
  item: CategoryReviewQueueItem,
  taxonomy: CategoryTaxonomyByType,
  appleHint?: AppleReceiptHint,
): SelectionPair {
  if (appleHint) {
    return {
      category: appleHint.recommendedCategory,
      subCategory: appleHint.recommendedSubCategory,
    };
  }
  const firstCandidate = item.topCandidates[0];
  if (firstCandidate) {
    return {
      category: firstCandidate.category,
      subCategory: firstCandidate.subCategory,
    };
  }
  const firstOption = taxonomy[item.type][0];
  if (firstOption) {
    return {
      category: firstOption.category,
      subCategory: firstOption.subCategory,
    };
  }
  return item.type === "income"
    ? { category: "収入", subCategory: "その他入金" }
    : { category: "その他", subCategory: "雑費" };
}

export function CategoryReviewQueueClient({
  initialItems,
  taxonomy,
  appleHints,
  allowEditing = true,
  onResolved,
}: CategoryReviewQueueClientProps) {
  const router = useRouter();
  const [items, setItems] = useState<CategoryReviewQueueItem[]>(initialItems);
  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [selections, setSelections] = useState<Record<string, SelectionPair>>({});
  const [opaqueRuleUnlocked, setOpaqueRuleUnlocked] = useState<Record<string, boolean>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [bulkFallback, setBulkFallback] = useState<SelectionPair>({ ...APPLE_FALLBACK_CATEGORY });
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(
    null,
  );

  const counts = {
    all: items.length,
    needs_review: items.filter((item) => item.status === "needs_review").length,
    opaque: items.filter((item) => item.status === "opaque").length,
    abstained: items.filter((item) => item.status === "abstained").length,
  };

  const unmatchedAppleItems = items.filter((item) => {
    const hint = appleHints?.[item.mfId];
    return item.type === "expense" && hint !== undefined && !hint.matched;
  });

  const visibleItems =
    activeTab === "all" ? items : items.filter((item) => item.status === activeTab);

  function getSelection(item: CategoryReviewQueueItem): SelectionPair {
    return selections[item.mfId] ?? getDefaultSelection(item, taxonomy, appleHints?.[item.mfId]);
  }

  function updateCategory(item: CategoryReviewQueueItem, nextCategory: string) {
    const groups = getCategoryGroups(taxonomy, item.type);
    const subCategories = groups.get(nextCategory) ?? [];
    const nextSubCategory = subCategories[0] ?? nextCategory;
    setSelections((prev) => ({
      ...prev,
      [item.mfId]: { category: nextCategory, subCategory: nextSubCategory },
    }));
  }

  function updateSubCategory(item: CategoryReviewQueueItem, nextSubCategory: string) {
    const current = getSelection(item);
    setSelections((prev) => ({
      ...prev,
      [item.mfId]: { category: current.category, subCategory: nextSubCategory },
    }));
  }

  async function submitResolution(
    item: CategoryReviewQueueItem,
    mode: "transaction" | "merchant_rule",
    pair: SelectionPair,
    note?: string,
  ) {
    if (!allowEditing || submittingId !== null) return;

    setSubmittingId(item.mfId);
    setFeedback(null);

    const payload =
      mode === "transaction"
        ? {
            mode: "transaction" as const,
            mfId: item.mfId,
            category: pair.category,
            subCategory: pair.subCategory,
            ...(note ? { note } : {}),
          }
        : {
            mode: "merchant_rule" as const,
            normalizedMerchant: item.normalizedMerchant,
            txType: item.type,
            category: pair.category,
            subCategory: pair.subCategory,
          };

    try {
      const response = await fetch(withBasePath("/api/categories/resolve"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `保存に失敗しました (HTTP ${response.status})`);
      }

      if (mode === "transaction") {
        setItems((prev) => prev.filter((candidate) => candidate.mfId !== item.mfId));
        setFeedback({
          kind: "success",
          message: `「${item.description || item.mfId}」を ${pair.category} / ${pair.subCategory} で確定しました。`,
        });
      } else {
        const removedCount = items.filter(
          (candidate) =>
            candidate.normalizedMerchant === item.normalizedMerchant &&
            candidate.type === item.type,
        ).length;
        setItems((prev) =>
          prev.filter(
            (candidate) =>
              !(
                candidate.normalizedMerchant === item.normalizedMerchant &&
                candidate.type === item.type
              ),
          ),
        );
        setFeedback({
          kind: "success",
          message: `「${item.normalizedMerchant}」を ${pair.category} / ${pair.subCategory} のルールに登録し、${removedCount}件を解決しました。`,
        });
      }

      onResolved?.();
      router.refresh();
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? `確定に失敗しました: ${error.message}`
            : "確定に失敗しました。もう一度お試しください。",
      });
    } finally {
      setSubmittingId(null);
    }
  }

  async function submitBulkAppleFallback() {
    if (!allowEditing || submittingId !== null || unmatchedAppleItems.length === 0) return;

    const targetIds = unmatchedAppleItems.map((item) => item.mfId);
    setSubmittingId("__bulk_apple__");
    setFeedback(null);

    try {
      const response = await fetch(withBasePath("/api/categories/resolve"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "bulk_transaction",
          mfIds: targetIds,
          category: bulkFallback.category,
          subCategory: bulkFallback.subCategory,
          note: "Apple領収書未突合のため一括フォールバック分類",
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `一括保存に失敗しました (HTTP ${response.status})`);
      }

      const targetSet = new Set(targetIds);
      setItems((prev) => prev.filter((item) => !targetSet.has(item.mfId)));
      setFeedback({
        kind: "success",
        message: `領収書メール未突合の APPLE COM BILL ${targetIds.length}件を ${bulkFallback.category} / ${bulkFallback.subCategory} で一括確定しました。`,
      });
      onResolved?.();
      router.refresh();
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? `一括確定に失敗しました: ${error.message}`
            : "一括確定に失敗しました。もう一度お試しください。",
      });
    } finally {
      setSubmittingId(null);
    }
  }

  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div
          role="tablist"
          aria-label="要確認ステータス絞り込み"
          className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:shrink-0"
        >
          {FILTER_TABS.map((tab) => {
            const isSelected = activeTab === tab.id;
            const count = counts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex min-h-10 items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border bg-card text-foreground hover:bg-muted",
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums",
                    isSelected ? "bg-primary-foreground text-primary" : "bg-muted text-foreground",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <p className="text-sm text-muted-foreground">
          分類はダッシュボード内に保存します。Money Forward の明細は変わりません。
        </p>
      </div>

      {!allowEditing && (
        <div
          role="note"
          className="rounded-lg border border-border bg-muted px-4 py-3 text-sm text-foreground"
        >
          公開デモ環境ではカテゴリの確定・ルール登録は無効化されています。
        </div>
      )}

      {unmatchedAppleItems.length > 0 && allowEditing && (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="warning">Apple 未突合</Badge>
              <strong className="text-sm text-foreground">
                領収書メールが見つからない APPLE COM BILL が {unmatchedAppleItems.length}件 あります
              </strong>
            </div>
            <p className="text-xs text-muted-foreground">
              古い明細や保留分はフォールバックカテゴリへ一括で落とせます。
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              aria-label="未突合 APPLE COM BILL の一括分類先"
              value={`${bulkFallback.category}/${bulkFallback.subCategory}`}
              disabled={submittingId !== null}
              onChange={(event) => {
                const [category, subCategory] = event.target.value.split("/");
                if (category && subCategory) {
                  setBulkFallback({ category, subCategory });
                }
              }}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              {APPLE_FALLBACK_PRESETS.map((preset) => {
                const value = `${preset.category}/${preset.subCategory}`;
                return (
                  <option key={value} value={value}>
                    {preset.category} / {preset.subCategory}
                  </option>
                );
              })}
            </select>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={submittingId !== null}
              onClick={submitBulkAppleFallback}
              className="min-h-10"
            >
              <Check className="h-4 w-4" />
              未突合 {unmatchedAppleItems.length}件を一括分類
            </Button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-4 py-3 text-sm",
            feedback.kind === "error"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "border-success/30 bg-success/10 text-foreground",
          )}
        >
          {feedback.kind === "error" ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {visibleItems.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="要確認キュー"
          message={
            items.length === 0
              ? "確認が必要な明細はありません。すべてのカテゴリが解決済みです。"
              : "この条件に一致する要確認明細はありません。"
          }
        />
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => {
            const statusMeta = getStatusBadge(item.status);
            const appleHint = appleHints?.[item.mfId];
            const selection = getSelection(item);
            const groups = getCategoryGroups(taxonomy, item.type);
            const categoryNames = Array.from(groups.keys());
            if (!categoryNames.includes(selection.category)) {
              categoryNames.unshift(selection.category);
            }
            const subCategoryNames = [...(groups.get(selection.category) ?? [])];
            if (!subCategoryNames.includes(selection.subCategory)) {
              subCategoryNames.unshift(selection.subCategory);
            }
            const isBusy = submittingId === item.mfId || submittingId === "__bulk_apple__";
            const ruleUnlocked = !item.isOpaque || Boolean(opaqueRuleUnlocked[item.mfId]);
            const canPromoteRule =
              allowEditing && !isBusy && item.normalizedMerchant.length > 0 && ruleUnlocked;
            const rawCategoryLabel =
              item.rawCategory && item.rawCategory !== "未分類"
                ? `${item.rawCategory}${item.rawSubCategory ? ` / ${item.rawSubCategory}` : ""}`
                : "未分類";

            return (
              <Card key={item.mfId} className="overflow-hidden">
                <CardContent className="p-4 sm:p-5 space-y-4">
                  {/* Header row: metadata + amount */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="tabular-nums font-medium text-foreground">
                          {item.date}
                        </span>
                        <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                        {appleHint?.matched && <Badge variant="success">Apple領収書突合</Badge>}
                        {appleHint && !appleHint.matched && (
                          <Badge variant="outline">Apple領収書なし</Badge>
                        )}
                        {item.confidence !== null && !item.isOpaque && (
                          <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground tabular-nums">
                            <Sparkles className="h-3 w-3 text-primary" />
                            AI信頼度 {Math.round(item.confidence * 100)}%
                          </span>
                        )}
                        {item.merchantTransactionCount > 1 && (
                          <Badge variant="outline">
                            同加盟店 {item.merchantTransactionCount}件
                          </Badge>
                        )}
                        {item.accountName && <span>{item.accountName}</span>}
                      </div>

                      <h2 className="text-base font-semibold text-foreground break-words">
                        {item.description || "(内容なし)"}
                      </h2>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>元のMFカテゴリ: {rawCategoryLabel}</span>
                        {item.normalizedMerchant &&
                          item.normalizedMerchant !== item.description && (
                            <span>正規化キー: {item.normalizedMerchant}</span>
                          )}
                      </div>
                    </div>

                    <div className="shrink-0 sm:text-right">
                      <AmountDisplay
                        amount={item.amount}
                        type={item.type}
                        size="lg"
                        weight="semibold"
                      />
                    </div>
                  </div>

                  {/* Apple receipt match hint + 1-click resolution */}
                  {appleHint?.matched && (
                    <div className="space-y-2 rounded-lg border border-primary/30 bg-accent/40 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                          <Mail className="h-3.5 w-3.5 text-primary" />
                          Apple 領収書ヒント（{appleHint.receiptDate}
                          {appleHint.dayDiff !== undefined && appleHint.dayDiff !== 0
                            ? `・${appleHint.dayDiff > 0 ? `+${appleHint.dayDiff}` : appleHint.dayDiff}日`
                            : "・同日"}
                          ）
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
                          disabled={!allowEditing || isBusy}
                          onClick={() =>
                            submitResolution(
                              item,
                              "transaction",
                              {
                                category: appleHint.recommendedCategory,
                                subCategory: appleHint.recommendedSubCategory,
                              },
                              `Apple領収書: ${appleHint.items.map((entry) => entry.app).join(" / ")}`,
                            )
                          }
                          className="h-auto min-h-9 whitespace-normal"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {appleHint.recommendedCategory} / {appleHint.recommendedSubCategory}{" "}
                          で確定
                        </Button>
                      </div>
                      <ul className="space-y-1 text-foreground">
                        {appleHint.items.map((entry, idx) => (
                          <li key={idx} className="flex flex-wrap justify-between gap-2">
                            <span>
                              <strong>{entry.app}</strong>
                              {entry.plan && (
                                <span className="ml-1.5 text-muted-foreground">{entry.plan}</span>
                              )}
                            </span>
                            {entry.amountYen !== undefined && appleHint.items.length > 1 && (
                              <span className="tabular-nums text-muted-foreground">
                                {entry.amountYen.toLocaleString("ja-JP")}円
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Unmatched Apple quick fallback */}
                  {appleHint && !appleHint.matched && allowEditing && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs">
                      <span className="text-muted-foreground">
                        一致する Apple 領収書メールが見つかりませんでした（±3日・金額一致なし）。
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() =>
                          submitResolution(
                            item,
                            "transaction",
                            {
                              category: appleHint.recommendedCategory,
                              subCategory: appleHint.recommendedSubCategory,
                            },
                            "Apple領収書未突合のためフォールバック分類",
                          )
                        }
                        className="h-auto min-h-9"
                      >
                        <Check className="h-3.5 w-3.5 text-primary" />
                        {appleHint.recommendedCategory} / {appleHint.recommendedSubCategory} で確定
                      </Button>
                    </div>
                  )}

                  {/* Opaque retailer guidance */}
                  {item.isOpaque && (
                    <div className="flex items-start gap-2 rounded-lg bg-warning px-3 py-2 text-xs text-warning-foreground">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>
                        Amazon・Apple・PayPay などの不透明決済は購入品ごとにカテゴリが異なるため、
                        <strong>「この明細だけ確定」</strong>を推奨します。
                      </span>
                    </div>
                  )}

                  {/* 1-click AI candidate pills */}
                  {item.topCandidates.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground">
                        AI候補（1クリックでこの明細を確定）
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {item.topCandidates.map((candidate) => {
                          const pct = Math.round(candidate.probability * 100);
                          return (
                            <Button
                              key={`${candidate.category}/${candidate.subCategory}`}
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!allowEditing || isBusy}
                              onClick={() =>
                                submitResolution(item, "transaction", {
                                  category: candidate.category,
                                  subCategory: candidate.subCategory,
                                })
                              }
                              className="h-auto min-h-10 max-w-full whitespace-normal rounded-full border-primary/40 hover:border-primary hover:bg-primary/10"
                            >
                              <Check className="h-3.5 w-3.5 text-primary" />
                              <span>
                                {candidate.category} / {candidate.subCategory}
                              </span>
                              <span className="text-muted-foreground tabular-nums">({pct}%)</span>
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Custom (大項目, 中項目) selector & explicit resolution actions */}
                  <div className="flex flex-col gap-3 border-t border-border pt-3 lg:flex-row lg:items-end lg:justify-between">
                    <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:w-96">
                      <div className="space-y-1">
                        <label
                          htmlFor={`category-${item.mfId}`}
                          className="block text-xs font-medium text-muted-foreground"
                        >
                          大項目
                        </label>
                        <select
                          id={`category-${item.mfId}`}
                          aria-label={`${item.description || item.mfId} の大項目`}
                          value={selection.category}
                          disabled={!allowEditing || isBusy}
                          onChange={(event) => updateCategory(item, event.target.value)}
                          className="flex h-11 min-w-0 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                        >
                          {categoryNames.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor={`subcategory-${item.mfId}`}
                          className="block text-xs font-medium text-muted-foreground"
                        >
                          中項目
                        </label>
                        <select
                          id={`subcategory-${item.mfId}`}
                          aria-label={`${item.description || item.mfId} の中項目`}
                          value={selection.subCategory}
                          disabled={!allowEditing || isBusy}
                          onChange={(event) => updateSubCategory(item, event.target.value)}
                          className="flex h-11 min-w-0 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                        >
                          {subCategoryNames.map((sub) => (
                            <option key={sub} value={sub}>
                              {sub}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 sm:items-end [&_button]:min-h-10 [&_button]:w-full sm:[&_button]:w-auto">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant={item.isOpaque ? "default" : "secondary"}
                          disabled={!allowEditing || isBusy}
                          onClick={() => submitResolution(item, "transaction", selection)}
                        >
                          <Check className="h-4 w-4" />
                          この明細だけ確定
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant={item.isOpaque ? "outline" : "default"}
                          disabled={!canPromoteRule}
                          onClick={() => submitResolution(item, "merchant_rule", selection)}
                        >
                          <Tag className="h-4 w-4" />
                          この加盟店を今後もルール化
                        </Button>
                      </div>

                      {item.isOpaque && allowEditing && (
                        <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(opaqueRuleUnlocked[item.mfId])}
                            onChange={(event) =>
                              setOpaqueRuleUnlocked((prev) => ({
                                ...prev,
                                [item.mfId]: event.target.checked,
                              }))
                            }
                            className="h-3.5 w-3.5 rounded border-input"
                          />
                          <span>不透明決済でもルール化を有効にする（非推奨）</span>
                        </label>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
