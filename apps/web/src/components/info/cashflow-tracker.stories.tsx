import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { createDemoCashflowData, type CashflowPageData } from "../../lib/money/cashflow";
import { CashflowTrackerClient } from "./cashflow-tracker.client";

const baseSafeData: CashflowPageData = {
  ...createDemoCashflowData("2026-04-20"),
  isDemo: false,
  readOnly: false,
};

const warningData: CashflowPageData = {
  ...baseSafeData,
  startingBalance: {
    ...baseSafeData.startingBalance,
    amount: 45000,
    manualBalance: 45000,
    note: "引落前の現在残高",
  },
  debits: [
    {
      id: "warn-deb-1",
      key: "deb:warn-deb-1",
      index: 0,
      name: "先行引き落とし",
      amount: 62000,
      date: "2026-04-22",
      status: "confirmed",
      note: "給与前に残高不足",
    },
    ...baseSafeData.debits.map((item, idx) => ({ ...item, index: idx + 1 })),
  ],
};

const unconfiguredData: CashflowPageData = {
  configured: false,
  isDemo: false,
  readOnly: true,
  today: "2026-04-20",
  defaultWindow: { startDate: "2026-04-20", endDate: "2026-05-10" },
  startingBalance: {
    amount: 0,
    source: "none",
    asOf: null,
    bankAccountId: null,
    mfBalance: null,
    apiSuspended: false,
    manualBalance: null,
  },
  incomes: [],
  debits: [],
  cashBuffers: [],
};

const meta = {
  title: "Info/CashflowTracker",
  component: CashflowTrackerClient,
  tags: ["autodocs"],
  parameters: {
    nextjs: { appDirectory: true },
  },
} satisfies Meta<typeof CashflowTrackerClient>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SafeDefault: Story = {
  args: {
    initialData: baseSafeData,
  },
};

export const WarningShortfall: Story = {
  args: {
    initialData: warningData,
  },
};

export const DemoReadOnly: Story = {
  args: {
    initialData: createDemoCashflowData("2026-04-20"),
  },
};

export const Unconfigured: Story = {
  args: {
    initialData: unconfiguredData,
  },
};
