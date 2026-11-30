"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { authRedirectUrl, safeNextPath } from "@/lib/auth-links";
import { createClient } from "@/lib/supabase/client";

type Tone = "success" | "error";

function friendlyAuthError(message: string) {
  const normalized = message.toLowerCase();
  if (normalized.includes("invalid login credentials")) return "Email or password is incorrect.";
  if (normalized.includes("email not confirmed")) return "Confirm your email first, then sign in.";
  if (normalized.includes("already confirmed")) return "That email is already confirmed. Sign in instead.";
  if (normalized.includes("already registered")) return "An account with that email already exists. Sign in or reset your password.";
  if (normalized.includes("rate limit") || normalized.includes("too many")) return "Too many attempts. Wait a minute and try again.";
  if (normalized.includes("password")) return message;
  return message || "Something went wrong. Please try again.";
}

export default function LoginForm({ next = "/" }: { next?: string }) {
  const router = useRouter();
  // Only same-site paths survive, so a crafted ?next= cannot bounce anyone
  // off-site after sign-in.
  const destination = safeNextPath(next);
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<Tone>("error");
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(false);
  const cooldownTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (cooldownTimer.current) window.clearTimeout(cooldownTimer.current);
    };
  }, []);

  function switchMode() {
    setMode(mode === "sign-in" ? "sign-up" : "sign-in");
    setMessage("");
    setPassword("");
    setNeedsConfirmation(false);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setTone("error");
      setMessage("Enter your email address.");
      return;
    }
    if (!password) {
      setTone("error");
      setMessage("Enter your password.");
      return;
    }
    if (mode === "sign-up" && password.length < 8) {
      setTone("error");
      setMessage("Use at least 8 characters for your password.");
      return;
    }
    if (mode === "sign-up" && !name.trim()) {
      setTone("error");
      setMessage("Add a display name so the leaderboard knows you.");
      return;
    }

    setBusy(true);
    setMessage("");

    try {
      const supabase = createClient();

      if (mode === "sign-up") {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: { display_name: name.trim().slice(0, 30) },
            emailRedirectTo: authRedirectUrl(window.location.origin, destination),
          },
        });

        if (error) {
          setTone("error");
          setNeedsConfirmation(false);
          setMessage(friendlyAuthError(error.message));
        } else if (data.session) {
          router.replace(destination);
          router.refresh();
          return;
        } else {
          // With email confirmation enabled Supabase deliberately returns no
          // session (and an obfuscated user for an existing address) so account
          // existence cannot be probed. Always show the same next step.
          setTone("success");
          setNeedsConfirmation(true);
          setMessage(
            "Account created. Open the confirmation link we emailed you to finish signing up. It can take a minute — check your spam or junk folder if it does not arrive."
          );
          setMode("sign-in");
          setPassword("");
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (error) {
          const unconfirmed = /email not confirmed|email not verified|confirm your email/i.test(error.message);
          setTone("error");
          setNeedsConfirmation(unconfirmed);
          setMessage(
            unconfirmed
              ? "Your email is not confirmed yet. Open the link we sent you, or request a new one below."
              : friendlyAuthError(error.message)
          );
        } else {
          setNeedsConfirmation(false);
          router.replace(destination);
          router.refresh();
          return;
        }
      }
    } catch {
      setTone("error");
      setMessage("Could not reach the sign-in service. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendReset() {
    if (busy) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setTone("error");
      setMessage("Enter your email address first, then choose “Forgot password?”.");
      return;
    }

    setBusy(true);
    setMessage("");

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: authRedirectUrl(window.location.origin, "/settings/security?reset=1"),
      });
      if (error) {
        setTone("error");
        setMessage(friendlyAuthError(error.message));
      } else {
        setTone("success");
        setMessage("If that email has an account, a password reset link is on its way. Check your inbox and spam folder.");
      }
    } catch {
      setTone("error");
      setMessage("Could not reach the sign-in service. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function resendConfirmation() {
    if (busy) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setTone("error");
      setMessage("Enter your email address first, then request a new confirmation link.");
      return;
    }

    setBusy(true);
    setMessage("");

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: cleanEmail,
        options: { emailRedirectTo: authRedirectUrl(window.location.origin, destination) },
      });
      const failure = error?.message.toLowerCase() ?? "";
      // Do not reveal whether an address has an account: report the same
      // success state for "user not found" as for a real resend.
      const unknownAccount = failure.includes("user not found") || failure.includes("no user found");
      if (error && !unknownAccount) {
        setTone("error");
        setMessage(friendlyAuthError(error.message));
      } else {
        setTone("success");
        setMessage(
          unknownAccount
            ? "If that email is waiting for confirmation, a new link is on its way. Check your inbox and spam folder."
            : "Confirmation email sent again. Open the link in your inbox to finish signing up."
        );
        setResendCooldown(true);
        if (cooldownTimer.current) window.clearTimeout(cooldownTimer.current);
        cooldownTimer.current = window.setTimeout(() => setResendCooldown(false), 60_000);
      }
    } catch {
      setTone("error");
      setMessage("Could not reach the sign-in service. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={onSubmit} noValidate>
      {mode === "sign-up" && (
        <label className="field">
          <span>Display name</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            maxLength={30}
            required
          />
        </label>
      )}
      <label className="field">
        <span>Email</span>
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          required
        />
      </label>
      <label className="field">
        <span>Password</span>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          minLength={mode === "sign-up" ? 8 : 6}
          required
        />
      </label>
      <button className="button primary wide" type="submit" disabled={busy}>
        {busy ? "Working…" : mode === "sign-in" ? "Sign in" : "Create account"}
      </button>
      {message && (
        <p className={`form-message ${tone}-message`} role={tone === "error" ? "alert" : "status"} aria-live="polite">
          {message}
        </p>
      )}
      {needsConfirmation && (
        <button className="button wide" type="button" onClick={resendConfirmation} disabled={busy || resendCooldown}>
          {resendCooldown ? "Email sent — wait a minute" : busy ? "Sending…" : "Resend confirmation email"}
        </button>
      )}
      <div className="auth-links">
        <button className="link-button" type="button" onClick={switchMode}>
          {mode === "sign-in" ? "Need an account? Sign up" : "Already have an account? Sign in"}
        </button>
        {mode === "sign-in" && (
          <button className="link-button" type="button" onClick={sendReset} disabled={busy}>
            Forgot password?
          </button>
        )}
      </div>
    </form>
  );
}
