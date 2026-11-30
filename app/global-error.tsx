"use client";

import "./globals.css";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <main className="notfound">
          <section className="notfound-card error-card">
            <a className="notfound-brand" href="/" aria-label="Uncooked home">
              <img src="/brand/uncooked-icon-dark.png" alt="" width="72" height="72" />
            </a>
            <p className="context-label">Uncooked</p>
            <h1>The app could not start.</h1>
            <p className="muted">Refresh the page. If it keeps happening, contact Bylance Technologies.</p>
            <div className="notfound-actions">
              <button className="button primary" onClick={reset}>Reload</button>
              <a className="button" href="/">Back to Uncooked</a>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
