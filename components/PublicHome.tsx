import Link from "next/link";
import LoginForm from "@/app/login/LoginForm";

export default function PublicHome({
  message,
  messageTone = "error",
  authenticated = false,
  next = "/",
}: {
  message?: string;
  messageTone?: "success" | "error";
  authenticated?: boolean;
  next?: string;
}) {
  if (authenticated) {
    return (
      <main className="auth-shell">
        <section className="auth-card auth-card-brand">
          <Link className="auth-brand-link" href="/" aria-label="Uncooked home">
            <img className="auth-brand-icon" src="/brand/uncooked-icon-dark.png" alt="Uncooked" width="96" height="96" />
          </Link>
          <h1>You’re already signed in</h1>
          <p className="muted">Open Uncooked to continue revising.</p>
          <Link className="button primary wide" href={next}>Open Uncooked</Link>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-shell">
      <section className="auth-card auth-card-brand">
        <Link className="auth-brand-link" href="/" aria-label="Uncooked home">
          <img className="auth-lockup" src="/brand/uncooked-lockup-dark.png" alt="Uncooked — From cooked to booked." width="420" height="416" />
        </Link>
        <h1 className="sr-only">Uncooked</h1>
        <p className="muted auth-subtitle">Your secure place to track the syllabus, revise deliberately and stay on board.</p>
        {message && <p className={`form-message ${messageTone}-message`} role="alert">{message}</p>}
        <LoginForm next={next} />
      </section>
    </main>
  );
}
