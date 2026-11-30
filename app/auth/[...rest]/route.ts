import { handleAuthRedirect } from "@/lib/auth-redirect";

/**
 * Safety net for alternate or older Supabase email-template paths such as
 * `/auth/verify` or `/auth/confirm-signup`. Any verification token that lands
 * under `/auth/*` is forwarded to the same handler instead of dead-ending in a
 * 404. Static routes (`/auth/callback`, `/auth/confirm`) still take precedence.
 */
export async function GET(request: Request) {
  return handleAuthRedirect(request);
}
