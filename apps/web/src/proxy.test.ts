// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

const owner = "user-a@example.com";
const host = "budget.example.com";
const aud = "test-app";
const iss = "https://team.example.com";
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const key = { ...pair.publicKey.export({ format: "jwk" }), kid: "test" };
const assertion = "cf-access-jwt-assertion";
const fetchKeys = vi.fn<() => Promise<Response>>(async () => Response.json({ keys: [key] }));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchKeys);
  vi.stubEnv("MONEY_ACCESS_TEAM", "team.example.com");
  vi.stubEnv("MONEY_ACCESS_AUD", aud);
  vi.stubEnv("MONEY_ACCESS_EMAIL", owner);
  vi.stubEnv("MONEY_PUBLIC_HOST", host);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function sign(
  claims: Record<string, unknown> = {},
  kid: string | undefined = "test",
  alg = "RS256",
  privateKey = pair.privateKey,
) {
  return new SignJWT({
    iss,
    aud: ["another", aud],
    email: owner.toUpperCase(),
    exp: Date.now() / 1000 + 300,
    ...claims,
  })
    .setProtectedHeader({ alg, kid: kid || undefined })
    .sign(privateKey);
}

async function status(token?: string, headers: Record<string, string> = {}, method = "GET") {
  const request = new NextRequest("http://127.0.0.1/api/categories/resolve/", {
    method,
    headers: { host, ...(token !== undefined ? { [assertion]: token } : {}), ...headers },
  });
  return (await proxy(request)).status;
}

it("accepts the owner with an audience array, or cookie only, but never falls back from an invalid header", async () => {
  const token = await sign();
  const cookie = "CF_Authorization=" + token;
  expect(await status(token)).toBe(200);
  expect(await status(undefined, { cookie })).toBe(200);
  expect(await status("bad", { cookie })).toBe(401);
  expect(await status("", { cookie })).toBe(401);
});

it.each([
  ["audience", { aud: "other" }],
  ["issuer", { iss: "https://other.example.com" }],
  ["expired", { exp: 1 }],
  ["missing expiry", { exp: undefined }],
  ["invalid expiry", { exp: "tomorrow" }],
  ["other owner", { email: "user-b@example.com" }],
  ["blank owner", { email: "" }],
  ["common name alone", { common_name: owner, email: undefined }],
  ["common name mismatch", { common_name: owner, email: "user-b@example.com" }],
] as const)("rejects %s", async (_, claims) => {
  expect(await status(await sign(claims))).toBe(401);
});

it("requires RS256, a matching kid and a verified signature", async () => {
  expect(await status(await sign({}, "test", "RS256", other.privateKey))).toBe(401);
  expect(await status(await sign({}, "other"))).toBe(401);
  expect(await status(await sign({}, ""))).toBe(401);
  expect(await status(await sign({}, "test", "RS384"))).toBe(401);
  expect(
    await status(
      await new SignJWT({})
        .setProtectedHeader({ alg: "HS256", kid: "test" })
        .sign(new Uint8Array(32)),
    ),
  ).toBe(401);
});

it("caches the JWKS and refreshes for a rotated key", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("MONEY_ACCESS_JWKS_URL", "https://test.example.com/rotation");
  fetchKeys.mockClear();
  expect(await status(await sign())).toBe(200);
  expect(await status(await sign())).toBe(200);
  expect(fetchKeys).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(31000);
  fetchKeys.mockResolvedValueOnce(Response.json({ keys: [{ ...key, kid: "rotated" }] }));
  expect(await status(await sign({}, "rotated"))).toBe(200);
  expect(fetchKeys).toHaveBeenCalledTimes(2);
});

it("enforces public auth and host allowlist before routing", async () => {
  expect(await status()).toBe(401);
  expect(await status(await sign(), { host: "other.example.com" })).toBe(421);
  expect(await status(undefined, { host: "localhost:3000" })).toBe(200);
  expect(await status(undefined, { host: "127.0.0.1" })).toBe(200);
  vi.stubEnv("MONEY_ACCESS_AUD", "");
  expect(await status()).toBe(401);
  vi.stubEnv("MONEY_PUBLIC_HOST", "");
  expect(await status()).toBe(200);
});
it.each(["cf-connecting-ip", "cf-ray", assertion, "x-forwarded-host"])(
  "requires auth for loopback with %s",
  async (header) => {
    expect(await status(undefined, { host: "127.0.0.1:4000", [header]: "value" })).toBe(401);
  },
);
it("requires an exact public HTTPS origin for mutations over a local HTTP hop", async () => {
  const token = await sign();
  expect(await status(token, { origin: "https://" + host }, "POST")).toBe(200);
  expect(await status(token, { origin: "http://" + host }, "POST")).toBe(403);
  expect(await status(token, {}, "POST")).toBe(403);
  expect(
    await status(
      token,
      {
        origin: "https://other.example.com",
        "x-forwarded-host": "other.example.com",
        "x-forwarded-proto": "https",
      },
      "POST",
    ),
  ).toBe(403);
});

it.each([
  ["localhost:3000", "cf-ray", ""],
  ["127.0.0.1", "cf-connecting-ip", ""],
  ["localhost", "x-forwarded-host", undefined],
  ["127.0.0.1:3000", assertion, undefined],
] as const)(
  "fails closed for forwarded %s with %s and no audience",
  async (loopback, header, audience) => {
    vi.stubEnv("MONEY_ACCESS_AUD", audience);
    expect(await status(undefined, { host: loopback, [header]: "value" })).toBe(401);
    expect(await status(undefined, { host: loopback })).toBe(200);
  },
);

it("protects forwarded requests with only an audience but permits unconfigured development", async () => {
  vi.stubEnv("MONEY_PUBLIC_HOST", undefined);
  const headers = { host: "localhost", "cf-ray": "value" };
  expect(await status(undefined, headers)).toBe(401);
  vi.stubEnv("MONEY_ACCESS_AUD", undefined);
  expect(await status(undefined, headers)).toBe(200);
});
