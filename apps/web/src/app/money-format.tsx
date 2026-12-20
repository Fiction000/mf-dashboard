export function yen(value: number | null) {
  return value === null ? "未確認" : value.toLocaleString("ja-JP") + "円";
}
export function shortDate(value: string | null) {
  return value ? value.slice(5).replace("-", "/") : "日付不明";
}
export function Balance({ amount }: { amount: number | null }) {
  return (
    <span
      className={
        amount === null
          ? "text-muted-foreground"
          : amount < 0
            ? "text-balance-negative"
            : "text-balance-positive"
      }
    >
      {yen(amount)}
    </span>
  );
}
export function Gauge({ used, cap }: { used: number; cap: number }) {
  const ratio = cap ? used / cap : used > 0 ? 1 : 0;
  return (
    <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
      <div
        className={`h-full rounded-full ${ratio >= 1 ? "bg-destructive" : ratio >= 0.8 ? "bg-amber-500" : "bg-success"}`}
        style={{ width: Math.min(100, Math.max(0, ratio * 100)) + "%" }}
      />
    </div>
  );
}
