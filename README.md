# Uncooked

© 2026 Bylance Technologies. Uncooked is a product of Bylance Technologies.

**Uncooked** — *From cooked to booked.* — is a secure, Supabase-backed exam preparation web app: syllabus tracking, notes, flashcards, previous-year papers, leaderboard, and an admin console.

For such products and quality, contact us via email [bylancetechnologies@gmail.com](mailto:bylancetechnologies@gmail.com) or X [@BylanceTech](https://x.com/BylanceTech).

The original single-file HTML prototype is preserved at `AI & Soft Computing Tracker.html`. The full app lives in this Next.js project.

## Stack

- Next.js 16 App Router + React 19 + TypeScript
- Supabase Auth for secure email/password accounts and TOTP multi-factor authentication
- Supabase Postgres with row-level security
- Supabase Storage for syllabus and PYQ documents
- No service-role key in the browser or in normal app runtime code
- Optional local-only admin bootstrap script for the two admin accounts

## Features

### Students
- Sign up / sign in online
- Every signup creates a Supabase user and a `profiles` row with role `student`
- Track syllabus topics across five subjects
- Per-subject exam date countdown
- Auto-saved notes and progress in Supabase
- Drawing board per subject (Excalidraw): sketch, drop photos in, attach links to anything, autosaves as you draw
- Share a board with a friend through a secret link — view-only or can-edit, revocable at any time
- Built-in AI & Soft Computing flashcard deck
- Create/delete personal flashcards
- Join the leaderboard with a display name
- Leaderboard updates from saved progress
- Syllabus and PYQ documents in separate tabs with safe previews

### Admins / moderators
- Exactly two admin users are intended: created by `npm run create:admins`
- Admin role management in `/admin`, also enforced in Postgres RLS/triggers
- Admin content management: topics, syllabus/PYQ uploads and links, global flashcards
- Moderator leaderboard moderation: hide/restore profiles and clear leaderboard names
- Analytics: average progress per subject and distribution buckets
- Admin console requires a verified MFA session (`aal2`)

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create a Supabase project at <https://supabase.com>.

3. In the Supabase SQL editor, run:

   ```text
   supabase/schema.sql
   ```

   This creates tables, indexes, RLS policies, triggers, seed subjects/topics, the live `get_leaderboard()` function, and the public `exam-docs` storage bucket with admin-only write policies.

   Re-running the file is safe and is required after pulling schema changes. It updates built-in topics in place when the subject, module, and title still match, so progress on those topics is preserved. Built-in topics that are no longer in the seed list are deleted, and their progress rows are removed with them. Custom topics added in the admin console are never touched. After the update, admin content writes require an `aal2` MFA session.

4. Configure environment variables:

   ```bash
   cp .env.example .env.local
   ```

   Fill in:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
   NEXT_PUBLIC_SITE_URL=http://localhost:3001
   # Optional: NEXT_PUBLIC_CONTACT_PHONE=+91 90000 00000
   ```

5. Run the app:

   ```bash
   npm run dev
   ```

## Drawing boards and share links

**Notes → Board** opens a per-subject Excalidraw canvas. The whole scene (photos included, stored as data URLs inside it) is autosaved to one `boards` row per user per subject, capped at 16 MB. Photos stay in the row rather than a Storage bucket, so the row is the artwork.

**Share board** creates a secret link of the form `/board/<32-hex-token>`:

- The token is 128 bits from `crypto.getRandomValues` — the URL is the capability, there is no invitee list to guess.
- Choose **View only** (they can pan around, not change it) or **Can edit** (their strokes save to your board).
- Anyone holding the link must sign in first; signed-out visitors are sent through `/login?next=…` and returned to the board.
- Links are listed in the dialog and can be revoked, which stops them working immediately.

`boards` is readable and writable only by its owner. Link holders never touch the table directly: they go through the `load_board_share()` / `save_board_share()` SECURITY DEFINER functions, which re-check the token on every call, so a link grants access to exactly one board and nothing else.

### Excalidraw fonts

Excalidraw fetches its handwriting fonts at runtime. This app's CSP only allows same-origin fonts, so they are served from `public/fonts` instead of the default CDN. They were copied out of the package:

```bash
Copy-Item -Recurse node_modules\@excalidraw\excalidraw\dist\prod\fonts public\
Remove-Item -Recurse public\fonts\Xiaolai   # optional: 429 KB, rarely used
```

`components/excalidraw-setup.ts` points `window.EXCALIDRAW_ASSET_PATH` at `/` so those paths are what the canvas requests. Refresh the copy after upgrading `@excalidraw/excalidraw`. CJK text falls back to system fonts — a deliberate tradeoff to keep `public/fonts` small.

## Email confirmation and sign-up links

Sign-up uses Supabase email confirmation (no code to type). Two routes finish the flow:

- `/auth/callback` — handles Supabase's default link (`?code=...`, PKCE). It must be opened in the same browser that signed up.
- `/auth/confirm` — handles a direct token-hash link (`?token_hash=...&type=...`). It works on any device and is the recommended template.

Both routes are safe to hit repeatedly: a used link redirects to the app when a session exists, and an invalid one sends the user back to `/login` with a readable message and a **Resend confirmation email** button.

### Supabase dashboard setup (required)

1. **Authentication → URL Configuration**
   - **Site URL**: `http://localhost:3001` while developing; your production origin after deploy.
   - **Redirect URLs**: add `http://localhost:3001/auth/callback` and `http://localhost:3001/auth/confirm` (plus the production equivalents).
2. **Authentication → Email Templates → Confirm signup** — paste `supabase/email-templates/confirm-signup.html`.
3. **Authentication → Email Templates → Reset password** — paste `supabase/email-templates/reset-password.html`.
4. Keep **Confirm email** enabled under Authentication → Providers → Email.

If you prefer Supabase's built-in templates, that also works — the default `{{ .ConfirmationURL }}` returns to `/auth/callback`; just make sure the redirect URLs above are allow-listed.

`npm run dev` starts on port 3001 to match `NEXT_PUBLIC_SITE_URL` in `.env.example`, so the link in the email and the running app agree.

## Update the syllabus topics

`supabase/topics.seed.json` is the canonical topic list for the five subjects (267 topics). To change the syllabus, edit that file, mirror the same rows into the generated `insert into _topic_seed ... values` block in `supabase/schema.sql`, then sync the live project:

```bash
npm run sync:topics             # dry run: shows what would be added, removed, and remapped
npm run sync:topics -- --apply  # write the changes
```

The sync script:

- Adds or updates the seed topics and marks them as built-in.
- Carries progress across where an old topic maps to a new one (exact title, plus the explicit map in the script for renamed AISC topics).
- Deletes built-in topics that are no longer in the seed list; their remaining progress rows cascade away. Custom topics (`is_builtin = false`) are left alone.
- Writes a JSON backup of the current topics and progress to your temp directory before applying anything.
- Requires `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`; never expose it with a `NEXT_PUBLIC_` prefix.

## Import syllabus and PYQ files

Use the admin dashboard for one-off uploads, or `scripts/import-exam-docs.mjs` when the files already live on disk (for example a batch of previous-year papers):

```bash
npm run import:docs -- --subject se --kind pyq --prefix "Software Engineering - " --strip-prefix "SE " "C:\papers\SE May 2025.pdf"
```

- `--subject` is a subject id from the `subjects` table (`aisc`, `dbs`, `dwm`, `se`, `cn`), `--kind` is `pyq` or `syllabus`.
- Each file is sniffed as a real PDF/PNG/JPG/WebP, capped at 25 MB, uploaded to the `exam-docs` bucket under `<subject>/<kind>/`, and inserted into `documents`.
- Titles come from the file name (with `--prefix` prepended and `--strip-prefix` removed); dated files are ordered newest first and their meta line reads like "May 2025 previous-year paper".
- Re-running skips titles that already exist, so it is safe to repeat.
- Add `--dry-run` to preview. Requires `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`.

## Create the two admin users

There are exactly two supported admin accounts. Do not manually promote users through day-to-day app access.

Add this to `.env.local` (or export in your shell), then run the script locally:

```bash
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
ADMIN_1_EMAIL=admin1@example.com
ADMIN_1_PASSWORD=use-a-strong-password-1
ADMIN_1_NAME=Admin One
ADMIN_2_EMAIL=admin2@example.com
ADMIN_2_PASSWORD=use-a-strong-password-2
ADMIN_2_NAME=Admin Two
```

```bash
npm run create:admins
```

The script:

- Creates the two auth users if they do not exist
- Updates their passwords/display names if they do exist
- Sets their `profiles.role` to `admin`
- Refuses to proceed if a different admin already exists
- Verifies there are exactly two admin profiles at the end

Do not prefix `SUPABASE_SERVICE_ROLE_KEY` with `NEXT_PUBLIC_`. Do not commit `.env.local`. The normal web app never uses the service-role key.

After the first admin sign-in, open **Security** in the tracker sidebar and enroll TOTP. The `/admin` console refuses to load until the session reaches `aal2`.

To replace an admin later, demote one admin to `moderator` or `student` in the database or by an existing admin through the UI, then run the script again with the new target email. The schema enforces a maximum of two `admin` profiles.

## Publish online

The app is a standard Next.js 16 Node app. Any host that supports Next.js works.

### Vercel

1. Push this project to a Git repository.
2. Import the repo in Vercel.
3. Add environment variables:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_SITE_URL=https://your-domain`
   - optional `NEXT_PUBLIC_CONTACT_PHONE`
4. Deploy.
5. In Supabase Dashboard → Authentication → URL Configuration, set Site URL and redirect URLs:
   - `https://your-domain`
   - `https://your-domain/auth/callback`
6. Create the two admin users once from your local machine with `npm run create:admins`.

### Docker / any Node host

```bash
docker build \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key \
  --build-arg NEXT_PUBLIC_SITE_URL=https://your-domain \
  -t uncooked .
docker run -p 3000:3000 uncooked
```

The image uses Next.js standalone output, runs as a non-root user, and serves on port 3000.

### Netlify

`netlify.toml` is included with the Next.js plugin and Node 22. Set the same environment variables in the Netlify UI.

Do **not** add `SUPABASE_SERVICE_ROLE_KEY` to the host unless you deliberately want a privileged bootstrap there. The published app does not need it.

## Security model

See [SECURITY.md](SECURITY.md) for the full checklist mapping. Highlights:

- All app tables have row-level security enabled.
- Students can read global subjects/topics/documents/flashcards.
- Students can read/write only their own progress, notes, exam dates, custom flashcards, and display name.
- Staff can read aggregate analytics inputs for moderation but cannot write another user's progress.
- Only admins with an `aal2` MFA session can change roles, edit subjects/topics/documents, or manage global flashcards.
- A trigger prevents more than two `admin` profiles and prevents non-admins from changing their own role or leaderboard visibility, even with direct API calls.
- `get_leaderboard()` is a security-definer function that returns only display names, percentages, and per-subject percentages — never user IDs or raw progress rows.
- Document links must be public `http(s)` URLs; private/local addresses are rejected before insert.
- Uploads are limited to PDF/PNG/JPG/WEBP, 25 MB per file, 10 files per batch, with sanitized filenames.
- Auth sessions live in Supabase `SameSite=Lax` cookies, never `localStorage`. The cookie is not `HttpOnly` because the browser client refreshes the token; XSS is blocked by CSP and the app never renders untrusted HTML.
- The proxy adds CSP, HSTS, nosniff, frame denial, referrer and permissions policies, same-origin CSRF checks, and rate limits.

## Commands

```bash
npm run dev           # start dev server on http://localhost:3001
npm run build         # production build
npm run typecheck     # TypeScript check
npm run create:admins # create/update the two admin accounts locally
npm run import:docs   # upload local syllabus/PYQ files; see flags above
npm run sync:topics   # dry-run topic sync; add -- --apply to write
npm start             # serve production build
```
