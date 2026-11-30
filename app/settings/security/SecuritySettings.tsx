"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { friendlyError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/client";
import type { Profile } from "@/lib/data";

type Factor = { id: string; friendly_name?: string; status?: string; factor_type?: string };
type PendingFactor = { id: string; totp: { qr_code: string; secret: string; uri: string } };

export default function SecuritySettings({
  profile,
  requiredForAdmin = false,
  resetPassword = false,
}: {
  profile: Profile;
  requiredForAdmin?: boolean;
  resetPassword?: boolean;
}) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [factors, setFactors] = useState<Factor[]>([]);
  const [assurance, setAssurance] = useState<{ currentLevel: string | null; nextLevel: string | null } | null>(null);
  const [pending, setPending] = useState<PendingFactor | null>(null);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    const [factorsRes, aalRes] = await Promise.all([
      supabase.auth.mfa.listFactors(),
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
    if (factorsRes.error) setError(friendlyError(factorsRes.error, "Could not load your authenticators."));
    else setFactors(factorsRes.data?.totp ?? []);
    if (!aalRes.error && aalRes.data) setAssurance({ currentLevel: aalRes.data.currentLevel, nextLevel: aalRes.data.nextLevel });
    setLoading(false);
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function enroll() {
    setBusy(true);
    setError("");
    setMessage("");
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Uncooked authenticator" });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    if (data?.totp) {
      setPending(data as unknown as PendingFactor);
      setMessage("Authenticator setup started. Scan the QR code or enter the secret, then verify with a 6-digit code.");
    }
  }

  async function verifyPending() {
    if (!pending) return;
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from your authenticator app.");
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: pending.id, code: code.trim() });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setPending(null);
    setCode("");
    setMessage("Multi-factor authentication is now enabled for your account.");
    await refresh();
    router.refresh();
    if (requiredForAdmin) router.replace("/admin");
  }

  async function verifySession() {
    const factor = factors.find((row) => row.status === "verified");
    if (!factor) return;
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from your authenticator app.");
    setBusy(true);
    setError("");
    setMessage("");
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setCode("");
    setMessage("Two-factor verification complete.");
    await refresh();
    router.refresh();
    if (requiredForAdmin) router.replace("/admin");
  }

  async function removeFactor(factorId: string) {
    const confirmed = window.confirm("Remove this authenticator from your account?");
    if (!confirmed) return;
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setMessage("Authenticator removed.");
    await refresh();
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");

    if (newPassword.length < 8) return setError("Use at least 8 characters for your new password.");
    if (newPassword !== confirmPassword) return setError("The two passwords do not match.");

    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setBusy(false);
    if (error) return setError(friendlyError(error));

    setNewPassword("");
    setConfirmPassword("");
    setMessage("Password updated. Use it the next time you sign in.");
    // The recovery link signs the user in to set the new password; once it is
    // changed, end that recovery session and send them to sign-in.
    await supabase.auth.signOut();
    router.replace(`/login?message=${encodeURIComponent("Your password was updated. Sign in with the new password.")}&tone=success`);
  }

  if (loading) return <main className="wrap"><div className="panel">Loading security settings…</div></main>;

  const hasVerifiedFactor = factors.some((factor) => factor.status === "verified");

  return (
    <main className="wrap">
      <section className="panel security-panel">
        <div className="admin-header">
          <div>
            <h1>Account security</h1>
            <p className="muted">Signed in as {profile.display_name || "Uncooked user"} · role: {profile.role}</p>
          </div>
          <Link className="button" href="/">Back to Uncooked</Link>
        </div>

        {requiredForAdmin && (
          <div className="message-panel" role="alert">
            <strong>Two-factor authentication is required for admin access.</strong>
            <p className="muted">
              {hasVerifiedFactor
                ? "Enter a code from your authenticator below to finish signing in."
                : "Enable an authenticator below, then return to the admin console."}
            </p>
          </div>
        )}

        {resetPassword && (
          <section className="panel nested-panel" aria-labelledby="reset-password-title">
            <h2 id="reset-password-title">Set a new password</h2>
            <p className="muted">Choose a password you have not used elsewhere. It needs at least 8 characters.</p>
            <form className="auth-form" onSubmit={updatePassword} noValidate>
              <label className="field">
                <span>New password</span>
                <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={8} required />
              </label>
              <label className="field">
                <span>Confirm new password</span>
                <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required />
              </label>
              <button className="button primary" type="submit" disabled={busy}>{busy ? "Updating…" : "Update password"}</button>
            </form>
          </section>
        )}

        {message && <p className="form-message" role="status">{message}</p>}
        {error && <p className="form-message error-message" role="alert">{error}</p>}

        <div className="security-grid">
          <section className="panel nested-panel">
            <h2>Password</h2>
            <p className="muted">Uncooked never stores your password. Supabase Auth handles password verification and secure hashing.</p>
            <p className="muted">To set a new password, choose “Forgot password?” on the sign-in screen and follow the emailed link.</p>
          </section>

          <section className="panel nested-panel">
            <h2>Authenticator app</h2>
            <p className="muted">Protect your account with a six-digit code from Google Authenticator, Microsoft Authenticator, 1Password or similar.</p>

            {assurance && (
              <div className="stats"><span className="chip">Session: {(assurance.currentLevel || "none").toUpperCase()}</span><span className="chip">Next: {(assurance.nextLevel || "none").toUpperCase()}</span></div>
            )}

            {!pending && hasVerifiedFactor && assurance?.currentLevel !== "aal2" && (
              <div className="mfa-enroll">
                <p className="muted">This session is not fully verified. Enter a fresh 6-digit code from your authenticator to unlock admin tools.</p>
                <label className="field">
                  <span>6-digit code</span>
                  <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))} aria-label="Authenticator code" />
                </label>
                <button className="button primary wide" onClick={verifySession} disabled={busy || code.length !== 6}>{busy ? "Verifying…" : "Verify session"}</button>
              </div>
            )}

            {!pending ? (
              <button className="button primary" onClick={enroll} disabled={busy}>{hasVerifiedFactor ? "Add another authenticator" : "Enable authenticator"}</button>
            ) : (
              <div className="mfa-enroll">
                <p className="muted">Scan this QR code or enter the secret manually, then verify with a 6-digit code.</p>
                <img className="mfa-qr" src={pending.totp.qr_code} alt="Uncooked authenticator QR code" width="220" height="220" />
                <code className="mfa-secret">{pending.totp.secret}</code>
                <label className="field"><span>6-digit code</span><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))} aria-label="Authenticator code" /></label>
                <button className="button primary wide" onClick={verifyPending} disabled={busy || code.length !== 6}>Verify and enable</button>
                <button className="link-button" onClick={() => { setPending(null); setCode(""); }}>Cancel setup</button>
              </div>
            )}

            {factors.length > 0 && (
              <div className="list">
                {factors.map((factor) => (
                  <div className="list-row" key={factor.id}>
                    <span className={`badge${factor.status === "verified" ? "" : " hidden"}`}>{factor.status === "verified" ? "Verified" : "Unverified"}</span>
                    <span><strong>{factor.friendly_name || "Authenticator"}</strong><br /><span className="tiny muted">TOTP · {factor.id.slice(0, 8)}</span></span>
                    <button className="button danger" onClick={() => removeFactor(factor.id)} disabled={busy}>Remove</button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </section>
    </main>
  );
}
