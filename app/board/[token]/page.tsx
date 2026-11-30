import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import SharedBoard from "@/components/SharedBoard";
import { isBoardToken } from "@/lib/boards";
import { createClient, getSessionUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared board",
  description: "A drawing board someone shared with you on Uncooked.",
  robots: { index: false, follow: false },
};

type ShareRow = { owner_id: string; subject_id: string; can_edit: boolean };

function Unavailable({ message }: { message: string }) {
  return (
    <main className="auth-shell">
      <section className="auth-card">
        <h1>This link is unavailable</h1>
        <p className="muted">{message}</p>
        <Link className="button primary wide" href="/">
          Back to Uncooked
        </Link>
      </section>
    </main>
  );
}

/**
 * `/board/<token>` — the only route that accepts a share token.
 *
 * The token is validated here so a bad or revoked link 404s before any canvas
 * loads, and the page stays private: no-store, noindex, and never rendered for
 * a signed-out visitor, who is sent through sign-in with a return path.
 */
export default async function BoardSharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isBoardToken(token)) notFound();

  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/board/${token}`)}`);

  const supabase = await createClient();
  if (!supabase) {
    return <Unavailable message="The authentication service could not be reached. Try again in a moment." />;
  }

  const { data, error } = await supabase.rpc("resolve_board_share", { requested_token: token });
  if (error) {
    console.error("resolve_board_share failed", error);
    return (
      <Unavailable
        message={
          error.code === "PGRST202"
            ? "Board sharing needs a database update. Re-run supabase/schema.sql, then reload this page."
            : "This link could not be checked. Try again in a moment."
        }
      />
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as ShareRow | undefined;
  if (!row) notFound();

  return <SharedBoard token={token} subjectId={row.subject_id} canEdit={Boolean(row.can_edit)} />;
}
