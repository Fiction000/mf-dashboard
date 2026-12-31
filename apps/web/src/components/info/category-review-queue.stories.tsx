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
    { category: "住宅", subCategory: "家賃・地代" },
    { category: "その他", subCategory: "雑費" },
    { category: "振替", subCategory: "カード返済・口座移動" },
    { category: "振替", subCategory: "家族精算" },
    { category: "振替", subCategory: "その他振替" },
  ],
  income: [
    { category: "収入", subCategory: "給与" },
    { category: "収入", subCategory: "事業所得" },
    { category: "収入", subCategory: "その他入金" },
    { category: "振替", subCategory: "カード返済・口座移動" },
    { category: "振替", subCategory: "家族精算" },
    { category: "振替", subCategory: "その他振替" },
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
    initialRules: [
      {
        id: 1,
        matchType: "exact_normalized",
        pattern: "振込*user a",
        txType: "any",
        category: "振替",
        subCategory: "カード返済・口座移動",
      },
      {
        id: 2,
        matchType: "exact_normalized",
        pattern: "ことら送金 user b",
        txType: "any",
        category: "振替",
        subCategory: "家族精算",
      },
    ],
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

export const WithAppleHints: Story = {
  name: "Apple領収書ヒント付き",
  args: {
    initialItems: [
      {
        mfId: "demo-apple-matched",
        date: "2026-12-02",
        amount: 1500,
        type: "expense",
        description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
        normalizedMerchant: "apple com bill",
        accountName: "Card A",
        rawCategory: "通信費",
        rawSubCategory: "その他通信費",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 2,
      },
      {
        mfId: "demo-apple-unmatched",
        date: "2026-08-15",
        amount: 480,
        type: "expense",
        description: "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
        normalizedMerchant: "apple com bill",
        accountName: "Card A",
        rawCategory: "通信費",
        rawSubCategory: "その他通信費",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 2,
      },
    ],
    taxonomy: {
      ...sampleTaxonomy,
      expense: [...sampleTaxonomy.expense, { category: "デジタル", subCategory: "アプリ課金" }],
    },
    appleHints: {
      "demo-apple-matched": {
        matched: true,
        receiptDate: "2026-12-02",
        dayDiff: 0,
        items: [{ app: "Sample Cloud Notes", plan: "年額プラン", amountYen: 1500 }],
        recommendedCategory: "通信費",
        recommendedSubCategory: "情報サービス",
      },
      "demo-apple-unmatched": {
        matched: false,
        items: [],
        recommendedCategory: "デジタル",
        recommendedSubCategory: "アプリ課金",
      },
    },
    allowEditing: true,
  },
};

export const WithAmazonHints: Story = {
  name: "Amazon注文ヒント付き",
  args: {
    initialItems: [
      {
        mfId: "demo-amazon-physical",
        date: "2026-12-10",
        amount: 1443,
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
        merchantTransactionCount: 4,
      },
      {
        mfId: "demo-amazon-digital",
        date: "2026-12-10",
        amount: 1650,
        type: "expense",
        description: "Amazon Market Place",
        normalizedMerchant: "amazon market place",
        accountName: "Card A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 2,
      },
      {
        mfId: "demo-amazon-split",
        date: "2026-12-11",
        amount: 1362,
        type: "expense",
        description: "アマゾン",
        normalizedMerchant: "アマゾン",
        accountName: "Card A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 2,
      },
      {
        mfId: "demo-amazon-unmatched",
        date: "2026-11-01",
        amount: 2480,
        type: "expense",
        description: "AMAZON.CO.JP",
        normalizedMerchant: "amazon.co.jp",
        accountName: "Card A",
        rawCategory: "未分類",
        rawSubCategory: "未分類",
        status: "opaque",
        isOpaque: true,
        confidence: 1,
        topCandidates: [],
        merchantTransactionCount: 4,
      },
    ],
    taxonomy: sampleTaxonomy,
    amazonHints: {
      "demo-amazon-physical": {
        matched: true,
        orderDate: "2026-12-08",
        dayDiff: 2,
        kind: "physical",
        matchType: "total",
        confidence: "high",
        orderTotalAmount: 1443,
        orderItemCount: 1,
        items: ["サンプル天然水 ラベルレス 2L×9本"],
        recommendedCategory: "食費",
        recommendedSubCategory: "食料品",
        categoryMatchedByRule: true,
      },
      "demo-amazon-digital": {
        matched: true,
        orderDate: "2026-12-10",
        dayDiff: 0,
        kind: "digital",
        matchType: "total",
        confidence: "high",
        orderTotalAmount: 1650,
        orderItemCount: 1,
        items: ["実践 TypeScript 入門 (Kindle版)"],
        recommendedCategory: "教養・教育",
        recommendedSubCategory: "書籍",
        categoryMatchedByRule: true,
      },
      "demo-amazon-split": {
        matched: true,
        orderDate: "2026-12-09",
        dayDiff: 2,
        kind: "physical",
        matchType: "item_split",
        confidence: "medium",
        orderTotalAmount: 2916,
        orderItemCount: 2,
        items: ["サンプル ペーパータオル 6ロール"],
        recommendedCategory: "日用品",
        recommendedSubCategory: "日用品",
        categoryMatchedByRule: true,
      },
      "demo-amazon-unmatched": {
        matched: false,
        items: [],
        recommendedCategory: "その他",
        recommendedSubCategory: "雑費",
        categoryMatchedByRule: false,
      },
    },
    allowEditing: true,
  },
};
