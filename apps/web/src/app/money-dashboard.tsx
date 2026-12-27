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
  const {
    errors,
    apiSuspendedCount,
    missing,
    personal,
    pay,
    commitments,
    subscriptions,
    bank,
    defenseFund,
    transferExcluded,
  } = data;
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
  const showProgressSection = Boolean(defenseFund) || commitments.balances.length > 0;

  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{shortDate(data.today)} 時点で使える額</h2>
        <span className="rounded-md bg-warning px-2 py-1 text-xs font-semibold text-warning-foreground">
          MF エラー {errors}口座
          {apiSuspendedCount > 0 ? `（API停止中 ${apiSuspendedCount}口座）` : ""}・未取得 {missing}
          口座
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
              {"excludedTotal" in card && card.excludedTotal > 0 && (
                <p className="text-xs text-muted-foreground">
                  除外（立替等） {yen(card.excludedTotal)}（
                  {card.excludedItems
                    .map((item) => `${shortDate(item.date)} ${item.label} ${yen(item.amount)}`)
                    .join("・")}
                  ）
                </p>
              )}
            </div>
          ))}
        </section>
      </div>

      {showProgressSection && (
        <div className="grid items-start gap-5 xl:grid-cols-2">
          {defenseFund && (
            <section className="space-y-3 rounded-xl border bg-card p-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-bold">生活防衛資金の進捗</h2>
                {defenseFund.asOf && (
                  <span className="text-xs text-muted-foreground">
                    {shortDate(defenseFund.asOf)}時点
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="text-xs text-muted-foreground">現在目安 ／ 目標</p>
                  <p className="mt-0.5">
                    <strong className="text-2xl text-balance-positive">
                      {yen(defenseFund.current)}
                    </strong>{" "}
                    <span className="text-muted-foreground">／ {yen(defenseFund.target)}</span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">目標まで</p>
                  <strong className="text-lg">
                    {defenseFund.remaining === null
                      ? "未確認"
                      : defenseFund.remaining === 0
                        ? "達成"
                        : `あと ${yen(defenseFund.remaining)}`}
                  </strong>
                </div>
              </div>
              {defenseFund.progressPct !== null && (
                <div className="space-y-1">
                  <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full ${defenseFund.remaining === 0 ? "bg-success" : "bg-primary"}`}
                      style={{ width: `${defenseFund.progressPct}%` }}
                    />
                  </div>
                  <p className="text-right text-xs font-semibold text-muted-foreground">
                    達成率 {defenseFund.progressPct}%
                  </p>
                </div>
              )}
              {defenseFund.note && (
                <p className="text-xs text-muted-foreground">{defenseFund.note}</p>
              )}
            </section>
          )}

          {commitments.balances.length > 0 && (
            <section className="space-y-3 rounded-xl border bg-card p-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-bold">借入残高・返済優先順</h2>
                <strong className="text-lg text-balance-negative">
                  計 {yen(commitments.debtTotals.total)}
                </strong>
              </div>
              {commitments.debtTotals.separate > 0 && (
                <p className="text-xs text-muted-foreground">
                  優先返済 {yen(commitments.debtTotals.priority)}・別枠{" "}
                  {yen(commitments.debtTotals.separate)}
                </p>
              )}
              <ul className="divide-y border-t">
                {commitments.balances.map((b) => (
                  <li key={b.name} className="space-y-0.5 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-1.5">
                        {b.category === "separate" ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold text-muted-foreground">
                            別枠
                          </span>
                        ) : b.priority !== undefined ? (
                          <span className="rounded bg-warning px-1.5 py-0.5 text-xs font-semibold text-warning-foreground">
                            優先{b.priority}
                          </span>
                        ) : null}
                        <strong>{b.name}</strong>
                        {b.apr !== undefined && (
                          <span className="text-xs text-muted-foreground">{b.apr}%</span>
                        )}
                      </span>
                      <span className="font-semibold text-balance-negative">{yen(b.amount)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {b.as_of}時点{b.note ? `・${b.note}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      <section className="space-y-3 rounded-xl border bg-card p-4 text-sm">
        <h2 className="font-bold">引き落としと連携状況</h2>
        {bank?.apiSuspended && (
          <div className="space-y-1 rounded-md border border-warning-foreground/20 bg-warning p-3 text-warning-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-card px-2 py-0.5 text-xs font-bold text-warning-foreground">
                API停止中
              </span>
              <strong>
                {bank.name ?? `口座${bank.accountId}`}
                {bank.suspendedSince ? `（${shortDate(bank.suspendedSince)}〜）` : ""}
              </strong>
            </div>
            {bank.reason && <p className="text-xs">{bank.reason}</p>}
            {bank.manualBalance !== null ? (
              <p>
                手動残高 <strong>{yen(bank.manualBalance)}</strong>
                {bank.manualBalanceAsOf ? `（${shortDate(bank.manualBalanceAsOf)}時点` : "（"}
                {bank.manualBalanceNote ? `・${bank.manualBalanceNote}）` : "）"}
                {bank.mfBalance !== null && (
                  <span className="ml-2 text-xs">
                    ※ MF旧残高 {yen(bank.mfBalance)}
                    {bank.mfUpdatedDate ? `（${bank.mfUpdatedDate}時点）` : ""}は停止前の値
                  </span>
                )}
              </p>
            ) : (
              <p className="text-xs">
                {bank.mfBalance !== null
                  ? `MF上の残高 ${yen(bank.mfBalance)}（${bank.mfUpdatedDate ?? "更新日不明"}時点）はAPI停止前の古い残高です。現在残高は未確認のため、必要に応じて budget.json で手動上書きしてください。`
                  : "現在残高は未確認です。必要に応じて budget.json で手動残高を上書きしてください。"}
              </p>
            )}
          </div>
        )}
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
        {commitments.due.length > 0 && (
          <ul className="space-y-1 rounded-lg bg-muted/50 p-3">
            {commitments.due.map((d, i) => (
              <li className="flex flex-wrap items-center justify-between gap-2" key={i}>
                <span>
                  {shortDate(d.date)} {d.name}
                  {d.status === "estimated" && (
                    <span className="ml-1.5 rounded bg-warning px-1.5 py-0.5 text-xs font-medium text-warning-foreground">
                      見込み
                    </span>
                  )}
                  {d.note && <span className="ml-1.5 text-xs text-muted-foreground">{d.note}</span>}
                </span>
                <span className="font-semibold">{yen(d.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          確認できた分の概算です。
          {!commitments.loanDate ? "借入情報なし。" : `借入情報は${commitments.loanDate}時点。`}
          {!commitments.hasBill
            ? "PayPay請求額は未取得。"
            : `PayPay の支払額が不明な明細は${commitments.unknown}件。`}
        </p>
        {commitments.nextMonth.due.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <strong>{commitments.nextMonth.month} の引き落とし見込み</strong>
              <span className="font-semibold">{yen(commitments.nextMonth.total)}</span>
            </div>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {commitments.nextMonth.due.map((d, i) => (
                <li
                  key={i}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                >
                  <span>
                    {shortDate(d.date)} {d.name}
                    {d.status === "estimated" && (
                      <span className="ml-1 rounded bg-warning px-1 py-0.5 font-medium text-warning-foreground">
                        見込み
                      </span>
                    )}
                  </span>
                  <span className="font-semibold">{yen(d.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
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
      <div className="space-y-1">
        <h2 className="text-lg font-bold">資産と収支</h2>
        {transferExcluded && transferExcluded.total > 0 && (
          <details className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">
              振替カテゴリとして今月の実支出から除外: {yen(transferExcluded.total)}（
              {transferExcluded.count}件）
            </summary>
            <ul className="mt-2 space-y-1 border-t pt-2">
              {transferExcluded.items.map((item, idx) => (
                <li key={idx} className="flex flex-wrap justify-between gap-2">
                  <span>
                    {shortDate(item.date)} [{item.label}] {item.merchant}
                  </span>
                  <span className="tabular-nums text-transfer">{yen(item.amount)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {bank?.apiSuspended && bank.mfBalance !== null && (
          <p className="text-xs text-muted-foreground">
            ※ 下の MF 資産集計には {bank.name ?? `口座${bank.accountId}`} のAPI停止前残高（
            {yen(bank.mfBalance)}
            {bank.mfUpdatedDate ? `・${bank.mfUpdatedDate}時点` : ""}）が含まれます。
          </p>
        )}
      </div>
    </div>
  );
}
