"use client";

import { useState } from "react";
import type { AdjustedItem, summarize } from "../lib/money/summary";
import { Balance, Gauge, shortDate, yen } from "./money-format";

type FamilyData = Omit<
  ReturnType<typeof summarize>["family"],
  "specialItems" | "excludedItems" | "excludedTotal"
> & {
  specialItems?: AdjustedItem[];
  excludedItems?: AdjustedItem[];
  excludedTotal?: number;
};

export function FamilyBudget({
  family,
  remainingDays,
}: {
  family: FamilyData;
  remainingDays: number;
}) {
  const [half, setHalf] = useState(false);
  const share = (amount: number | null, round = Math.ceil) => {
    if (amount === null) return null;
    const value = half ? round(amount / 2) : amount;
    return value === 0 ? 0 : value;
  };
  const daily =
    family.balance === null ? null : Math.max(0, Math.floor(family.balance / remainingDays));
  const specialItems = family.specialItems ?? [];
  const excludedItems = family.excludedItems ?? [];
  const excludedTotal = family.excludedTotal ?? 0;

  return (
    <section className="min-w-0 space-y-3 p-4 lg:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="font-bold">家族カードの日常枠</h3>
        <span className="text-xs text-muted-foreground">
          {family.coverage ? shortDate(family.coverage) + "利用分まで" : "今月の明細なし"}
        </span>
      </div>
      <div className="inline-flex rounded-lg bg-muted p-1 text-sm">
        {["全額", "ひとり分（半額）"].map((label, index) => (
          <button
            key={label}
            type="button"
            aria-pressed={half === (index === 1)}
            className="min-h-9 rounded-md px-3 aria-pressed:bg-card aria-pressed:font-bold aria-pressed:shadow-sm"
            onClick={() => setHalf(index === 1)}
          >
            {label}
          </button>
        ))}
      </div>
      {half && (
        <p className="text-xs text-muted-foreground">
          半額にしたときの端数は、支出と月上限では切り上げ、残額と1日上限では切り捨てます。
        </p>
      )}
      <div aria-live="polite" className="flex flex-wrap justify-between gap-2">
        <div>
          <p className="text-sm">実質残額</p>
          <strong className="text-3xl tracking-tight">
            <Balance amount={share(family.balance, Math.floor)} />
          </strong>
        </div>
        <div className="text-right">
          <p className="text-xs">今日〜月末の1日上限</p>
          <strong className="text-2xl">{yen(share(daily, Math.floor))}</strong>
        </div>
      </div>
      {family.ordinary !== null && (
        <Gauge used={family.ordinary + family.buffer} cap={family.cap} />
      )}
      <dl className="grid grid-cols-3 gap-1 text-xs text-muted-foreground">
        {(
          [
            ["月上限", family.cap],
            ["日常費", family.ordinary],
            ["未反映分の控除", family.buffer],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="mt-1 text-sm font-semibold text-foreground">{yen(share(value))}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1 border-t pt-2 text-sm">
        <p className="flex flex-wrap items-baseline justify-between gap-1">
          <span>別枠の特別費</span>
          <strong className="text-expense">{yen(share(family.special))}</strong>
        </p>
        {specialItems.length > 0 && (
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {specialItems.map((item, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-2">
                <span>
                  {shortDate(item.date)} {item.label}
                </span>
                <span>{yen(share(item.amount))}</span>
              </li>
            ))}
          </ul>
        )}
        {excludedTotal > 0 && (
          <p className="text-xs text-muted-foreground">
            除外（立替等） {yen(share(excludedTotal))}（
            {excludedItems.map((item) => `${shortDate(item.date)} ${item.label}`).join("・")}）
          </p>
        )}
      </div>
    </section>
  );
}
