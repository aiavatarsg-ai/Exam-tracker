import type { Metadata } from "next";
import PublicHome from "@/components/PublicHome";
import { safeNextPath } from "@/lib/auth-links";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to Uncooked to track syllabus progress, revise with flashcards and finish previous-year papers.",
  alternates: { canonical: "/login" },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams?: Promise<{ message?: string; tone?: string; next?: string }>;
}) {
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

  const params = searchParams ? await searchParams : {};
  const message = typeof params.message === "string" ? params.message.slice(0, 240) : undefined;
  const tone = params.tone === "success" ? "success" : "error";
  // A share link sends people here first; only same-site paths are honoured.
  const next = safeNextPath(params.next);

  const { data } = await supabase.auth.getUser();
  if (data.user) return <PublicHome authenticated next={next} />;

  return <PublicHome message={message} messageTone={tone} next={next} />;
}
