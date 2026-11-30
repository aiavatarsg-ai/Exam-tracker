import SecuritySettings from "./SecuritySettings";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { createClient, getOrCreateProfile } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Security",
  description: "Manage your Uncooked account security and multi-factor authentication.",
  robots: { index: false, follow: false },
};

export default async function SecurityPage({ searchParams }: { searchParams?: Promise<{ required?: string; reset?: string }> }) {
  const env = getSupabaseEnv();
  if (!env) redirect("/login");

  const supabase = await createClient();
  if (!supabase) redirect("/login");

  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");

  const profile = await getOrCreateProfile(data.user.id, data.user.user_metadata?.display_name ?? null);
  if (!profile) redirect("/login");

  const params = searchParams ? await searchParams : {};
  return (
    <SecuritySettings
      profile={profile}
      requiredForAdmin={params.required === "admin" && (profile.role === "admin" || profile.role === "moderator")}
      resetPassword={params.reset === "1"}
    />
  );
}
