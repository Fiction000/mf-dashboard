import { describe, expect, test } from "vitest";
import {
  extractPaypalMerchant,
  isKnownOpaqueMerchant,
  isLocalOnlyPiiTransfer,
  normalizeMerchant,
  redactPiiDescription,
} from "./normalize.js";

describe("Tier 0 merchant normalization & safety guards", () => {
  test("normalizes full-width characters, dashes, refund tags, and payment rail wrappers", () => {
    expect(normalizeMerchant("セブン－イレブン/iD")).toEqual({
      normalized: "セブン-イレブン",
      isRefund: false,
      raw: "セブン－イレブン/iD",
    });

    expect(normalizeMerchant("[キャンセル]ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ")).toEqual({
      normalized: "apple com bill",
      isRefund: true,
      raw: "[キャンセル]ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ",
    });

    expect(normalizeMerchant("iD/Shop A /iD").normalized).toBe("shop a");
    expect(normalizeMerchant("Market B/NFC").normalized).toBe("market b");
    expect(normalizeMerchant("SQ *Cafe C").normalized).toBe("cafe c");
    expect(normalizeMerchant("ＳＱ＊Bookstore D").normalized).toBe("bookstore d");
    expect(normalizeMerchant("LINK.COM* SERVICE E").normalized).toBe("service e");
  });

  test("extracts PayPal inner merchants", () => {
    expect(extractPaypalMerchant("PAYPAL *PROTON")).toBe("proton");
    expect(extractPaypalMerchant("ＰＡＹＰＡＬ　＊ＵＤＥＭＹ")).toBe("udemy");
    expect(extractPaypalMerchant("ＰａｙＰａｌ　Ｗａｌｌｅｔ")).toBeNull();
  });

  test("detects local-only PII transfers and ATM/card transfer strings", () => {
    expect(isLocalOnlyPiiTransfer("振込*ユーザーA")).toBe(true);
    expect(isLocalOnlyPiiTransfer("振込返却分*ユーザーB")).toBe(true);
    expect(isLocalOnlyPiiTransfer("振込サービス テスト")).toBe(true);
    expect(isLocalOnlyPiiTransfer("CT ユーザーA")).toBe(true);
    expect(isLocalOnlyPiiTransfer("ＣＴ　ユーザーＢ")).toBe(true);
    expect(isLocalOnlyPiiTransfer("ことら送金 ユーザーC")).toBe(true);
    expect(isLocalOnlyPiiTransfer("口座振替 DF サービス")).toBe(true);
    expect(isLocalOnlyPiiTransfer("ATM セブン銀行")).toBe(true);
    expect(isLocalOnlyPiiTransfer("Account 1234-5678-9012")).toBe(true);

    expect(isLocalOnlyPiiTransfer("セブン-イレブン")).toBe(false);
    expect(isLocalOnlyPiiTransfer("DEEPL* SUB")).toBe(false);
    expect(isLocalOnlyPiiTransfer("ＰＡＹＰＡＬ　＊ＰＲＯＴＯＮ")).toBe(false);
  });

  test("detects known opaque merchants", () => {
    expect(isKnownOpaqueMerchant("amazon.co.jp")).toBe(true);
    expect(isKnownOpaqueMerchant("Ａｍａｚｏｎ　Ｍａｒｋｅｔ　Ｐｌａｃｅ")).toBe(true);
    expect(isKnownOpaqueMerchant("ＡＰＰＬＥ　ＣＯＭ　ＢＩＬＬ")).toBe(true);
    expect(isKnownOpaqueMerchant("購入 PT - APPLEGOOGLE")).toBe(true);
    expect(isKnownOpaqueMerchant("ＰＴ　－　ＡＰＰＬＥＧＯＯＧＬＥ")).toBe(true);
    expect(isKnownOpaqueMerchant("paypay")).toBe(true);
    expect(isKnownOpaqueMerchant("ＰａｙＰａｌ　Ｗａｌｌｅｔ")).toBe(true);

    // Specific non-opaque merchants must NOT be flagged
    expect(isKnownOpaqueMerchant("セブン-イレブン")).toBe(false);
    expect(isKnownOpaqueMerchant("ＰＡＹＰＡＬ　＊ＰＲＯＴＯＮ")).toBe(false);
    expect(isKnownOpaqueMerchant("amazon web services")).toBe(false);
  });

  test("redacts PII transfer descriptions cleanly", () => {
    expect(redactPiiDescription("振込*ユーザーA")).toBe("[REDACTED: 振込]");
    expect(redactPiiDescription("振込返却分*ユーザーB")).toBe("[REDACTED: 振込返却分]");
    expect(redactPiiDescription("CT ユーザーA")).toBe("[REDACTED: CT]");
    expect(redactPiiDescription("ことら送金 ユーザーC")).toBe("[REDACTED: ことら送金]");
    expect(redactPiiDescription("口座振替 DF ユーザーA")).toBe("[REDACTED: 口座振替]");
  });
});
