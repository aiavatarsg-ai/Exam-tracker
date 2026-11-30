import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";

export const metadata: Metadata = {
  title: "Page not found",
  description: "That page is not on the menu. Head back to Uncooked and keep revising.",
  robots: { index: false, follow: false },
};

export default async function NotFound() {
  // The nonce-based CSP is applied per request, so this page must be rendered
  // dynamically; otherwise its scripts are baked in without the nonce and the
  // browser blocks them.
  await connection();

  return (
    <main className="notfound" id="main">
      <section className="notfound-card">
        <Link className="notfound-brand" href="/" aria-label="Uncooked home">
          <img src="/brand/uncooked-icon-dark.png" alt="" width="72" height="72" />
        </Link>
        <p className="context-label">404 · Off the syllabus</p>
        <p className="notfound-code" aria-hidden="true">404</p>
        <h1>This page is not on the menu.</h1>
        <p className="muted">The link may be old, or the page may have moved. Your progress is safe.</p>
        <div className="notfound-actions">
          <Link className="button primary" href="/">Back to Uncooked</Link>
          <Link className="button" href="/login">Sign in</Link>
        </div>
      </section>
    </main>
  );
}
