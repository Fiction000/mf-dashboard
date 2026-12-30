import { readCashflowData } from "../../lib/money/cashflow-store";
import { CashflowTrackerClient } from "./cashflow-tracker.client";

export function CashflowTracker() {
  const data = readCashflowData();
  return <CashflowTrackerClient initialData={data} />;
}
