import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, rateLimitHeaders } from "@/lib/rate-limit";
import { updateSession } from "@/lib/supabase/proxy";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF: every state-changing request must prove it came from this origin.
 * Browsers attach `Origin` to POST/PUT/PATCH/DELETE; when they do not, the
 * modern `Sec-Fetch-Site` / `Referer` signals are used instead. A cross-site
 * form post therefore never reaches a handler.
 */
function isSameOriginRequest(request: NextRequest) {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

  const host = request.headers.get("host");
  if (!host) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }

  // No browser signal at all: not a legitimate browser request.
  return false;
}

/**
 * Nonce-based CSP. `'unsafe-inline'` is dropped from script-src, so injected
 * markup such as `<img src=x onerror=...>` can no longer execute. Next.js reads
 * the nonce back out of the request's Content-Security-Policy header and stamps
 * it onto every script it renders — see the Content Security Policy guide in
 * node_modules/next/dist/docs.
 *
 * `style-src` keeps 'unsafe-inline' because React writes inline style
 * attributes (widths, progress bars) which are governed by style-src-attr.
 */
function contentSecurityPolicy(nonce: string) {
  const isDev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
    "frame-src https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

function securityHeaders(response: NextResponse, csp: string) {
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  response.headers.set("X-Permitted-Cross-Domain-Policies", "none");
  // No Access-Control-Allow-* header is ever emitted: browsers refuse
  // cross-origin reads of these responses by default. `Vary: Origin` keeps
  // any future cache from mixing responses between callers.
  response.headers.set("Vary", "Origin");
  if (process.env.NODE_ENV === "production") {
    response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }
}

function isPrivatePath(pathname: string) {
  return (
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    // Shared boards carry a secret token, so the page must never be cached or
    // indexed and the token must not leak through a shared cache.
    pathname === "/board" ||
    pathname.startsWith("/board/")
  );
}

function rejected(reason: string, status: 403 | 429, rate?: ReturnType<typeof checkRateLimit>) {
  const response = new NextResponse(reason, { status });
  if (rate) {
    rateLimitHeaders(rate).forEach((value, key) => response.headers.set(key, value));
  }
  securityHeaders(response, "default-src 'none'");
  return response;
}

export async function proxy(request: NextRequest) {
  const rate = checkRateLimit(request);
  if (!rate.allowed) return rejected("Too many requests", 429, rate);
  if (!isSameOriginRequest(request)) return rejected("Forbidden", 403);

  const nonce = crypto.randomUUID();
  const csp = contentSecurityPolicy(nonce);

  // Next.js picks the nonce up from these request headers and applies it to
  // every script it renders, so the page stays fully functional without
  // `'unsafe-inline'`.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = await updateSession(new NextRequest(request, { headers: requestHeaders }));

  response.headers.set("X-RateLimit-Limit", String(rate.limit));
  response.headers.set("X-RateLimit-Remaining", String(rate.remaining));
  if (isPrivatePath(request.nextUrl.pathname)) {
    response.headers.set("Cache-Control", "no-store, max-age=0");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  securityHeaders(response, csp);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|map)$).*)",
  ],
};
