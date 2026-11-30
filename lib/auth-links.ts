/**
 * Auth-link helpers shared by the browser sign-up form and the server route
 * handlers that finish email verification.
 *
 * These functions are pure so they can run in both environments. They never
 * trust a `next` value from the URL: only same-site absolute paths are allowed,
 * which prevents an open redirect after sign-in or email confirmation.
 */

export const AUTH_CALLBACK_PATH = "/auth/callback";
export const AUTH_CONFIRM_PATH = "/auth/confirm";

/** Only same-site absolute paths may be used as a post-auth destination. */
export function safeNextPath(value: string | null | undefined, fallback = "/") {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\r\n]/.test(value)) return fallback;
  return value;
}

/**
 * Absolute URL Supabase should return the user to after an email link.
 * The default template redirects here with `?code=...`; a custom token-hash
 * template can keep using this path too.
 */
export function authRedirectUrl(origin: string, next = "/") {
  const url = new URL(AUTH_CALLBACK_PATH, origin);
  const destination = safeNextPath(next);
  if (destination !== "/") url.searchParams.set("next", destination);
  return url.toString();
}

/** Absolute URL for the sign-in screen with a human-readable message. */
export function loginRedirectUrl(origin: string, message: string, tone: "success" | "error" = "error") {
  const url = new URL("/login", origin);
  url.searchParams.set("message", message);
  url.searchParams.set("tone", tone);
  return url.toString();
}
