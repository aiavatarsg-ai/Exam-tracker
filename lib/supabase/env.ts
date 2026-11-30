export function isSupabasePlaceholder(value: string | undefined) {
  if (!value) return true;
  const normalized = value.trim().toLowerCase();
  return (
    normalized.includes("your-project") ||
    normalized.includes("your-anon-key") ||
    normalized.includes("example.com") ||
    normalized === "changeme"
  );
}

/** True only in a server runtime — `process.env` does not exist in the browser. */
function canInspectProcessEnv() {
  return typeof process !== "undefined" && typeof window === "undefined";
}

/**
 * Anything prefixed NEXT_PUBLIC_ is compiled into the browser bundle. The anon
 * key is public by design; the service-role key and any JWT signing secret are
 * not, so a single typo in an env var name must fail the build rather than ship.
 */
const FORBIDDEN_PUBLIC_ENV = /^NEXT_PUBLIC_.*(SERVICE|SECRET|PRIVATE|SIGNING|JWT|PASSWORD|API_KEY(?!_ANON))/i;

export function assertNoSecretPublicEnv() {
  if (!canInspectProcessEnv()) return;
  const leaked = Object.keys(process.env).filter((name) => FORBIDDEN_PUBLIC_ENV.test(name) && process.env[name]);
  if (leaked.length) {
    throw new Error(
      `Refusing to start: ${leaked.join(", ")} would be exposed to every browser. ` +
        `Rename the variable without the NEXT_PUBLIC_ prefix so it stays server-side.`
    );
  }
}

function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  // `atob` is available in every browser and in Node 16+.
  return atob(padded);
}

/** Decode a Supabase JWT payload without verifying it — used only for a sanity check. */
export function jwtRole(key: string): string | null {
  const parts = key.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]));
    return typeof payload?.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

export function getSupabaseEnv() {
  assertNoSecretPublicEnv();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey || isSupabasePlaceholder(url) || isSupabasePlaceholder(anonKey)) {
    return null;
  }

  // The anon key must be the `anon` role JWT. Anything else means a privileged
  // key was pasted into a NEXT_PUBLIC_ variable.
  const role = jwtRole(anonKey);
  if (role && role !== "anon") {
    throw new Error(
      `NEXT_PUBLIC_SUPABASE_ANON_KEY is a "${role}" key. Only the anon key may be shipped to the browser.`
    );
  }

  return { url, anonKey };
}

export function requireSupabaseEnv() {
  const env = getSupabaseEnv();
  if (!env) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to .env.local and fill in your Supabase project values.");
  }
  return env;
}
