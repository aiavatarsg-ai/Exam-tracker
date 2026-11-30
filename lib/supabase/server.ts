import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseEnv } from "./env";

export async function createClient() {
  const env = getSupabaseEnv();
  if (!env) return null;

  const cookieStore = await cookies();

  return createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a Server Component; session refresh is handled by middleware.
        }
      },
    },
  });
}

export async function getSessionUser() {
  const supabase = await createClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user;
}

export async function getProfile(userId: string) {
  const supabase = await createClient();
  if (!supabase) return null;
  const { data } = await supabase
    .from("profiles")
    .select("id, display_name, role, leaderboard_visible, created_at")
    .eq("id", userId)
    .single();
  return data;
}

export async function getOrCreateProfile(userId: string, displayName?: string | null) {
  const supabase = await createClient();
  if (!supabase) return null;

  const { data, error } = await supabase.rpc("ensure_profile", { display_name: displayName ?? null });
  if (!error && data) return data;

  // Graceful fallback for a database that has not yet been updated with ensure_profile().
  return getProfile(userId);
}
