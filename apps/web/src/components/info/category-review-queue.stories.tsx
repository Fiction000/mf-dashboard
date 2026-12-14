import type {
  CategoryReviewQueueItem,
  CategoryTaxonomyByType,
} from "@mf-dashboard/db/queries/category-review";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { CategoryReviewQueueClient } from "./category-review-queue.client";

const sampleTaxonomy: CategoryTaxonomyByType = {
  expense: [
    { category: "食費", subCategory: "カフェ" },
    { category: "食費", subCategory: "外食" },
    { category: "食費", subCategory: "食料品" },
    { category: "日用品", subCategory: "日用品" },
    { category: "教養・教育", subCategory: "書籍" },
    { category: "通信費", subCategory: "情報サービス" },
    { category: "その他", subCategory: "雑費" },
  ],
  income: [
    { category: "収入", subCategory: "給与" },
    { category: "収入", subCategory: "事業所得" },
    { category: "収入", subCategory: "その他入金" },
  ],
};

const sampleItems: CategoryReviewQueueItem[] = [
  {
    mfId: "demo-review-1",
    date: "2026-12-10",
    amount: 780,
    type: "expense",
    description: "Roastery Alpha/iD",
    normalizedMerchant: "roastery alpha",
    accountName: "Card A",
    rawCategory: "未分類",
    rawSubCategory: "未分類",
    status: "needs_review",
    isOpaque: false,
    confidence: 0.76,
    topCandidates: [
      { category: "食費", subCategory: "カフェ", probability: 0.76 },
      { category: "食費", subCategory: "外食", probability: 0.19 },
    ],
    merchantTransactionCount: 3,
  },
  {
    mfId: "demo-opaque-1",
    date: "2026-12-09",
    amount: 3480,
    type: "expense",
    description: "AMAZON.CO.JP",
    normalizedMerchant: "amazon.co.jp",
    accountName: "Card A",
    rawCategory: "日用品",
    rawSubCategory: "日用品",
    status: "opaque",
    isOpaque: true,
    confidence: 1,
    topCandidates: [],
    merchantTransactionCount: 5,
  },
  {
    mfId: "demo-abstained-1",
    date: "2026-12-08",
    amount: 12000,
    type: "income",
    description: "振込 User A",
    normalizedMerchant: "振込 user a",
    accountName: "Bank A",
    rawCategory: "未分類",
    rawSubCategory: "未分類",
    status: "abstained",
    isOpaque: false,
    confidence: null,
    topCandidates: [],
    merchantTransactionCount: 1,
  },
];

const meta = {
  title: "Info/CategoryReviewQueue",
  component: CategoryReviewQueueClient,
  tags: ["autodocs"],
  parameters: {
    nextjs: { appDirectory: true },
  },
} satisfies Meta<typeof CategoryReviewQueueClient>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    initialItems: sampleItems,
    taxonomy: sampleTaxonomy,
    allowEditing: true,
  },
};

export const OpaqueOnly: Story = {
  args: {
    initialItems: sampleItems.filter((item) => item.isOpaque),
    taxonomy: sampleTaxonomy,
    allowEditing: true,
  },
};

export const Empty: Story = {
  args: {
    initialItems: [],
    taxonomy: sampleTaxonomy,
    allowEditing: true,
  },
};

export const ReadOnlyDemo: Story = {
  args: {
    initialItems: sampleItems,
    taxonomy: sampleTaxonomy,
    allowEditing: false,
  },
};
