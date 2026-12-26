import { NextResponse } from "next/server";
import { readMoney } from "../../../../lib/money/read";

export const dynamic = "force-dynamic";

export function GET() {
  const data = readMoney();
  if (data === undefined) {
    return NextResponse.json({ error: "not configured" }, { status: 404 });
  }
  if (!data) {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  return NextResponse.json(data, {
    headers: { "cache-control": "no-store" },
  });
}
