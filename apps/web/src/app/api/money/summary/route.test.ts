// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import * as money from "../../../../lib/money/read";
import { GET } from "./route";

describe("GET /api/money/summary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 404 when money dashboard mode is not configured", async () => {
    vi.spyOn(money, "readMoney").mockReturnValueOnce(undefined);
    const response = GET();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not configured" });
  });

  it("returns 503 when data sources are unavailable", async () => {
    vi.spyOn(money, "readMoney").mockReturnValueOnce(null);
    const response = GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
  });

  it("returns 200 with no-store cache headers and summary JSON", async () => {
    const payload = { today: "2025-01-20", remainingDays: 12 } as ReturnType<
      typeof money.readMoney
    >;
    vi.spyOn(money, "readMoney").mockReturnValueOnce(payload);
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(payload);
  });
});
