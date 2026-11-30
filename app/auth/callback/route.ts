import { handleAuthRedirect } from "@/lib/auth-redirect";

/**
 * Default Supabase email links return here with `?code=...` (PKCE).
 * Token-hash templates are also accepted, so links keep working while the
 * Supabase email templates are migrated.
 */
export async function GET(request: Request) {
  return handleAuthRedirect(request);
}
