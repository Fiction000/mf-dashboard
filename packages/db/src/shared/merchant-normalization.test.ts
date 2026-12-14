import { describe, expect, test } from "vitest";
import {
  extractPaypalMerchant,
  normalizeMerchant,
  normalizeMerchantKey,
} from "./merchant-normalization";

describe("normalizeMerchant", () => {
  test("NFKC, lowercase, dash unification, and whitespace collapsing", () => {
    expect(normalizeMerchant("ＡＭＡＺＯＮ．ＣＯ．ＪＰ")).toEqual({
      normalized: "amazon.co.jp",
      isRefund: false,
      raw: "ＡＭＡＺＯＮ．ＣＯ．ＪＰ",
    });

    expect(normalizeMerchant("セブン－イレブン")).toEqual({
      normalized: "セブン-イレブン",
      isRefund: false,
      raw: "セブン－イレブン",
    });

    expect(normalizeMerchant("セブンーイレブン")).toEqual({
      normalized: "セブン-イレブン",
      isRefund: false,
      raw: "セブンーイレブン",
    });

    expect(normalizeMerchant("セブン−イレブン")).toEqual({
      normalized: "セブン-イレブン",
      isRefund: false,
      raw: "セブン−イレブン",
    });
  });

  test("strips [キャンセル] and (返品) and marks isRefund = true", () => {
    expect(normalizeMerchant("[キャンセル]ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ")).toEqual({
      normalized: "apple com bill",
      isRefund: true,
      raw: "[キャンセル]ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
    });

    expect(normalizeMerchant("セブン-イレブン (返品)")).toEqual({
      normalized: "セブン-イレブン",
      isRefund: true,
      raw: "セブン-イレブン (返品)",
    });
  });

  test("strips /iD, iD/, /NFC, SQ *, and LINK.COM* wrappers", () => {
    expect(normalizeMerchantKey("セブン-イレブン/iD")).toBe("セブン-イレブン");
    expect(normalizeMerchantKey("iD/Shop A /iD")).toBe("shop a");
    expect(normalizeMerchantKey("Supermarket A/NFC")).toBe("supermarket a");
    expect(normalizeMerchantKey("ＳＱ＊Bookstore A")).toBe("bookstore a");
    expect(normalizeMerchantKey("SQ *Cafe B")).toBe("cafe b");
    expect(normalizeMerchantKey("LINK.COM* SERVICE C")).toBe("service c");
  });

  test("handles empty or null descriptions safely", () => {
    expect(normalizeMerchant(null)).toEqual({ normalized: "", isRefund: false, raw: "" });
    expect(normalizeMerchant("   ")).toEqual({ normalized: "", isRefund: false, raw: "   " });
  });
});

describe("extractPaypalMerchant", () => {
  test("extracts inner merchant from ASCII and full-width PayPal descriptors", () => {
    expect(extractPaypalMerchant("PAYPAL *SERVICEA")).toBe("servicea");
    expect(extractPaypalMerchant("ＰＡＹＰＡＬ　＊ＳＥＲＶＩＣＥ　Ｂ")).toBe("service b");
    expect(extractPaypalMerchant("[キャンセル]PAYPAL *SERVICE C")).toBe("service c");
  });

  test("returns null for non-PayPal or PayPal Wallet descriptors", () => {
    expect(extractPaypalMerchant("ＰａｙＰａｌ　Ｗａｌｌｅｔ")).toBeNull();
    expect(extractPaypalMerchant("Shop A")).toBeNull();
    expect(extractPaypalMerchant(null)).toBeNull();
  });
});
