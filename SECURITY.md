# Security

Uncooked is built and operated by Bylance Technologies. This document maps the security checklist to the implementation and lists the operational steps that live outside the repository.

## Implemented in the app

| Control | Where |
| --- | --- |
| Secure authentication | Supabase Auth email/password; sessions stored in cookies via `@supabase/ssr` |
| Password hashing | Handled server-side by Supabase Auth (bcrypt); the app never stores passwords |
| JWT signing | Supabase Auth signs and rotates access/refresh tokens; no JWT secret exists in app code |
| No auth tokens in `localStorage` | No `localStorage`/`sessionStorage` usage in app code |
| MFA | TOTP enrollment/removal at `/settings/security`; `/admin` requires `aal2` |
| Admin access control | Server-side role check in `app/admin/page.tsx` plus `is_admin_aal2()` in RLS |
| Two-admin cap | `protect_profile_fields()` trigger and admin UI guard |
| Row-level security | Every app table has RLS enabled in `supabase/schema.sql` |
| BOLA / IDOR | Owner-only write policies for progress, notes, exam dates, and personal cards |
| Share-link authorization | `boards` is owner-only; link holders reach it solely through `load_board_share()`/`save_board_share()`, SECURITY DEFINER functions that take the token as an argument and re-check it on every call, so one link opens exactly one board |
| Share-link secrets | 128-bit tokens from `crypto.getRandomValues`, shape-constrained by `board_shares_token_shape`; tokens are resolved by value, never listed, and `board_shares` has no read policy |
| Share-link scope | `save_board_share()` refuses view-only links (`42501`) and re-validates scene shape and the 16 MB cap before upserting; `protect_board_identity()` keeps any path from re-pointing a row's owner or subject |
| SQL injection | Supabase query builder + parameterised RPCs; no string-concatenated SQL in app code |
| XSS | React escaping; no `dangerouslySetInnerHTML`; CSP blocks inline/remote script abuse; document previews sandboxed |
| Server-side validation | Upload MIME/extension/size checks, URL validation, length caps, role checks in Postgres |
| CSRF | Same-origin `Origin` check for state-changing requests in `proxy.ts`; Supabase cookies use `SameSite` |
| Open redirect | `/auth/callback`, `/auth/confirm` and the `/auth/*` fallback only accept same-site paths (`/...`, not `//` or `/\`) |
| SSRF | `safePublicHttpUrl()` rejects non-http(s), credentials, localhost, and private/link-local hosts |
| Rate limiting | In-memory token buckets in `lib/rate-limit.ts`, applied in `proxy.ts` |
| Upload validation | `lib/upload.ts` + Supabase bucket MIME and 25 MB limits |
| Security headers | CSP, HSTS (production), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP |
| No source maps in production | `productionBrowserSourceMaps: false` |
| No framework fingerprint | `poweredByHeader: false` |
| Sensitive pages uncached | `Cache-Control: no-store` and `X-Robots-Tag: noindex` for `/admin`, `/settings`, `/auth`, `/board` (share tokens must not land in a shared cache) |
| Sensitive data in logs | No `console.*` in app code; error pages log only a digest |
| Dependency hygiene | `npm audit` currently reports 13 advisories: 7 in `next` (all `<=16.4.4`, cleared by the pending security upgrade) and 6 transitive through `@excalidraw/excalidraw`'s optional mermaid tooling, whose only offered fix is a downgrade to 0.17.6. None are reachable in this app's usage — the mermaid/text-to-diagram path is not enabled. Re-run `npm audit` before each release |
| Default credentials | No seeded passwords; admin bootstrap is local-only and uses environment variables |
| Webhook signatures | No webhooks are configured; if one is added, verify the provider signature before parsing |
| Document URL safety | `documents_url_http_check` constraint + client-side validation |
| Storage write protection | Files are readable by public URL; anonymous bucket listing is disabled; insert/update/delete restricted to `is_admin_aal2()` |

## Operational steps (host / Supabase dashboard)

These cannot be done from the repository:

1. **Supabase Auth URL configuration**
   - Site URL: `https://<your-domain>`
   - Redirect URL: `https://<your-domain>/auth/callback`
2. **Supabase CORS / allowed origins**
   - Keep the default Supabase API CORS behaviour; the app exposes no custom API routes.
3. **Storage bucket**
   - Re-run `supabase/schema.sql` so the `exam-docs` bucket and policies exist.
   - Re-run it after any schema change. It is idempotent: built-in topics that still match for subject, module, and title are updated in place and keep their progress, while built-in topics removed from the syllabus are deleted and their progress rows cascade. Custom topics are untouched.
   - Files are readable by their public URL; writes are admin-only.
4. **Admin accounts**
   - Run `npm run create:admins` locally with a service-role key that is never deployed.
   - Sign in, enroll TOTP at `/settings/security`, then open `/admin`.
5. **Rate limiting at scale**
   - The built-in limiter is per-instance memory. On multi-instance/serverless hosts, add a shared store (Redis/Upstash) or an edge/WAF rate limit for strict global enforcement.
6. **Logs and monitoring**
   - Keep host logs free of request bodies, emails, tokens, notes, and uploaded document contents.
   - Alert on repeated 401/403/429 responses and on admin role changes.
7. **Backups**
   - Enable Supabase point-in-time recovery or scheduled backups before launch.
8. **Dependency updates**
   - Run `npm audit` and update dependencies before each release.

## Reporting a vulnerability

Contact Bylance Technologies at [bylancetechnologies@gmail.com](mailto:bylancetechnologies@gmail.com) or X [@BylanceTech](https://x.com/BylanceTech). Please do not open a public issue for an unresolved vulnerability.
