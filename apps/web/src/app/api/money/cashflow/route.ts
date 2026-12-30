import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import {
  cashflowMutationSchema,
  CashflowStoreError,
  mutateCashflowBudget,
  readCashflowData,
} from "../../../../lib/money/cashflow-store";
import { isSameOriginRequest } from "../../../../lib/request-security";

export const dynamic = "force-dynamic";

function isDemoOrReadOnly(): boolean {
  return process.env.DEMO_MODE === "true" || process.env.VERCEL === "1";
}

function validateMutationRequest(request: Request): NextResponse | null {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "invalid origin" }, { status: 403 });
  }

  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return NextResponse.json({ error: "application/json required" }, { status: 415 });
  }

  return null;
}

export function GET() {
  const data = readCashflowData();
  if (!data.configured && !data.isDemo) {
    return NextResponse.json({ error: "not configured" }, { status: 404 });
  }
  return NextResponse.json(data, {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (isDemoOrReadOnly()) {
    return NextResponse.json({ error: "not available in demo" }, { status: 403 });
  }

  const invalidMutation = validateMutationRequest(request);
  if (invalidMutation) return invalidMutation;

  const rawBody = await request.json().catch(() => null);
  const parsed = cashflowMutationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid request", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const result = await mutateCashflowBudget(parsed.data);
    revalidatePath("/", "layout");
    return NextResponse.json(result, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof CashflowStoreError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "failed to update budget" }, { status: 500 });
  }
}
