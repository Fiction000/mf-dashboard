import { describe, expect, test } from "vitest";
import { evaluateTier1Rules } from "./rules.js";

describe("Tier 1 deterministic rules", () => {
  test("matches convenience stores, supermarkets, drugstores, transit, insurance", () => {
    expect(evaluateTier1Rules("セブン－イレブン/iD", "expense")).toMatchObject({
      matched: true,
      category: "食費",
      subCategory: "食料品",
    });
    expect(evaluateTier1Rules("みやぎ生協 新寺店/NFC", "expense")).toMatchObject({
      matched: true,
      category: "食費",
      subCategory: "食料品",
    });
    expect(evaluateTier1Rules("イオン東北スーパーマーケット", "expense")).toMatchObject({
      matched: true,
      category: "食費",
      subCategory: "食料品",
    });
    expect(evaluateTier1Rules("トモズ 仙台サンモール店/iD", "expense")).toMatchObject({
      matched: true,
      category: "日用品",
      subCategory: "ドラッグストア",
    });
    expect(evaluateTier1Rules("JR東日本みどりの窓口(びゅうプラザ)", "expense")).toMatchObject({
      matched: true,
      category: "交通費",
      subCategory: "電車",
    });
    expect(evaluateTier1Rules("日本生命保険相互会社", "expense")).toMatchObject({
      matched: true,
      category: "保険",
      subCategory: "生命保険",
    });
  });

  test("matches AI/SaaS/Dev tools and PayPal inner merchants", () => {
    for (const merchant of [
      "ANTHROPIC",
      "CLAUDE.AI SUBSCRIPTION",
      "CURSOR USAGE FEB",
      "DEEPL* SUB 12345",
      "GROK XAI",
      "MIDJOURNEY INC.",
      "SUNO INC.",
      "LINK.COM* NOUS RESEARC",
      "X CORP. PAID FEATURES",
      "GOOGLE CLOUD",
    ]) {
      expect(evaluateTier1Rules(merchant, "expense")).toMatchObject({
        matched: true,
        category: "通信費",
        subCategory: "情報サービス",
      });
    }

    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＰＲＯＴＯＮ", "expense")).toMatchObject({
      matched: true,
      category: "通信費",
      subCategory: "情報サービス",
    });
    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＵＤＥＭＹ", "expense")).toMatchObject({
      matched: true,
      category: "教養・教育",
      subCategory: "習い事",
    });
    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＨＥＬＰＣＯＵＲＳＥＲ", "expense")).toMatchObject({
      matched: true,
      category: "教養・教育",
      subCategory: "習い事",
    });
    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＡＤＯＢＥＳＹＳＴＥＭ", "expense")).toMatchObject({
      matched: true,
      category: "通信費",
      subCategory: "情報サービス",
    });
    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＧＯＯＧＬＥ　ＹＯＵＴＵ", "expense")).toMatchObject(
      {
        matched: true,
        category: "趣味・娯楽",
        subCategory: "映画・音楽・ゲーム",
      },
    );
    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＳＴＡＲＬＩＮＫ　ＳＴＡ", "expense")).toMatchObject(
      {
        matched: true,
        category: "通信費",
        subCategory: "インターネット",
      },
    );
    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＫＯＢＯ", "expense")).toMatchObject({
      matched: true,
      category: "教養・教育",
      subCategory: "書籍",
    });
    expect(evaluateTier1Rules("ＰＡＹＰＡＬ　＊ＮＹ　ＴＩＭＥＳ　ＮＹＴ", "expense")).toMatchObject(
      {
        matched: true,
        category: "教養・教育",
        subCategory: "新聞",
      },
    );
  });

  test("routes opaque gateways (Amazon, Apple, PayPay, PayPal Wallet) to opaque instead of guessing", () => {
    for (const merchant of [
      "AMAZON.CO.JP",
      "Ａｍａｚｏｎ　Ｍａｒｋｅｔ　Ｐｌａｃｅ",
      "ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
      "[キャンセル]ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
      "購入 PT - APPLEGOOGLE",
      "PayPay",
      "ＰａｙＰａｌ　Ｗａｌｌｅｔ",
    ]) {
      expect(evaluateTier1Rules(merchant, "expense")).toMatchObject({
        matched: false,
        opaque: true,
      });
    }
  });

  test("matches local ATM and bank interest rules by txType", () => {
    expect(evaluateTier1Rules("ATM セブン銀行", "expense")).toMatchObject({
      matched: true,
      category: "現金・カード",
      subCategory: "ATM引き出し",
    });
    expect(evaluateTier1Rules("ATM ローソン", "income")).toMatchObject({
      matched: true,
      category: "収入",
      subCategory: "その他入金",
    });
    expect(evaluateTier1Rules("利息", "income")).toMatchObject({
      matched: true,
      category: "収入",
      subCategory: "その他入金",
    });
  });

  test("classifies card repayments and wallet transfers as 振替 to prevent double counting", () => {
    for (const descriptor of [
      "口座振替 PayPayカード",
      "口座振替 ＰａｙＰａｙカード",
      "口座振替 PayPay",
      "フリカエ メルペイ",
      "口座振替 セゾン",
      "ライフカード (カ",
    ]) {
      expect(evaluateTier1Rules(descriptor, "expense")).toMatchObject({
        matched: true,
        category: "振替",
        subCategory: "カード返済・口座移動",
      });
    }
  });
});
