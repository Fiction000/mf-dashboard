import { createRemoteJWKSet, jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "./lib/request-security";

const assertion = "cf-access-jwt-assertion";
const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;
let cache: { url: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

async function isOwner(request: NextRequest) {
  const team = process.env.MONEY_ACCESS_TEAM?.trim();
  const audience = process.env.MONEY_ACCESS_AUD?.trim();
  const email = process.env.MONEY_ACCESS_EMAIL?.trim().toLowerCase();
  const token = request.headers.get(assertion) ?? request.cookies.get("CF_Authorization")?.value;
  if (!team || !audience || !email || !token) return false;

  const issuer = `https://${team}`;
  const url = process.env.MONEY_ACCESS_JWKS_URL || `${issuer}/cdn-cgi/access/certs`;
  try {
    if (cache?.url !== url) {
      cache = {
        url,
        keys: createRemoteJWKSet(new URL(url), { cacheMaxAge: 300_000, cooldownDuration: 5000 }),
      };
    }
    const { payload, protectedHeader } = await jwtVerify(token, cache.keys, {
      algorithms: ["RS256"],
      issuer,
      audience,
      requiredClaims: ["exp"],
    });
    return (
      Boolean(protectedHeader.kid) &&
      typeof payload.email === "string" &&
      payload.email.toLowerCase() === email
    );
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const publicHost = process.env.MONEY_PUBLIC_HOST?.trim().toLowerCase();
  const configured = Boolean(
    publicHost ||
    process.env.MONEY_ACCESS_AUD ||
    process.env.MONEY_ACCESS_TEAM ||
    process.env.MONEY_ACCESS_EMAIL,
  );
  if (!configured) return NextResponse.next();

  const host = request.headers.get("host")?.trim().toLowerCase() ?? "";
  if (!(publicHost && host === publicHost) && !loopbackHost.test(host)) {
    return new NextResponse(null, { status: 421 });
  }
  if (!(await isOwner(request))) {
    return new NextResponse(null, { status: 401 });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !isSameOriginRequest(request)) {
    return new NextResponse(null, { status: 403 });
  }
  return NextResponse.next();
}
