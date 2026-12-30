"use client";

import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  CalendarClock,
  CheckCircle2,
  Coins,
  Landmark,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Wallet,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { withBasePath } from "../../lib/base-path";
import {
  calculateCashflowProjection,
  getMonthRange,
  getOffsetMonth,
  type CashflowBufferItem,
  type CashflowDebitItem,
  type CashflowIncomeItem,
  type CashflowPageData,
  type CashflowTimelineRow,
  type GeneratedMonthTemplate,
} from "../../lib/money/cashflow";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

interface CashflowTrackerClientProps {
  initialData: CashflowPageData;
}

type WindowPreset = "default" | "current_month" | "next_month" | "two_months" | "all" | "custom";

type ActiveEditor =
  | { kind: "bank" }
  | { kind: "income"; item?: CashflowIncomeItem }
  | { kind: "debit"; item?: CashflowDebitItem }
  | { kind: "buffer"; item?: CashflowBufferItem }
  | null;

function formatYen(amount: number): string {
  return `${amount.toLocaleString("ja-JP")}円`;
}

function formatSignedYen(amount: number): string {
  const sign = amount > 0 ? "+" : amount < 0 ? "-" : "";
  return `${sign}${Math.abs(amount).toLocaleString("ja-JP")}円`;
}

function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "日付未設定";
  return isoDate.replaceAll("-", "/");
}

