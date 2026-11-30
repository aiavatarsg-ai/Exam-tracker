import { NextResponse } from "next/server";
import { loginRedirectUrl, safeNextPath } from "@/lib/auth-links";
import { createClient } from "@/lib/supabase/server";

/**
 * Types Supabase can put in `type=` on an email link. Both the default
 * "ConfirmationURL" flow (which comes back as `?code=`) and the recommended
 * token-hash template (which comes back as `?token_hash=`) are handled here.
 */
const EMAIL_OTP_TYPES = new Set([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

type EmailOtpType = "signup" | "invite" | "magiclink" | "recovery" | "email_change" | "email";

function login(origin: string, message: string) {
  return NextResponse.redirect(loginRedirectUrl(origin, message));
}

/**
 * Finishes an email link from Supabase.
 *
 * - `code`       — PKCE code from the default confirmation/recovery email.
 *                  Requires the browser that started the flow (code verifier cookie).
 * - `token_hash` — one-time token from a custom template that links directly to
 *                  this app. Works on any device, so it is the more robust flow.
 *
 * If the token was already consumed (a mail scanner opened it, or the user
 * clicked twice) but a session exists, the user is simply sent onward.
 */
export async function handleAuthRedirect(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const next = safeNextPath(searchParams.get("next"));
  const type = searchParams.get("type") ?? "email";
  const isRecovery = type === "recovery";

  // Supabase reports a failed link as `?error=...&error_code=...`.
  const errorCode = searchParams.get("error_code") ?? searchParams.get("error");
  if (errorCode) {
    const description = searchParams.get("error_description") ?? "";
    const expired = /expired|invalid|already/i.test(`${errorCode} ${description}`);
    return login(
      origin,
      expired
        ? isRecovery
          ? "That password reset link has expired or was already used. Request a new one below."
          : "That email link has expired or was already used. Request a new one below."
        : isRecovery
          ? "That password reset link could not be verified. Request a new one below."
          : "That email link could not be verified. Request a new one below."
    );
  }

  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");

  const supabase = await createClient();
  if (!supabase) return login(origin, "The authentication service is not configured.");

  if (tokenHash) {
    if (!EMAIL_OTP_TYPES.has(type)) return login(origin, isRecovery ? "That password reset link is invalid. Request a new one below." : "That email link is invalid. Request a new one below.");

    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as EmailOtpType,
    });

    if (error) {
      // The token may have been consumed by a previous click or a link scanner.
      // Only continue when the browser already has a valid session.
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        return login(
          origin,
          isRecovery
            ? "That password reset link is invalid, expired, or already used. Request a new one below."
            : "That email link is invalid, expired, or already used. Request a new one below."
        );
      }
    }

    return NextResponse.redirect(`${origin}${next}`);
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        return login(
          origin,
          isRecovery
            ? "That password reset link is invalid or expired, or it was opened in a different browser. Request a new one below."
            : "That confirmation link is invalid or expired, or it was opened in a different browser. Sign in, or request a new confirmation email below."
        );
      }
    }

    return NextResponse.redirect(`${origin}${next}`);
  }

  // No verification material at all. If the account is already signed in, the
  // link was probably already used; otherwise send the user somewhere useful
  // instead of rendering a 404.
  const { data } = await supabase.auth.getUser();
  if (data.user) return NextResponse.redirect(`${origin}${next}`);

  return login(
    origin,
    isRecovery ? "That password reset link is missing its verification token. Request a new reset email below." : "That link is missing its verification token. Request a new confirmation email below."
  );
}
