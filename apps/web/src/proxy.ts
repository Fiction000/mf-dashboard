import { createRemoteJWKSet, jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "./lib/request-security";

const assertion = "cf-access-jwt-assertion";
const forwardedHeaders = ["cf-connecting-ip", "cf-ray", assertion];
const loopbackHost = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;
let cache: { url: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

function isForwarded(headers: Headers, host: string) {
  if (forwardedHeaders.some((name) => headers.has(name))) return true;
  const value = headers.get("x-forwarded-host");
  if (value === null) return false;

  // Next.js copies Host into X-Forwarded-Host even on a direct loopback request.
  const chain = value.split(",").map((entry) => entry.trim().toLowerCase());
  return chain[0] !== host || chain.some((entry) => !loopbackHost.test(entry));
}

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
  const host = request.headers.get("host")?.trim().toLowerCase() ?? "";
  const external = !!publicHost && host === publicHost;
  if (publicHost && !external && !loopbackHost.test(host)) {
    return new NextResponse(null, { status: 421 });
  }
  const configured = Boolean(
    publicHost ||
    process.env.MONEY_ACCESS_AUD ||
    process.env.MONEY_ACCESS_TEAM ||
    process.env.MONEY_ACCESS_EMAIL,
  );
  if (
    (external || (configured && isForwarded(request.headers, host))) &&
    !(await isOwner(request))
  ) {
    return new NextResponse(null, { status: 401 });
  }
  if (
    publicHost &&
    !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    !isSameOriginRequest(request)
  ) {
    return new NextResponse(null, { status: 403 });
  }
  return NextResponse.next();
}
