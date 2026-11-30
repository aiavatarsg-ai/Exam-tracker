"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Keep the log free of tokens, emails, notes, and other personal data.
    console.error("Uncooked route error", error.digest ?? "no-digest");
  }, [error]);

  return (
    <main className="notfound" id="main">
      <section className="notfound-card error-card">
        <Link className="notfound-brand" href="/" aria-label="Uncooked home">
          <img src="/brand/uncooked-icon-dark.png" alt="" width="72" height="72" />
        </Link>
        <p className="context-label">Something went wrong</p>
        <h1>We could not load this page.</h1>
        <p className="muted">Your saved progress is stored in Supabase and is not affected. Try again, or go back to the tracker.</p>
        <div className="notfound-actions">
          <button className="button primary" onClick={reset}>Try again</button>
          <a className="button" href="/">Back to Uncooked</a>
        </div>
      </section>
    </main>
  );
}