function parseNonNegativeInt(raw: string): number | null {
  const cleaned = raw.replaceAll(",", "").trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function CashflowTrackerClient({ initialData }: CashflowTrackerClientProps) {
  const router = useRouter();
  const [data, setData] = useState<CashflowPageData>(initialData);
  const [preset, setPreset] = useState<WindowPreset>("default");
  const [startDate, setStartDate] = useState(initialData.defaultWindow.startDate);
  const [endDate, setEndDate] = useState(initialData.defaultWindow.endDate);
  const [templateMonth, setTemplateMonth] = useState(() =>
    getOffsetMonth(initialData.today.slice(0, 7), 1),
  );
  const [activeEditor, setActiveEditor] = useState<ActiveEditor>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Bank balance form state
  const [bankBalanceInput, setBankBalanceInput] = useState("");
  const [bankAsOfInput, setBankAsOfInput] = useState("");
  const [bankNoteInput, setBankNoteInput] = useState("");

  // Income / Debit form state
  const [itemName, setItemName] = useState("");
  const [itemAmount, setItemAmount] = useState("");
  const [itemDate, setItemDate] = useState("");
  const [itemStatus, setItemStatus] = useState<"confirmed" | "estimated">("estimated");
  const [itemPaid, setItemPaid] = useState(false);
  const [itemPointOffset, setItemPointOffset] = useState("");
  const [itemNote, setItemNote] = useState("");

  // Buffer form state
  const [bufferName, setBufferName] = useState("");
  const [bufferAmount, setBufferAmount] = useState("");
  const [bufferAsOf, setBufferAsOf] = useState("");
  const [bufferNote, setBufferNote] = useState("");

  const readOnly = data.readOnly || data.isDemo;
  const currentMonth = data.today.slice(0, 7);
  const nextMonth = getOffsetMonth(currentMonth, 1);

  const projection = calculateCashflowProjection({
    startingBalance: data.startingBalance.amount,
    startDate: preset === "all" ? "" : startDate,
    endDate: preset === "all" ? "" : endDate,
    startingDate: data.startingBalance.asOf ?? data.today,
    incomes: data.incomes,
    debits: data.debits,
    cashBuffers: data.cashBuffers,
  });

  function applyPreset(nextPreset: WindowPreset) {
    setPreset(nextPreset);
    if (nextPreset === "default") {
      setStartDate(data.defaultWindow.startDate);
      setEndDate(data.defaultWindow.endDate);
    } else if (nextPreset === "current_month") {
      const range = getMonthRange(currentMonth);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    } else if (nextPreset === "next_month") {
      const range = getMonthRange(nextMonth);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    } else if (nextPreset === "two_months") {
      const first = getMonthRange(currentMonth);
      const second = getMonthRange(nextMonth);
      setStartDate(first.startDate);
      setEndDate(second.endDate);
    } else if (nextPreset === "all") {
      setStartDate("");
      setEndDate("");
    }
  }

  async function sendMutation(
    payload: Record<string, unknown>,
    successText?: (result: { data: CashflowPageData; template?: GeneratedMonthTemplate }) => string,
  ): Promise<boolean> {
    if (readOnly) return false;
    setIsSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const response = await fetch(withBasePath("/api/money/cashflow/"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: CashflowPageData;
        template?: GeneratedMonthTemplate;
        error?: string;
      } | null;
      if (!response.ok || !body?.data) {
        setErrorMessage(body?.error ?? "保存に失敗しました。入力内容を確認してください。");
        return false;
      }
      setData(body.data);
      if (preset === "default") {
        setStartDate(body.data.defaultWindow.startDate);
        setEndDate(body.data.defaultWindow.endDate);
      }
      if (successText) {
        setStatusMessage(successText({ data: body.data, template: body.template }));
      }
      router.refresh();
      return true;
    } catch {
      setErrorMessage("通信エラーが発生しました。時間をおいて再試行してください。");
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  function openBankEditor() {
    setBankBalanceInput(
      data.startingBalance.manualBalance !== null
        ? String(data.startingBalance.manualBalance)
        : String(data.startingBalance.amount),
    );
    setBankAsOfInput(data.startingBalance.manualBalanceAsOf ?? data.today);
    setBankNoteInput(data.startingBalance.manualBalanceNote ?? "");
    setActiveEditor({ kind: "bank" });
  }

  function openIncomeEditor(item?: CashflowIncomeItem) {
    setItemName(item?.name ?? "");
    setItemAmount(item ? String(item.amount) : "");
    setItemDate(item?.date ?? `${currentMonth}-25`);
    setItemStatus(item?.status ?? "estimated");
    setItemNote(item?.note ?? "");
    setActiveEditor({ kind: "income", item });
  }

  function openDebitEditor(item?: CashflowDebitItem) {
    setItemName(item?.name ?? "");
    setItemAmount(item ? String(item.amount) : "");
    setItemDate(item?.date ?? `${currentMonth}-27`);
    setItemStatus(item?.status ?? "estimated");
    setItemPaid(Boolean(item?.paid));
    setItemPointOffset(item?.point_offset ? String(item.point_offset) : "");
    setItemNote(item?.note ?? "");
    setActiveEditor({ kind: "debit", item });
  }

  function openBufferEditor(item?: CashflowBufferItem) {
    setBufferName(item?.name ?? "");
    setBufferAmount(item ? String(item.amount) : "");
    setBufferAsOf(item?.as_of ?? data.today);
    setBufferNote(item?.note ?? "");
    setActiveEditor({ kind: "buffer", item });
  }

  async function handleBankSubmit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseNonNegativeInt(bankBalanceInput);
    if (parsed === null) {
      setErrorMessage("手動残高は0以上の整数で入力してください。");
      return;
    }
    const ok = await sendMutation(
      {
        action: "update_bank_balance",
        manual_balance: parsed,
        manual_balance_as_of: bankAsOfInput || data.today,
        manual_balance_note: bankNoteInput.trim() || undefined,
      },
      () => `開始銀行残高を ${formatYen(parsed)} に更新しました。`,
    );
    if (ok) setActiveEditor(null);
  }

  async function handleClearManualBankBalance() {
    const ok = await sendMutation(
      {
        action: "update_bank_balance",
        manual_balance: null,
      },
      () => "手動銀行残高を解除し、MF取得残高へ戻しました。",
    );
    if (ok) setActiveEditor(null);
  }

  async function handleIncomeSubmit(event: React.FormEvent) {
    event.preventDefault();
    const parsedAmount = parseNonNegativeInt(itemAmount);
    if (!itemName.trim() || parsedAmount === null || !itemDate) {
      setErrorMessage("項目名・金額（0以上の整数）・日付を入力してください。");
      return;
    }
    const editing = activeEditor?.kind === "income" ? activeEditor.item : undefined;
    const ok = await sendMutation(
      {
        action: "upsert_income",
        ...(editing?.id ? { id: editing.id } : {}),
        ...(editing && !editing.id ? { legacyIndex: editing.index } : {}),
        name: itemName.trim(),
        amount: parsedAmount,
        date: itemDate,
        status: itemStatus,
        note: itemNote.trim() || undefined,
      },
      () => (editing ? "収入予定を更新しました。" : "収入予定を追加しました。"),
    );
    if (ok) setActiveEditor(null);
  }

  async function handleDebitSubmit(event: React.FormEvent) {
    event.preventDefault();
    const parsedAmount = parseNonNegativeInt(itemAmount);
    const parsedOffset = itemPointOffset.trim() ? parseNonNegativeInt(itemPointOffset) : 0;
    if (!itemName.trim() || parsedAmount === null || parsedOffset === null || !itemDate) {
      setErrorMessage("項目名・金額・ポイント充当（0以上の整数）・日付を確認してください。");
      return;
    }
    const editing = activeEditor?.kind === "debit" ? activeEditor.item : undefined;
    const ok = await sendMutation(
      {
        action: "upsert_debit",
        ...(editing?.id ? { id: editing.id } : {}),
        ...(editing && !editing.id ? { legacyIndex: editing.index } : {}),
        name: itemName.trim(),
        amount: parsedAmount,
        date: itemDate,
        status: itemStatus,
        paid: itemPaid,
        point_offset: parsedOffset > 0 ? parsedOffset : undefined,
        note: itemNote.trim() || undefined,
      },
      () => (editing ? "引き落とし予定を更新しました。" : "引き落とし予定を追加しました。"),
    );
    if (ok) setActiveEditor(null);
  }

  async function handleBufferSubmit(event: React.FormEvent) {
    event.preventDefault();
    const parsedAmount = parseNonNegativeInt(bufferAmount);
    if (!bufferName.trim() || parsedAmount === null) {
      setErrorMessage("名称と金額（0以上の整数）を入力してください。");
      return;
    }
    const editing = activeEditor?.kind === "buffer" ? activeEditor.item : undefined;
    const ok = await sendMutation(
      {
        action: "upsert_cash_buffer",
        ...(editing?.id ? { id: editing.id } : {}),
        ...(editing && !editing.id ? { legacyIndex: editing.index } : {}),
        name: bufferName.trim(),
        amount: parsedAmount,
        as_of: bufferAsOf || undefined,
        note: bufferNote.trim() || undefined,
      },
      () => (editing ? "手元バッファを更新しました。" : "手元バッファを追加しました。"),
    );
    if (ok) setActiveEditor(null);
  }

  async function handleQuickToggleStatus(row: CashflowTimelineRow) {
    if (readOnly) return;
    const nextStatus = row.status === "confirmed" ? "estimated" : "confirmed";
    if (row.kind === "income") {
      const target = data.incomes.find((item) => item.key === row.key);
      if (!target) return;
      await sendMutation(
        {
          action: "upsert_income",
          ...(target.id ? { id: target.id } : { legacyIndex: target.index }),
          name: target.name,
          amount: target.amount,
          date: target.date,
          status: nextStatus,
          note: target.note,
        },
        () =>
          `${target.name} を「${nextStatus === "confirmed" ? "確定" : "見込み"}」に変更しました。`,
      );
    } else {
      const target = data.debits.find((item) => item.key === row.key);
      if (!target) return;
      await sendMutation(
        {
          action: "upsert_debit",
          ...(target.id ? { id: target.id } : { legacyIndex: target.index }),
          name: target.name,
          amount: target.amount,
          date: target.date,
          status: nextStatus,
          paid: target.paid,
          point_offset: target.point_offset,
          note: target.note,
        },
        () =>
          `${target.name} を「${nextStatus === "confirmed" ? "確定" : "見込み"}」に変更しました。`,
      );
    }
  }

  async function handleQuickTogglePaid(row: CashflowTimelineRow) {
    if (readOnly || row.kind !== "debit") return;
    const target = data.debits.find((item) => item.key === row.key);
    if (!target) return;
    const nextPaid = !target.paid;
    await sendMutation(
      {
        action: "upsert_debit",
        ...(target.id ? { id: target.id } : { legacyIndex: target.index }),
        name: target.name,
        amount: target.amount,
        date: target.date,
        status: target.status ?? "confirmed",
        paid: nextPaid,
        point_offset: target.point_offset,
        note: target.note,
      },
      () => `${target.name} を「${nextPaid ? "支払済" : "未払"}」に更新しました。`,
    );
  }

  async function handleDeleteRow(row: CashflowTimelineRow) {
    if (readOnly) return;
    const payload =
      row.kind === "income"
        ? {
            action: "delete_income",
            ...(row.id ? { id: row.id } : { legacyIndex: row.index }),
          }
        : {
            action: "delete_debit",
            ...(row.id ? { id: row.id } : { legacyIndex: row.index }),
          };
    await sendMutation(payload, () => `「${row.name}」を削除しました。`);
  }

  async function handleDeleteBuffer(item: CashflowBufferItem) {
    if (readOnly) return;
    await sendMutation(
      {
        action: "delete_cash_buffer",
        ...(item.id ? { id: item.id } : { legacyIndex: item.index }),
      },
      () => `「${item.name}」を削除しました。`,
    );
  }

  async function handleGenerateTemplate() {
    if (readOnly || !/^\d{4}-(0[1-9]|1[0-2])$/.test(templateMonth)) return;
    await sendMutation(
      {
        action: "generate_template",
        targetMonth: templateMonth,
      },
      ({ template }) => {
        if (!template) return `${templateMonth} のテンプレートを生成しました。`;
        const added = template.incomes.length + template.debits.length;
        const skippedCount = template.skipped.length;
        const prefillNotes: string[] = [];
        if (template.prefilled.familyCardHalf !== null) {
          prefillNotes.push(`家族カード半額 ${formatYen(template.prefilled.familyCardHalf)}`);
        }
        if (template.prefilled.saisonCardSpend !== null) {
          prefillNotes.push(`セゾン ${formatYen(template.prefilled.saisonCardSpend)}`);
        }
        const prefillText = prefillNotes.length ? `（MF集計反映: ${prefillNotes.join("・")}）` : "";
        if (added === 0) {
          return `${templateMonth} の標準項目はすべて登録済みです（スキップ ${skippedCount}件）。`;
        }
        return `${templateMonth} のテンプレートを ${added}件 追加しました（既存スキップ ${skippedCount}件）${prefillText}`;
      },
    );
  }

  if (!data.configured && !data.isDemo) {
    return (
      <Card>
        <CardHeader>
          <CardTitle icon={CalendarClock}>資金繰りトラッカーは未設定です</CardTitle>
          <CardDescription>
            環境変数 <code>BUDGET_JSON_PATH</code>{" "}
            を設定すると、開始銀行残高と月次の入出金予定をもとに残高推移を管理できます。
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const isWarning = projection.status === "warning";

  return (
    <div className="space-y-6">
      {/* Status & Template Bar */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          {isWarning ? (
            <Badge variant="destructive" className="gap-1.5 px-3 py-1 text-xs">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              残高不足の警告（最低予測 {formatYen(projection.lowestBalance)}）
            </Badge>
          ) : (
            <Badge variant="success" className="gap-1.5 px-3 py-1 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              安全（期間中の最低残高 {formatYen(projection.lowestBalance)}）
            </Badge>
          )}
          {data.isDemo && (
            <Badge variant="warning" className="px-2.5 py-1 text-xs">
              デモモード（閲覧専用・編集不可）
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="cashflow-template-month"
            className="text-xs font-medium text-muted-foreground"
          >
            対象月
          </label>
          <Input
            id="cashflow-template-month"
            type="month"
            value={templateMonth}
            onChange={(event) => setTemplateMonth(event.target.value)}
            disabled={readOnly || isSaving}
            className="h-8 w-38 text-xs"
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={readOnly || isSaving}
            onClick={handleGenerateTemplate}
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            翌月テンプレート生成
          </Button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <output className="block rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm font-medium text-foreground">
          {statusMessage}
        </output>
      )}

      {/* Summary KPI Cards */}
      <section aria-label="資金繰りサマリー" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle icon={Landmark} className="text-sm">
              開始銀行残高
            </CardTitle>
            <CardDescription className="flex flex-wrap items-center gap-1.5 text-xs">
              <span>{data.startingBalance.bankAccountName ?? "メイン銀行口座"}</span>
              {data.startingBalance.source === "manual" ? (
                <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">
                  手動設定
                </Badge>
              ) : data.startingBalance.source === "mf" ? (
                <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                  MF残高
                </Badge>
              ) : (
                <Badge variant="warning" className="px-1.5 py-0 text-[11px]">
                  未確認
                </Badge>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <p
              className={cn(
                "text-2xl font-bold tabular-nums",
                data.startingBalance.amount < 0 ? "text-balance-negative" : "text-balance-positive",
              )}
            >
              {formatYen(data.startingBalance.amount)}
            </p>
            <p className="text-xs text-muted-foreground">
              {data.startingBalance.asOf
                ? `${formatShortDate(data.startingBalance.asOf)}時点`
                : "基準日未設定"}
              {data.startingBalance.note ? `・${data.startingBalance.note}` : ""}
            </p>
            {data.startingBalance.apiSuspended && data.startingBalance.source === "mf" && (
              <p className="text-xs font-medium text-warning-foreground">
                ※ API停止前のMF残高を使用中
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={readOnly || isSaving || !data.startingBalance.bankAccountId}
              onClick={openBankEditor}
              className="w-full"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              手動残高を更新
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle icon={ArrowUpCircle} className="text-sm">
              予定収入合計
            </CardTitle>
            <CardDescription className="text-xs">期間内の収入予定</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold tabular-nums text-income">
              {formatSignedYen(projection.totalIncomes)}
            </p>
            <p className="text-xs text-muted-foreground">{projection.incomeCount}件</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle icon={ArrowDownCircle} className="text-sm">
              予定引き落とし合計
            </CardTitle>
            <CardDescription className="text-xs">未払・実質引き落とし額</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold tabular-nums text-expense">
              {projection.totalDebits > 0 ? formatSignedYen(-projection.totalDebits) : "0円"}
            </p>
            <p className="text-xs text-muted-foreground">
              未払 {projection.unpaidDebitCount}件
              {projection.paidDebitCount > 0 ? `・支払済 ${projection.paidDebitCount}件` : ""}
              {projection.totalPointOffsets > 0
                ? `（ポイント充当 ${formatYen(projection.totalPointOffsets)}）`
                : ""}
            </p>
          </CardContent>
        </Card>

        <Card className={cn(isWarning && "border-red-300 bg-red-50/40")}>
          <CardHeader className="pb-2">
            <CardTitle icon={CalendarClock} className="text-sm">
              最低予測残高
            </CardTitle>
            <CardDescription className="text-xs">
              {projection.lowestBalanceDate
                ? `${formatShortDate(projection.lowestBalanceDate)} 時点`
                : "対象期間内"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <p
              className={cn(
                "text-2xl font-bold tabular-nums",
                isWarning ? "text-balance-negative" : "text-balance-positive",
              )}
            >
              {formatYen(projection.lowestBalance)}
            </p>
            <div className="flex items-center justify-between gap-2 text-xs">
              {isWarning ? (
                <Badge variant="destructive">残高不足</Badge>
              ) : (
                <Badge variant="success">安全</Badge>
              )}
              <span className="text-muted-foreground">
                期末 {formatYen(projection.endingBalance)}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle icon={Coins} className="text-sm">
              現金・電子マネー残高
            </CardTitle>
            <CardDescription className="text-xs">銀行残高とは別枠の参考値</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold tabular-nums text-balance-positive">
              {formatYen(projection.cashBuffersTotal)}
            </p>
            <p className="text-xs text-muted-foreground">{data.cashBuffers.length}件登録</p>
          </CardContent>
        </Card>
      </section>

      {/* Chronological Running-Balance Timeline */}
      <Card>
        <CardHeader
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={readOnly || isSaving}
                onClick={() => openIncomeEditor()}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                収入を追加
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={readOnly || isSaving}
                onClick={() => openDebitEditor()}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                引き落としを追加
              </Button>
            </div>
          }
        >
          <CardTitle icon={Wallet}>入出金・予測残高タイムライン</CardTitle>
          <CardDescription>
            開始残高から日付昇順に収入（+）・引き落とし（-）を積み上げた予測推移です。残高がマイナスになる行を強調表示します。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Date Window Controls */}
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3 md:flex-row md:items-center md:justify-between">
            <fieldset
              className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0"
              aria-label="表示期間プリセット"
            >
              {(
                [
                  ["default", "標準（〜翌月10日）"],
                  ["current_month", "今月"],
                  ["next_month", "翌月"],
                  ["two_months", "今月〜翌月末"],
                  ["all", "全期間"],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={preset === key ? "default" : "outline"}
                  onClick={() => applyPreset(key)}
                >
                  {label}
                </Button>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label htmlFor="cashflow-start-date" className="text-muted-foreground">
                開始
              </label>
              <Input
                id="cashflow-start-date"
                type="date"
                value={startDate}
                onChange={(event) => {
                  setPreset("custom");
                  setStartDate(event.target.value);
                }}
                className="h-8 w-36 text-xs"
              />
              <span className="text-muted-foreground">〜</span>
              <label htmlFor="cashflow-end-date" className="text-muted-foreground">
                終了
              </label>
              <Input
                id="cashflow-end-date"
                type="date"
                value={endDate}
                onChange={(event) => {
                  setPreset("custom");
                  setEndDate(event.target.value);
                }}
                className="h-8 w-36 text-xs"
              />
            </div>
          </div>

          {/* Scrollable table content must be focusable for keyboard panning on mobile. */}
          {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
          <section
            className="relative w-full overflow-x-auto"
            aria-label="入出金・予測残高タイムライン"
            tabIndex={0}
          >
            <table className="w-full caption-bottom text-sm">
              <TableHeader>
                <TableRow>
                  <TableHead>日付</TableHead>
                  <TableHead>項目名</TableHead>
                  <TableHead>種別</TableHead>
                  <TableHead>状態</TableHead>
                  <TableHead className="text-right">金額</TableHead>
                  <TableHead className="text-right">予測残高</TableHead>
                  <TableHead>メモ</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* Starting balance baseline row */}
                <TableRow className="bg-muted/30 font-medium">
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {formatShortDate(data.startingBalance.asOf ?? data.today)}
                  </TableCell>
                  <TableCell>
                    開始銀行残高
                    {data.startingBalance.bankAccountName
                      ? `（${data.startingBalance.bankAccountName}）`
                      : ""}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">開始残高</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">
                      {data.startingBalance.source === "manual"
                        ? "手動設定"
                        : data.startingBalance.source === "mf"
                          ? "MF取得"
                          : "未確認"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">—</TableCell>
                  <TableCell
                    className={cn(
                      "text-right font-bold tabular-nums",
                      data.startingBalance.amount < 0
                        ? "text-balance-negative"
                        : "text-balance-positive",
                    )}
                  >
                    {formatYen(data.startingBalance.amount)}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {data.startingBalance.note ?? "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="開始銀行残高を編集"
                      disabled={readOnly || isSaving || !data.startingBalance.bankAccountId}
                      onClick={openBankEditor}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </TableCell>
                </TableRow>

                {projection.rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      選択中の期間に表示する入出金予定がありません。期間を変更するか項目を追加してください。
                    </TableCell>
                  </TableRow>
                ) : (
                  projection.rows.map((row) => {
                    const isIncome = row.kind === "income";
                    return (
                      <TableRow
                        key={row.key}
                        data-negative={row.isNegative ? "true" : undefined}
                        className={cn(
                          row.isNegative && "bg-red-50 hover:bg-red-50/90",
                          row.paid && "opacity-75",
                        )}
                      >
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {formatShortDate(row.date)}
                        </TableCell>
                        <TableCell className="font-medium">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={cn(row.paid && "line-through")}>{row.name}</span>
                            {row.paid && <Badge variant="secondary">支払済</Badge>}
                            {row.pointOffset > 0 && (
                              <span className="text-xs text-muted-foreground">
                                （元額 {formatYen(row.amount)} / Pt充当 -
                                {formatYen(row.pointOffset)}）
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={isIncome ? "default" : "outline"}>
                            {isIncome ? "収入" : "引き落とし"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={readOnly || isSaving}
                              onClick={() => handleQuickToggleStatus(row)}
                              title={readOnly ? undefined : "クリックして確定・見込みを切替"}
                              className="cursor-pointer disabled:cursor-default"
                            >
                              <Badge variant={row.status === "confirmed" ? "success" : "warning"}>
                                {row.status === "confirmed" ? "確定" : "見込み"}
                              </Badge>
                            </button>
                            {!isIncome && !readOnly && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={isSaving}
                                onClick={() => handleQuickTogglePaid(row)}
                                className="h-6 px-2 text-xs"
                              >
                                {row.paid ? "未払に戻す" : "支払済にする"}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right font-semibold whitespace-nowrap tabular-nums",
                            row.paid
                              ? "text-muted-foreground"
                              : isIncome
                                ? "text-income"
                                : "text-expense",
                          )}
                        >
                          {row.paid
                            ? "0円（済）"
                            : isIncome
                              ? formatSignedYen(row.effectiveAmount)
                              : formatSignedYen(-row.effectiveAmount)}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right font-bold whitespace-nowrap tabular-nums",
                            row.isNegative ? "text-balance-negative" : "text-balance-positive",
                          )}
                        >
                          <span className="inline-flex items-center gap-1">
                            {row.isNegative && (
                              <AlertTriangle
                                className="h-3.5 w-3.5 text-balance-negative"
                                aria-label="残高不足"
                              />
                            )}
                            {formatYen(row.projectedBalance)}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-xs text-xs text-muted-foreground">
                          {row.note ?? "—"}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`${row.name}を編集`}
                              disabled={readOnly || isSaving}
                              onClick={() => {
                                if (isIncome) {
                                  const found = data.incomes.find((item) => item.key === row.key);
                                  if (found) openIncomeEditor(found);
                                } else {
                                  const found = data.debits.find((item) => item.key === row.key);
                                  if (found) openDebitEditor(found);
                                }
                              }}
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`${row.name}を削除`}
                              disabled={readOnly || isSaving}
                              onClick={() => handleDeleteRow(row)}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </table>
          </section>
        </CardContent>
      </Card>

      {/* Cash Buffers Section */}
      <Card>
        <CardHeader
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={readOnly || isSaving}
              onClick={() => openBufferEditor()}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              バッファを追加
            </Button>
          }
        >
          <CardTitle icon={Coins}>現金・電子マネー残高（参考）</CardTitle>
          <CardDescription>
            銀行引き落とし残高とは別枠で把握している PayPay 残高や現金などのバッファ一覧です。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.cashBuffers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              登録されている手元バッファはありません。
            </p>
          ) : (
            <div className="divide-y rounded-lg border">
              {data.cashBuffers.map((item) => (
                <div
                  key={item.key}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="space-y-0.5">
                    <div className="font-medium">{item.name}</div>
                    <p className="text-xs text-muted-foreground">
                      {item.as_of ? `${formatShortDate(item.as_of)}時点` : "基準日未設定"}
                      {item.note ? `・${item.note}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold tabular-nums text-balance-positive">
                      {formatYen(item.amount)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`${item.name}を編集`}
                      disabled={readOnly || isSaving}
                      onClick={() => openBufferEditor(item)}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`${item.name}を削除`}
                      disabled={readOnly || isSaving}
                      onClick={() => handleDeleteBuffer(item)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bank Balance Edit Dialog */}
      <Dialog
        open={activeEditor?.kind === "bank"}
        onOpenChange={(open) => {
          if (!open) setActiveEditor(null);
        }}
      >
        <DialogContent>
          <div className="flex items-start justify-between gap-2">
            <div>
              <DialogTitle>開始銀行残高を更新</DialogTitle>
              <DialogDescription>
                account_overrides の手動銀行残高を更新します（budget.json に保存されます）。
              </DialogDescription>
            </div>
            <DialogCloseButton />
          </div>
          <form onSubmit={handleBankSubmit} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-bank-balance" className="text-sm font-medium">
                手動残高（円）
              </label>
              <Input
                id="edit-bank-balance"
                inputMode="numeric"
                value={bankBalanceInput}
                onChange={(event) => setBankBalanceInput(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-bank-asof" className="text-sm font-medium">
                確認日
              </label>
              <Input
                id="edit-bank-asof"
                type="date"
                value={bankAsOfInput}
                onChange={(event) => setBankAsOfInput(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-bank-note" className="text-sm font-medium">
                メモ（任意）
              </label>
              <Input
                id="edit-bank-note"
                value={bankNoteInput}
                onChange={(event) => setBankNoteInput(event.target.value)}
                placeholder="例: アプリ確認残高"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {data.startingBalance.manualBalance !== null ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving}
                  onClick={handleClearManualBankBalance}
                >
                  手動設定を解除
                </Button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActiveEditor(null)}
                  disabled={isSaving}
                >
                  キャンセル
                </Button>
                <Button type="submit" disabled={isSaving}>
                  保存
                </Button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Income Add / Edit Dialog */}
      <Dialog
        open={activeEditor?.kind === "income"}
        onOpenChange={(open) => {
          if (!open) setActiveEditor(null);
        }}
      >
        <DialogContent>
          <div className="flex items-start justify-between gap-2">
            <div>
              <DialogTitle>
                {activeEditor?.kind === "income" && activeEditor.item
                  ? "収入予定を編集"
                  : "収入予定を追加"}
              </DialogTitle>
              <DialogDescription>給与や振込予定などの収入項目を登録します。</DialogDescription>
            </div>
            <DialogCloseButton />
          </div>
          <form onSubmit={handleIncomeSubmit} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-income-name" className="text-sm font-medium">
                項目名
              </label>
              <Input
                id="edit-income-name"
                value={itemName}
                onChange={(event) => setItemName(event.target.value)}
                placeholder="例: 給与"
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="edit-income-amount" className="text-sm font-medium">
                  金額（円）
                </label>
                <Input
                  id="edit-income-amount"
                  inputMode="numeric"
                  value={itemAmount}
                  onChange={(event) => setItemAmount(event.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="edit-income-date" className="text-sm font-medium">
                  予定日
                </label>
                <Input
                  id="edit-income-date"
                  type="date"
                  value={itemDate}
                  onChange={(event) => setItemDate(event.target.value)}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-income-status" className="text-sm font-medium">
                状態
              </label>
              <select
                id="edit-income-status"
                value={itemStatus}
                onChange={(event) => setItemStatus(event.target.value as "confirmed" | "estimated")}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="estimated">見込み</option>
                <option value="confirmed">確定</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-income-note" className="text-sm font-medium">
                メモ（任意）
              </label>
              <Input
                id="edit-income-note"
                value={itemNote}
                onChange={(event) => setItemNote(event.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setActiveEditor(null)}
                disabled={isSaving}
              >
                キャンセル
              </Button>
              <Button type="submit" disabled={isSaving}>
                保存
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Debit Add / Edit Dialog */}
      <Dialog
        open={activeEditor?.kind === "debit"}
        onOpenChange={(open) => {
          if (!open) setActiveEditor(null);
        }}
      >
        <DialogContent>
          <div className="flex items-start justify-between gap-2">
            <div>
              <DialogTitle>
                {activeEditor?.kind === "debit" && activeEditor.item
                  ? "引き落とし予定を編集"
                  : "引き落とし予定を追加"}
              </DialogTitle>
              <DialogDescription>
                カード引き落とし・家賃・ローン返済などの支出予定を登録します。
              </DialogDescription>
            </div>
            <DialogCloseButton />
          </div>
          <form onSubmit={handleDebitSubmit} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-debit-name" className="text-sm font-medium">
                項目名
              </label>
              <Input
                id="edit-debit-name"
                value={itemName}
                onChange={(event) => setItemName(event.target.value)}
                placeholder="例: カード A"
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="edit-debit-amount" className="text-sm font-medium">
                  請求金額（円）
                </label>
                <Input
                  id="edit-debit-amount"
                  inputMode="numeric"
                  value={itemAmount}
                  onChange={(event) => setItemAmount(event.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="edit-debit-date" className="text-sm font-medium">
                  引き落とし日
                </label>
                <Input
                  id="edit-debit-date"
                  type="date"
                  value={itemDate}
                  onChange={(event) => setItemDate(event.target.value)}
                  required
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="edit-debit-status" className="text-sm font-medium">
                  状態
                </label>
                <select
                  id="edit-debit-status"
                  value={itemStatus}
                  onChange={(event) =>
                    setItemStatus(event.target.value as "confirmed" | "estimated")
                  }
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="estimated">見込み</option>
                  <option value="confirmed">確定</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="edit-debit-offset" className="text-sm font-medium">
                  ポイント充当額（円・任意）
                </label>
                <Input
                  id="edit-debit-offset"
                  inputMode="numeric"
                  value={itemPointOffset}
                  onChange={(event) => setItemPointOffset(event.target.value)}
                  placeholder="0"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="edit-debit-paid"
                type="checkbox"
                checked={itemPaid}
                onChange={(event) => setItemPaid(event.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              <label htmlFor="edit-debit-paid" className="text-sm font-medium">
                支払済（残高予測から控除しない）
              </label>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-debit-note" className="text-sm font-medium">
                メモ（任意）
              </label>
              <Input
                id="edit-debit-note"
                value={itemNote}
                onChange={(event) => setItemNote(event.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setActiveEditor(null)}
                disabled={isSaving}
              >
                キャンセル
              </Button>
              <Button type="submit" disabled={isSaving}>
                保存
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cash Buffer Add / Edit Dialog */}
      <Dialog
        open={activeEditor?.kind === "buffer"}
        onOpenChange={(open) => {
          if (!open) setActiveEditor(null);
        }}
      >
        <DialogContent>
          <div className="flex items-start justify-between gap-2">
            <div>
              <DialogTitle>
                {activeEditor?.kind === "buffer" && activeEditor.item
                  ? "手元バッファを編集"
                  : "手元バッファを追加"}
              </DialogTitle>
              <DialogDescription>
                電子マネー残高や手元現金などの参考残高を登録します。
              </DialogDescription>
            </div>
            <DialogCloseButton />
          </div>
          <form onSubmit={handleBufferSubmit} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-buffer-name" className="text-sm font-medium">
                名称
              </label>
              <Input
                id="edit-buffer-name"
                value={bufferName}
                onChange={(event) => setBufferName(event.target.value)}
                placeholder="例: 電子マネー残高 A"
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="edit-buffer-amount" className="text-sm font-medium">
                  残高（円）
                </label>
                <Input
                  id="edit-buffer-amount"
                  inputMode="numeric"
                  value={bufferAmount}
                  onChange={(event) => setBufferAmount(event.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="edit-buffer-asof" className="text-sm font-medium">
                  確認日（任意）
                </label>
                <Input
                  id="edit-buffer-asof"
                  type="date"
                  value={bufferAsOf}
                  onChange={(event) => setBufferAsOf(event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-buffer-note" className="text-sm font-medium">
                メモ（任意）
              </label>
              <Input
                id="edit-buffer-note"
                value={bufferNote}
                onChange={(event) => setBufferNote(event.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setActiveEditor(null)}
                disabled={isSaving}
              >
                キャンセル
              </Button>
              <Button type="submit" disabled={isSaving}>
                保存
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
