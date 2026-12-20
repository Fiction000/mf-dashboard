import { readMoney } from "../lib/money/read";
import { FamilyBudget } from "./family-budget";
import { Balance, Gauge, shortDate, yen } from "./money-format";

const labels = {
  digital: "AI・SaaS・デジタル",
  amazon: "Amazon",
  convenience: "コンビニ",
  apple: "Apple 課金",
  grocery: "スーパー・ドラッグ",
};

export function MoneyDashboard() {
  const data = readMoney();
  if (data === undefined) return null;
  if (!data) return <p role="alert">予算または明細を読み込めません。残額は未確認です。</p>;
  const { errors, missing, personal, pay, commitments, subscriptions } = data;
  const renewalRows = subscriptions?.map((item, i) => (
    <li key={i} className="space-y-1 py-3 text-sm">
      <div className="flex flex-wrap justify-between gap-1">
        <strong>{item.service}</strong>
        <span
          className={item.soon ? "rounded bg-warning px-2 font-bold text-warning-foreground" : ""}
        >
          {item.unresolved && "要確認　"}
          {item.date ?? "期日不明"}
        </span>
      </div>
      <p>{item.price || "価格不明"}</p>
      <p className="text-xs text-muted-foreground">
        {item.source || "支払元不明"}　{item.action}
      </p>
    </li>
  ));
  const lag = pay.coverage
    ? `明細は${shortDate(pay.coverage)}まで・${pay.lag}日分未反映`
    : "明細を取得できません";
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{shortDate(data.today)} 時点で使える額</h2>
        <span className="rounded-md bg-warning px-2 py-1 text-xs font-semibold text-warning-foreground">
          MF エラー {errors}口座・未取得 {missing}口座
        </span>
      </div>
      {data.budgetFallback && (
        <p
          role="alert"
          className="rounded-md bg-warning p-3 text-sm font-medium text-warning-foreground"
        >
          budget.json を読み込めなかったため、Budget.md の予算を表示しています。
        </p>
      )}
      <div className="grid rounded-xl border bg-card shadow-sm lg:grid-cols-[1.15fr_1fr]">
        <FamilyBudget family={data.family} remainingDays={data.remainingDays} />
        <section className="grid content-center gap-3 border-t p-4 lg:border-t-0 lg:border-l lg:p-6">
          <h3 className="font-bold">個人変動枠</h3>
          {(
            [
              ["メルカード", personal],
              ["PayPay 一括", pay],
            ] as const
          ).map(([name, card]) => (
            <div key={name} className="space-y-1 border-t pt-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <strong>{name}</strong>
                <span>
                  残り{" "}
                  <strong className="text-xl">
                    <Balance amount={card.balance} />
                  </strong>
                </span>
              </div>
              <p>
                利用額 {yen(card.spent)} ／ 上限 {yen(card.cap)}
              </p>
              <p className="text-xs text-muted-foreground">
                {"insurance" in card
                  ? `${card.coverage ? shortDate(card.coverage) + "まで・" : ""}保険 ${yen(card.insurance)} ${card.spent === null ? "未確認" : card.posted ? "計上済" : "予約控除済"}`
                  : card.reported
                    ? `月中速報 ${shortDate(card.reported)}申告`
                    : lag}
              </p>
            </div>
          ))}
        </section>
      </div>
      <section className="space-y-3 rounded-xl border bg-card p-4 text-sm">
        <h2 className="font-bold">引き落としと連携状況</h2>
        {data.urgent && (
          <p role="alert" className="rounded-md bg-red-50 p-3 font-bold text-red-800">
            メイン口座が連携エラーです。
            {data.bankDate
              ? `最終更新（${data.bankDate}）から48時間を超えました。`
              : "最終更新日時を確認できません。"}
            {data.payWeek && "給与の振り込みと引き落としが近いため、銀行の残高を確認してください。"}
          </p>
        )}
        <p>
          PayPay {lag}　今月の新規分割・リボ・定額 {pay.additions}件
          {!pay.confirmed ? "（未確認分あり）" : !pay.additions ? "・0件を継続中" : ""}
        </p>
        <div className="flex flex-wrap items-baseline justify-between gap-1 border-t pt-3">
          <strong>
            {shortDate(commitments.date)} {commitments.due.length ? "引き落とし" : "引き落とし期間"}
            まであと{commitments.days}日
          </strong>
          <span>
            25日〜月末の引き落とし予定額 <b className="text-lg">{yen(commitments.total)}</b>
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          確認できた分の概算です。
          {!commitments.loanDate ? "借入情報なし。" : `借入情報は${commitments.loanDate}時点。`}
          {!commitments.hasBill
            ? "PayPay請求額は未取得。"
            : `PayPay の支払額が不明な明細は${commitments.unknown}件。`}
        </p>
        <details>
          <summary className="cursor-pointer font-medium">引き落としの内訳と借入残高</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <ul>
              {commitments.due.map((d, i) => (
                <li className="flex justify-between gap-2" key={i}>
                  {shortDate(d.date)} {d.name}
                  <span>{yen(d.amount)}</span>
                </li>
              ))}
            </ul>
            <ul>
              {commitments.balances.map((b) => (
                <li className="flex justify-between gap-2" key={b.name}>
                  {b.name}（{b.as_of}）
                  <span className="text-balance-negative">{yen(b.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      </section>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <section className="rounded-xl border bg-card p-4">
          <h2 className="font-bold">3枚のカードで見る主な支出</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            全額で集計・MF エラー {errors}口座／未取得 {missing}口座
            {pay.partial && "・PayPay未反映"}
          </p>
          {data.clusters.map((c) => (
            <div className="mt-3 space-y-2 border-t pt-3 text-sm" key={c.key}>
              <div className="flex flex-wrap justify-between gap-1">
                <strong>{labels[c.key]}</strong>
                <span>
                  {c.count}回{c.key === "convenience" && `／目標${data.visits}回`}　
                  <b className="text-expense">{yen(c.amount)}</b>
                </span>
              </div>
              <Gauge used={c.amount} cap={c.cap ?? Math.max(c.previous, c.amount)} />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>{c.cap === undefined ? "上限未設定・前月と比較" : "上限 " + yen(c.cap)}</span>
                <span>前月 {yen(c.previous)}</span>
              </div>
            </div>
          ))}
        </section>
        <section className="rounded-xl border bg-card p-4">
          <h2 className="font-bold">30日以内の更新・要確認のサブスク</h2>
          {!subscriptions ? (
            <p>台帳を読み込めません。</p>
          ) : subscriptions.length === 0 ? (
            <p>該当する契約はありません。</p>
          ) : (
            <>
              <ul className="mt-3 divide-y border-t">{renewalRows?.slice(0, 4)}</ul>
              {subscriptions.length > 4 && (
                <details className="border-t pt-3">
                  <summary className="cursor-pointer text-sm font-medium">
                    残り{subscriptions.length - 4}件を表示
                  </summary>
                  <ul className="divide-y">{renewalRows?.slice(4)}</ul>
                </details>
              )}
            </>
          )}
        </section>
      </div>
      <h2 className="text-lg font-bold">資産と収支</h2>
    </div>
  );
}
