import { handleAuthRedirect } from "@/lib/auth-redirect";

/**
 * Landing route for the recommended Supabase email templates:
 *
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup&next=/
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=%2Fsettings%2Fsecurity%3Freset%3D1
 *
 * Verifying a token hash does not need the browser that started the sign-up,
 * and it does not ask the user to type a code.
 */
export async function GET(request: Request) {
  return handleAuthRedirect(request);
}
