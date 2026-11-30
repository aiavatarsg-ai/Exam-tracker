import type { Metadata } from "next";
import TrackerApp from "./TrackerApp";
import PublicHome from "@/components/PublicHome";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { createClient, getOrCreateProfile } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  description:
    "Uncooked is your secure place to track syllabus progress, revise with flashcards and finish previous-year papers.",
};

export default async function Home() {
  const env = getSupabaseEnv();
  if (!env) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <h1>Sign in is unavailable</h1>
          <p className="muted">This deployment is missing its Supabase connection. Please contact the site owner.</p>
        </section>
      </main>
    );
  }

  const supabase = await createClient();
  if (!supabase) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <h1>Sign in is unavailable</h1>
          <p className="muted">The authentication service could not be reached. Please try again in a moment.</p>
        </section>
      </main>
    );
  }

  const { data } = await supabase.auth.getUser();
  if (!data.user) return <PublicHome />;

  const profile = await getOrCreateProfile(data.user.id, data.user.user_metadata?.display_name ?? null);
  if (!profile) return <PublicHome message="Your account could not be loaded. Please sign out and sign in again." />;

  return <TrackerApp userId={data.user.id} profile={profile} />;
}
