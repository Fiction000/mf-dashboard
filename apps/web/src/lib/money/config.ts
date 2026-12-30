import { z } from "zod";

const yen = z.number().int().nonnegative();
const words = z.array(z.string().trim().min(1)).min(1);
const date = z.iso.date();

const balanceSchema = z.object({
  name: z.string().trim().min(1),
  amount: yen,
  as_of: date,
  priority: z.number().int().positive().optional(),
  apr: z.number().nonnegative().max(100).optional(),
  category: z.enum(["priority", "separate"]).optional(),
  note: z.string().trim().min(1).optional(),
});

const incomeSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  amount: yen,
  date,
  status: z.enum(["confirmed", "estimated"]).default("estimated"),
  note: z.string().trim().min(1).optional(),
});

const debitSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  amount: yen,
  date,
  status: z.enum(["confirmed", "estimated"]).optional(),
  paid: z.boolean().optional(),
  point_offset: yen.optional(),
  note: z.string().trim().min(1).optional(),
});

const cashBufferSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  amount: yen,
  as_of: date.optional(),
  note: z.string().trim().min(1).optional(),
});

const additionSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  count: yen,
  note: z.string().trim().min(1).optional(),
});

const transactionAdjustmentSchema = z
  .object({
    action: z.enum(["exclude", "special"]),
    mf_id: z.string().trim().min(1).optional(),
    account: z.number().int().positive().optional(),
    date: date.optional(),
    merchant: z.string().trim().min(1).optional(),
    amount: yen.optional(),
    label: z.string().trim().min(1),
  })
  .refine(
    (item) => Boolean(item.mf_id || item.date || item.merchant || item.amount !== undefined),
    { message: "Adjustment requires at least one matcher" },
  );

const accountOverrideSchema = z.object({
  account: z.number().int().positive(),
  api_suspended: z.boolean().default(false),
  suspended_since: date.optional(),
  reason: z.string().trim().min(1).optional(),
  manual_balance: yen.optional(),
  manual_balance_as_of: date.optional(),
  manual_balance_note: z.string().trim().min(1).optional(),
});

const defenseFundSchema = z.object({
  target: yen,
  current: yen.optional(),
  as_of: date.optional(),
  note: z.string().trim().min(1).optional(),
});

export const budgetSchema = z.object({
  schema_version: z.literal(1),
  family: z.object({
    account: z.number().int().positive(),
    cap: yen,
    buffer: yen,
    special_threshold: yen,
    special_tags: words,
    large_purchase_tags: words,
  }),
  personal: z.object({
    account: z.number().int().positive(),
    cap: yen,
    insurance: yen,
    keywords: words,
  }),
  paypay_cap: yen,
  clusters: z.object({
    digital: yen,
    amazon: yen.optional(),
    convenience: yen,
    visits: yen,
    apple: yen.optional(),
    grocery: yen.optional(),
  }),
  bank_account: z.number().int().positive().optional(),
  balances: z.array(balanceSchema).default([]),
  incomes: z.array(incomeSchema).default([]),
  debits: z.array(debitSchema).default([]),
  cash_buffers: z.array(cashBufferSchema).default([]),
  additions: z.array(additionSchema).default([]),
  transaction_adjustments: z.array(transactionAdjustmentSchema).default([]),
  account_overrides: z.array(accountOverrideSchema).default([]),
  defense_fund: defenseFundSchema.optional(),
});

export type Budget = z.infer<typeof budgetSchema>;
export type IncomeEntry = z.infer<typeof incomeSchema>;
export type DebitConfigEntry = z.infer<typeof debitSchema>;
export type CashBufferEntry = z.infer<typeof cashBufferSchema>;
export type TransactionAdjustment = z.infer<typeof transactionAdjustmentSchema>;
export type AccountOverride = z.infer<typeof accountOverrideSchema>;

export function markdownBudget(text: string) {
  const section = text.split(/^## 確定済みの月予算.*$/m)[1]?.split(/^## /m)[0];
  if (!section) return null;
  const rows = section
    .replaceAll("*", "")
    .replaceAll(",", "")
    .split("\n")
    .map((line) => line.split("|").map((cell) => cell.trim()));
  const row = (label: string) => rows.find((cells) => cells[1]?.includes(label)) ?? [];
  const number = (value: string | undefined, pattern = /(\d+)円/) =>
    Number(value?.match(pattern)?.[1]);
  const family = row("家族カード");
  const personal = row("メルカード");
  const convenience = row("コンビニ");
  const threshold = number(family[3], /(\d+)万円超/);
  const result = budgetSchema.safeParse({
    schema_version: 1,
    family: {
      account: number(family[1], /口座(\d+)/),
      cap: number(family[2]),
      buffer: number(family[3], /バッファ[^\d]*(\d+)円/),
      special_threshold: threshold * 10000 + 1,
      special_tags: ["特別費", "特別な支出"],
      large_purchase_tags: ["旅行", "家電"],
    },
    personal: {
      account: number(personal[1], /口座(\d+)/),
      cap: number(personal[2]),
      insurance: number(personal[3], /保険[^\d]*(\d+)円/),
      keywords: ["保険"],
    },
    paypay_cap: number(row("PayPay")[2]),
    clusters: {
      digital: number(row("AI・SaaS")[2]),
      convenience: number(convenience[2]),
      visits: number(convenience[2], /(\d+)回/),
    },
  });
  return result.success ? result.data : null;
}

const overrideSchema = z.object({
  schema_version: z.literal(1),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  reported_amount: z.number().nonnegative(),
  reported_at: z.iso.datetime({ offset: true }),
  as_of_date: date,
  source: z.literal("heimdal_user_report"),
  note: z.string(),
});
export function monthlyReport(input: unknown, month: string) {
  const parsed = overrideSchema.safeParse(input);
  return parsed.success && parsed.data.month === month && parsed.data.as_of_date.startsWith(month)
    ? parsed.data
    : null;
}

export const loansSchema = z.object({
  reported_on: date,
  items: z.array(
    z.object({
      name: z.string(),
      balance: yen,
      minimum_payment: yen,
      due_day: z.number().int().min(1).max(31),
    }),
  ),
  paypay_balances: z
    .object({
      reported_on: date,
      items: z.array(z.object({ name: z.string(), balance: yen, kind: z.string() })),
    })
    .optional(),
});

export const subscriptionsSchema = z.object({
  items: z.array(
    z.object({
      service: z.string(),
      status_group: z.string(),
      decision: z.string().nullish(),
      action: z.string().nullish(),
      next_renewal: z.string().nullish(),
      nearest_due: z.string().nullish(),
      access_until: z.string().nullish(),
      price_evidence: z.string().nullish(),
      payment_sources: z.array(z.string()).nullish(),
    }),
  ),
});
