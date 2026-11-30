import { redirect } from "next/navigation";
import AdminDashboard from "./AdminDashboard";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { createClient, getOrCreateProfile } from "@/lib/supabase/server";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Admin console",
  description: "Secure admin console for Uncooked: users, roles, analytics, leaderboard moderation and content.",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  const env = getSupabaseEnv();
  if (!env) redirect("/login");

  const supabase = await createClient();
  if (!supabase) redirect("/login");

  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");

  const profile = await getOrCreateProfile(data.user.id, data.user.user_metadata?.display_name ?? null);
  if (!profile || (profile.role !== "admin" && profile.role !== "moderator")) redirect("/");

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) redirect("/settings/security?required=admin");

  const { data: aal, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel(token);
  if (aalError || aal?.currentLevel !== "aal2") redirect("/settings/security?required=admin");

  return <AdminDashboard profile={profile} />;
}
