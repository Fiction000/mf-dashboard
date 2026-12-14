import { describe, expect, test, vi } from "vitest";
import {
  classifyMerchantWithGeminiDecisions,
  GEMINI_DECISIONS_ENDPOINT,
  GEMINI_DECISIONS_MODEL,
  PaidTierRequiredError,
  PiiEgressBlockedError,
  type FetchLike,
} from "./gemini-decisions.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("classifyMerchantWithGeminiDecisions", () => {
  test("Paid Tier guard refuses execution with 0 outbound calls unless paidTierConfirmed is true", async () => {
    const fetchSpy = vi.fn<FetchLike>();
    const prev = process.env.GEMINI_DECISIONS_PAID_TIER;
    delete process.env.GEMINI_DECISIONS_PAID_TIER;

    try {
      await expect(
        classifyMerchantWithGeminiDecisions({
          normalizedMerchant: "local coffee shop",
          txType: "expense",
          apiKey: "test-key",
          fetchImpl: fetchSpy,
        }),
      ).rejects.toBeInstanceOf(PaidTierRequiredError);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      if (prev !== undefined) process.env.GEMINI_DECISIONS_PAID_TIER = prev;
    }
  });

  test("PII guard at adapter boundary rejects personal transfers and prefix variants with 0 outbound calls", async () => {
    const fetchSpy = vi.fn<FetchLike>();

    for (const piiInput of [
      "振込*ユーザーA",
      "振込返却分*ユーザーB",
      "CT ユーザーA",
      "ことら送金 ユーザーC",
      "口座振替 DF ユーザーA",
      "ATM セブン銀行",
      "ＡＴＭ振込 ユーザーA",
      "他行振込 ユーザーA",
      "ネット振込 ユーザーA",
      "インターネット振込 ユーザーA",
      "モバイル振込 ユーザーA",
      "電信振込 ユーザーA",
      "給与振込 ユーザーA",
      "(振込) ユーザーA",
      "ct-ユーザーA",
      "コトラ ユーザーA",
      "ことら ユーザーA",
      "口座振替-ユーザーA",
      "ATM引出",
    ]) {
      await expect(
        classifyMerchantWithGeminiDecisions({
          normalizedMerchant: piiInput,
          rawDescription: piiInput,
          txType: "expense",
          apiKey: "test-key",
          paidTierConfirmed: true,
          fetchImpl: fetchSpy,
        }),
      ).rejects.toBeInstanceOf(PiiEgressBlockedError);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("returns status='applied' when confidence >= 0.85 and not opaque, with 0 output tokens", async () => {
    const fetchSpy = vi.fn<FetchLike>().mockResolvedValue(
      jsonResponse({
        answers: {
          category_pair: {
            type: "choice",
            choice: "食費/カフェ",
            confidence: 0.96,
            probabilities: { "食費/カフェ": 0.96, "食費/外食": 0.04 },
          },
          is_opaque_retailer: {
            type: "noul",
            noul: 0.04,
            confidence: 0.96,
          },
        },
        usage: {
          total_input_tokens: 410,
          total_output_tokens: 0,
          total_tokens: 410,
        },
      }),
    );

    const result = await classifyMerchantWithGeminiDecisions({
      normalizedMerchant: "specialty coffee roasters",
      txType: "expense",
      apiKey: "test-key",
      paidTierConfirmed: true,
      fetchImpl: fetchSpy,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe(GEMINI_DECISIONS_ENDPOINT);
    expect(init?.method).toBe("POST");
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.["x-goog-api-key"]).toBe("test-key");
    expect(typeof init?.body).toBe("string");
    const sentBody = JSON.parse(init?.body as string);
    expect(sentBody.model).toBe(GEMINI_DECISIONS_MODEL);
    expect(Object.keys(sentBody.questions).sort()).toEqual(["category_pair", "is_opaque_retailer"]);

    expect(result).toMatchObject({
      status: "applied",
      category: "食費",
      subCategory: "カフェ",
      confidence: 0.96,
      isOpaque: false,
      usage: {
        totalInputTokens: 410,
        totalOutputTokens: 0,
        totalTokens: 410,
      },
    });
  });

  test("returns status='needs_review' when 0.55 <= confidence < 0.85", async () => {
    const fetchSpy = vi.fn<FetchLike>().mockResolvedValue(
      jsonResponse({
        answers: {
          category_pair: {
            type: "choice",
            choice: "食費/外食",
            confidence: 0.72,
            probabilities: { "食費/外食": 0.72, "食費/カフェ": 0.28 },
          },
          is_opaque_retailer: { type: "noul", noul: 0.12, confidence: 0.88 },
        },
        usage: { total_input_tokens: 380, total_output_tokens: 0, total_tokens: 380 },
      }),
    );

    const result = await classifyMerchantWithGeminiDecisions({
      normalizedMerchant: "bistro corner",
      txType: "expense",
      apiKey: "test-key",
      paidTierConfirmed: true,
      fetchImpl: fetchSpy,
    });

    expect(result).toMatchObject({
      status: "needs_review",
      category: "食費",
      subCategory: "外食",
      confidence: 0.72,
      isOpaque: false,
    });
  });

  test("returns status='abstained' when confidence < 0.55", async () => {
    const fetchSpy = vi.fn<FetchLike>().mockResolvedValue(
      jsonResponse({
        answers: {
          category_pair: {
            type: "choice",
            choice: "その他/雑費",
            confidence: 0.41,
            probabilities: { "その他/雑費": 0.41, "日用品/日用品": 0.35 },
          },
          is_opaque_retailer: { type: "noul", noul: 0.2, confidence: 0.8 },
        },
        usage: { total_input_tokens: 390, total_output_tokens: 0, total_tokens: 390 },
      }),
    );

    const result = await classifyMerchantWithGeminiDecisions({
      normalizedMerchant: "obscure shop xyz",
      txType: "expense",
      apiKey: "test-key",
      paidTierConfirmed: true,
      fetchImpl: fetchSpy,
    });

    expect(result).toMatchObject({
      status: "abstained",
      category: null,
      subCategory: null,
      confidence: 0.41,
      isOpaque: false,
    });
  });

  test("returns status='opaque' when is_opaque_retailer triggers via noul >= 0.5, answer=true, probabilities.true >= 0.5, or choice='opaque_or_unknown'", async () => {
    const opaquePayloads = [
      {
        answers: {
          category_pair: { type: "choice", choice: "教養・教育/書籍", confidence: 0.95 },
          is_opaque_retailer: { type: "noul", noul: 0.82, confidence: 0.82 },
        },
      },
      {
        answers: {
          category_pair: { type: "choice", choice: "食費/食料品", confidence: 0.91 },
          is_opaque_retailer: { type: "noul", answer: true },
        },
      },
      {
        answers: {
          category_pair: { type: "choice", choice: "日用品/日用品", confidence: 0.9 },
          is_opaque_retailer: { type: "noul", probabilities: { true: 0.61, false: 0.39 } },
        },
      },
      {
        answers: {
          category_pair: { type: "choice", choice: "opaque_or_unknown", confidence: 0.93 },
          is_opaque_retailer: { type: "noul", noul: 0.1, confidence: 0.9 },
        },
      },
    ];

    for (const payload of opaquePayloads) {
      const fetchSpy = vi.fn<FetchLike>().mockResolvedValue(jsonResponse(payload));
      const result = await classifyMerchantWithGeminiDecisions({
        normalizedMerchant: "mega mall plaza",
        txType: "expense",
        apiKey: "test-key",
        paidTierConfirmed: true,
        fetchImpl: fetchSpy,
      });

      expect(result).toMatchObject({
        status: "opaque",
        category: null,
        subCategory: null,
        isOpaque: true,
      });
    }
  });

  test("returns status='error' on HTTP errors, network failures, invalid JSON, malformed payload, or unknown choice", async () => {
    const errorCases: Array<{ name: string; fetchImpl: FetchLike; expectedCode: string }> = [
      {
        name: "HTTP 500",
        fetchImpl: vi.fn<FetchLike>().mockResolvedValue(jsonResponse({ error: "boom" }, 500)),
        expectedCode: "HTTP_500",
      },
      {
        name: "network throw",
        fetchImpl: vi.fn<FetchLike>().mockRejectedValue(new Error("socket hang up")),
        expectedCode: "TRANSPORT_ERROR",
      },
      {
        name: "invalid JSON",
        fetchImpl: vi.fn<FetchLike>().mockResolvedValue(new Response("not-json", { status: 200 })),
        expectedCode: "INVALID_JSON",
      },
      {
        name: "missing answers",
        fetchImpl: vi.fn<FetchLike>().mockResolvedValue(jsonResponse({ unexpected: true })),
        expectedCode: "MISSING_ANSWERS",
      },
      {
        name: "unknown choice",
        fetchImpl: vi.fn<FetchLike>().mockResolvedValue(
          jsonResponse({
            answers: {
              category_pair: { type: "choice", choice: "存在しない/カテゴリ", confidence: 0.99 },
              is_opaque_retailer: { type: "noul", noul: 0.05 },
            },
          }),
        ),
        expectedCode: "UNKNOWN_CHOICE",
      },
    ];

    for (const testCase of errorCases) {
      const result = await classifyMerchantWithGeminiDecisions({
        normalizedMerchant: "local shop a",
        txType: "expense",
        apiKey: "test-key",
        paidTierConfirmed: true,
        fetchImpl: testCase.fetchImpl,
      });

      expect({
        case: testCase.name,
        status: result.status,
        errorCode: result.errorCode,
        category: result.category,
      }).toEqual({
        case: testCase.name,
        status: "error",
        errorCode: testCase.expectedCode,
        category: null,
      });
    }
  });
});
