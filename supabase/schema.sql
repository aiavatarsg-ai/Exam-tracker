-- Exam Prep Tracker — Supabase schema, RLS, and seed data
-- Run this in the Supabase SQL editor after creating your project.

create extension if not exists pgcrypto;

do $$
begin
  create type public.app_role as enum ('student', 'moderator', 'admin');
exception
  when duplicate_object then null;
end
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  role public.app_role not null default 'student',
  leaderboard_visible boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.subjects (
  id text primary key,
  name text not null,
  short_name text not null,
  accent smallint not null check (accent between 1 and 5),
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(),
  subject_id text not null references public.subjects(id) on delete cascade,
  module text not null default 'My topics',
  title text not null,
  sort_order integer not null default 100,
  is_builtin boolean not null default false,
  created_at timestamptz not null default now(),
  unique (subject_id, module, title)
);

create index if not exists topics_subject_sort_idx on public.topics(subject_id, sort_order, created_at);

create table if not exists public.user_progress (
  user_id uuid not null references public.profiles(id) on delete cascade,
  topic_id uuid not null references public.topics(id) on delete cascade,
  done boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, topic_id)
);

create table if not exists public.exam_dates (
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id text not null references public.subjects(id) on delete cascade,
  exam_date date not null,
  primary key (user_id, subject_id)
);

create table if not exists public.notes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id text not null references public.subjects(id) on delete cascade,
  body text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, subject_id)
);

-- Drawing boards: one canvas per user per subject, stored as a serialized
-- Excalidraw scene. Photos travel inside the scene, so the row is the artwork.
create table if not exists public.boards (
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id text not null references public.subjects(id) on delete cascade,
  scene jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, subject_id)
);

-- Share links. The token is the capability: whoever holds the URL can open the
-- board, so it carries 128 bits of randomness and is never enumerable.
create table if not exists public.board_shares (
  token text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id text not null references public.subjects(id) on delete cascade,
  can_edit boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (user_id, subject_id)
    references public.boards(user_id, subject_id) on delete cascade
);

create index if not exists board_shares_owner_idx on public.board_shares(user_id, subject_id);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  subject_id text not null references public.subjects(id) on delete cascade,
  kind text not null check (kind in ('syllabus', 'pyq')),
  title text not null,
  meta text not null default '',
  url text not null,
  sort_order integer not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists documents_subject_kind_idx on public.documents(subject_id, kind, sort_order);

-- Only public http(s) document links are allowed. NOT VALID keeps older rows from blocking the migration,
-- while every new insert/update is still checked.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'documents_url_http_check' and conrelid = 'public.documents'::regclass
  ) then
    alter table public.documents
      add constraint documents_url_http_check
      check (url ~* '^https?://[^[:space:]]+$') not valid;
  end if;
end;
$$;

create table if not exists public.flashcards (
  id uuid primary key default gen_random_uuid(),
  subject_id text not null references public.subjects(id) on delete cascade,
  module text not null default '',
  question text not null,
  answer text not null,
  -- NULL owner means global/admin-managed content visible to everyone.
  owner_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists flashcards_subject_idx on public.flashcards(subject_id, owner_id, module);

-- Public document bucket for syllabus PDFs/images and PYQs is configured near the end of this file,
-- after helper functions exist.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role in ('admin', 'moderator'));
$$;

-- Sensitive admin writes require a verified MFA session (AAL2), not just an admin role.
create or replace function public.is_admin_aal2()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin()
    and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

create or replace function public.subject_pct(uid uuid, sid text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(round(
    100.0 * count(up.topic_id) / nullif((select count(*) from public.topics where subject_id = sid), 0)
  ), 0)::integer
  from public.user_progress up
  join public.topics t on t.id = up.topic_id
  where up.user_id = uid and up.done and t.subject_id = sid;
$$;

create or replace function public.get_leaderboard()
returns table(display_name text, overall_pct integer, subject_scores jsonb)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(nullif(display_name, ''), 'Student') as display_name,
    round((
      public.subject_pct(id, 'aisc') +
      public.subject_pct(id, 'dbs') +
      public.subject_pct(id, 'dwm') +
      public.subject_pct(id, 'se') +
      public.subject_pct(id, 'cn')
    ) / 5.0)::integer as overall_pct,
    jsonb_build_object(
      'aisc', public.subject_pct(id, 'aisc'),
      'dbs', public.subject_pct(id, 'dbs'),
      'dwm', public.subject_pct(id, 'dwm'),
      'se', public.subject_pct(id, 'se'),
      'cn', public.subject_pct(id, 'cn')
    ) as subject_scores
  from public.profiles
  where leaderboard_visible = true
  order by overall_pct desc, created_at asc;
$$;

revoke all on function public.get_leaderboard() from public;
grant execute on function public.get_leaderboard() to authenticated;

-- A share token is resolved by value, never by listing. The recipient of a link
-- must be able to find the board it points at without being able to read anyone
-- else's links, so this lookup (and the load/save functions below) run as the
-- function owner. resolve_board_share() answers "does this token exist, and may
-- it edit?" for the server page without shipping the scene across the wire.
create or replace function public.resolve_board_share(requested_token text)
returns table(owner_id uuid, subject_id text, can_edit boolean)
language sql
stable
security definer
set search_path = public
as $$
  select s.user_id, s.subject_id, s.can_edit
  from public.board_shares s
  where s.token = requested_token
  limit 1;
$$;

-- board_shares is deliberately unreadable by link holders, so a token can never
-- be listed, and the boards policies cannot ask it questions. Link holders reach
-- the board through these two functions instead: the token travels as an
-- argument rather than as row data, so possessing it is the only way in. Both
-- run as the function owner, re-check the link on every call, and are the only
-- path from a token to a scene.
create or replace function public.load_board_share(requested_token text)
returns table(owner_id uuid, subject_id text, can_edit boolean, scene jsonb)
language sql
stable
security definer
set search_path = public
as $$
  select s.user_id, s.subject_id, s.can_edit, b.scene
  from public.board_shares s
  join public.boards b
    on b.user_id = s.user_id and b.subject_id = s.subject_id
  where s.token = requested_token
  limit 1;
$$;

-- Saving through a share link. Only a link that grants edit may write, and the
-- scene is validated here as well as by the table's CHECK constraint so the
-- app gets a message it can show instead of a bare constraint violation.
create or replace function public.save_board_share(requested_token text, new_scene jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  link record;
  saved_at timestamptz;
begin
  select s.user_id, s.subject_id, s.can_edit
    into link
    from public.board_shares s
    where s.token = requested_token
    limit 1;

  if not found or not link.can_edit then
    raise exception 'This link is view-only.' using errcode = '42501';
  end if;

  if jsonb_typeof(new_scene) is distinct from 'object'
     or length(new_scene::text) > 16777216 then
    raise exception 'That board is too large to save.' using errcode = '22023';
  end if;

  saved_at := now();
  insert into public.boards (user_id, subject_id, scene, updated_at)
  values (link.user_id, link.subject_id, new_scene, saved_at)
  on conflict (user_id, subject_id)
  do update set scene = excluded.scene, updated_at = excluded.updated_at;

  return saved_at;
end;
$$;

-- Helper functions used by RLS policies. Postgres grants EXECUTE to PUBLIC by
-- default, which would let the unauthenticated `anon` role probe role checks and
-- progress percentages directly over REST. Only signed-in users need them.
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.is_staff() from public, anon;
revoke execute on function public.is_admin_aal2() from public, anon;
revoke execute on function public.subject_pct(uuid, text) from public, anon;
revoke execute on function public.resolve_board_share(text) from public, anon;
revoke execute on function public.load_board_share(text) from public, anon;
revoke execute on function public.save_board_share(text, jsonb) from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_admin_aal2() to authenticated;
grant execute on function public.subject_pct(uuid, text) to authenticated;
grant execute on function public.resolve_board_share(text) to authenticated;
grant execute on function public.load_board_share(text) to authenticated;
grant execute on function public.save_board_share(text, jsonb) to authenticated;

-- Create a profile whenever a user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Backfill profiles for accounts that were created before this schema was installed.
insert into public.profiles (id, display_name)
select
  u.id,
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(u.email, '@', 1), ''),
    'Student'
  )
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

create or replace function public.ensure_profile(display_name text default null)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  created public.profiles;
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  select * into created from public.profiles where id = uid;
  if found then
    return created;
  end if;

  insert into public.profiles (id, display_name)
  select
    u.id,
    coalesce(
      nullif(trim(display_name), ''),
      nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
      nullif(split_part(u.email, '@', 1), ''),
      'Student'
    )
  from auth.users u
  where u.id = uid
  returning * into created;

  return created;
end;
$$;

revoke all on function public.ensure_profile(text) from public;
grant execute on function public.ensure_profile(text) to authenticated;

-- Prevent non-admins from granting themselves privileges, even with direct API calls.
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role = 'admin' and old.role is distinct from 'admin' then
    if (select count(*) from public.profiles where role = 'admin' and id <> new.id) >= 2 then
      raise exception 'Only two admin accounts can exist.' using errcode = '42501';
    end if;
  end if;

  if public.is_admin_aal2() or auth.role() = 'service_role' then
    return new;
  end if;

  -- Everyone else keeps their role. Staff (moderators) may still moderate the
  -- leaderboard visibility and display name; normal users may only edit their own name.
  new.role := old.role;
  if not public.is_staff() then
    new.leaderboard_visible := old.leaderboard_visible;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_fields on public.profiles;
create trigger protect_profile_fields
before update on public.profiles
for each row execute function public.protect_profile_fields();

-- Even with owner-only policies this is worth having: it makes the board's
-- identity immutable for every path, including save_board_share() running as the
-- function owner, so no write can re-point a row at someone else's subject.
create or replace function public.protect_board_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_id is distinct from old.user_id
     or new.subject_id is distinct from old.subject_id then
    raise exception 'A board cannot change owner or subject.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_board_identity on public.boards;
create trigger protect_board_identity
before update on public.boards
for each row execute function public.protect_board_identity();

alter table public.profiles enable row level security;
alter table public.subjects enable row level security;
alter table public.topics enable row level security;
alter table public.user_progress enable row level security;
alter table public.exam_dates enable row level security;
alter table public.notes enable row level security;
alter table public.boards enable row level security;
alter table public.board_shares enable row level security;
alter table public.documents enable row level security;
alter table public.flashcards enable row level security;

-- Profiles: users can see themselves; staff can see all for admin/moderation.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (auth.uid() = id or public.is_staff());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (auth.uid() = id or public.is_staff())
  with check (auth.uid() = id or public.is_staff());

-- Subjects/topics/documents are readable by signed-in users and writable by admins with MFA.
drop policy if exists subjects_select on public.subjects;
create policy subjects_select on public.subjects for select to authenticated using (true);
drop policy if exists subjects_admin on public.subjects;
create policy subjects_admin on public.subjects for all to authenticated using (public.is_admin_aal2()) with check (public.is_admin_aal2());

drop policy if exists topics_select on public.topics;
create policy topics_select on public.topics for select to authenticated using (true);
drop policy if exists topics_admin on public.topics;
create policy topics_admin on public.topics for all to authenticated using (public.is_admin_aal2()) with check (public.is_admin_aal2());

drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated using (is_active or public.is_admin());
drop policy if exists documents_admin on public.documents;
create policy documents_admin on public.documents for all to authenticated using (public.is_admin_aal2()) with check (public.is_admin_aal2());

-- Progress: owner can read/write; staff can read for analytics but never write another user's rows.
drop policy if exists progress_owner on public.user_progress;
drop policy if exists progress_select on public.user_progress;
create policy progress_select on public.user_progress for select to authenticated
  using (auth.uid() = user_id or public.is_staff());
drop policy if exists progress_insert on public.user_progress;
create policy progress_insert on public.user_progress for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists progress_update on public.user_progress;
create policy progress_update on public.user_progress for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists progress_delete on public.user_progress;
create policy progress_delete on public.user_progress for delete to authenticated
  using (auth.uid() = user_id);

drop policy if exists exam_dates_owner on public.exam_dates;
create policy exam_dates_owner on public.exam_dates for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists notes_owner on public.notes;
create policy notes_owner on public.notes for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Boards: the owner reads and writes their own canvas. Link holders never touch
-- this table directly — they go through load_board_share()/save_board_share(),
-- which authenticate the token instead of a row, so a shared board is not
-- readable by every signed-in user just because a link exists for it.
-- `protect_board_identity` freezes owner and subject, so these checks can trust
-- the values they evaluate.
drop policy if exists boards_select on public.boards;
create policy boards_select on public.boards for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists boards_insert on public.boards;
create policy boards_insert on public.boards for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists boards_update on public.boards;
create policy boards_update on public.boards for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists boards_delete on public.boards;
create policy boards_delete on public.boards for delete to authenticated
  using (auth.uid() = user_id);

-- Share links are managed only by the person who created them. Recipients reach
-- the board through load_board_share()/save_board_share(), so a token can never
-- be listed.
drop policy if exists board_shares_owner on public.board_shares;
create policy board_shares_owner on public.board_shares for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Retire the superseded helpers only once no policy references them any more.
-- The earlier version of this file granted link holders row access through
-- can_view_board()/can_edit_board(); both are gone in favour of the token-checked
-- functions above, and an idempotent re-run must not resurrect them.
drop function if exists public.can_view_board(uuid, text);
drop function if exists public.can_edit_board(uuid, text);

-- Flashcards: visible if global or owned by the user. Admin manages globals; owner manages own.
drop policy if exists flashcards_select on public.flashcards;
create policy flashcards_select on public.flashcards for select to authenticated
  using (owner_id is null or owner_id = auth.uid() or public.is_admin());
drop policy if exists flashcards_insert on public.flashcards;
create policy flashcards_insert on public.flashcards for insert to authenticated
  with check (
    (owner_id = auth.uid()) or (owner_id is null and public.is_admin_aal2())
  );
drop policy if exists flashcards_update on public.flashcards;
create policy flashcards_update on public.flashcards for update to authenticated
  using (owner_id = auth.uid() or public.is_admin_aal2())
  with check (owner_id = auth.uid() or public.is_admin_aal2());
drop policy if exists flashcards_delete on public.flashcards;
create policy flashcards_delete on public.flashcards for delete to authenticated
  using (owner_id = auth.uid() or public.is_admin_aal2());

-- Seed subjects.
insert into public.subjects (id, name, short_name, accent, sort_order) values
  ('aisc', 'AI & Soft Computing', 'AI & SC', 3, 10),
  ('dbs', 'Database Systems', 'Database', 4, 20),
  ('dwm', 'Data Warehouse & Mining', 'DWM', 5, 30),
  ('se', 'Software Engineering', 'Software Eng.', 1, 40),
  ('cn', 'Computer Network', 'Networks', 2, 50)
on conflict (id) do update set
  name = excluded.name,
  short_name = excluded.short_name,
  accent = excluded.accent,
  sort_order = excluded.sort_order;

-- Seed topics. Re-running updates the built-in rows in place (matched on
-- subject + module + title), so progress on topics that still exist is
-- preserved. Built-in topics that are no longer part of the syllabus are
-- removed; their progress rows cascade away. Custom topics added by an admin
-- are never touched.
drop table if exists _topic_seed;
create temporary table _topic_seed (
  subject_id text not null,
  module text not null,
  title text not null,
  sort_order integer not null
);

insert into _topic_seed (subject_id, module, title, sort_order) values
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Definition of AI and history of AI', 10),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Intelligent agents: agents and environments', 11),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Rationality and nature of environment', 12),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Structure of an agent and types of agents', 13),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'PEAS properties', 14),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Introduction to soft computing', 15),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Randomness, vagueness, approximation, uncertainty', 16),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Soft computing vs hard computing', 17),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Various types of soft computing techniques', 18),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Applications of AI and applications of soft computing', 19),
  ('aisc', 'Module I · Intro to AI & Soft Computing', 'Self-learning: Case studies of intelligent agents in real-world systems (chatbots, recommendation systems, autonomous systems)', 20),
  ('aisc', 'Module II · Problem Solving and Search', 'Problem formulation', 21),
  ('aisc', 'Module II · Problem Solving and Search', 'Uninformed: Depth Limited Search, Depth First Iterative Deepening (DFID)', 22),
  ('aisc', 'Module II · Problem Solving and Search', 'Informed: Hill climbing search, A* search', 23),
  ('aisc', 'Module II · Problem Solving and Search', 'Constraint Satisfaction Problem solving', 24),
  ('aisc', 'Module II · Problem Solving and Search', 'Water jug problem', 25),
  ('aisc', 'Module II · Problem Solving and Search', 'Min-Max algorithm', 26),
  ('aisc', 'Module II · Problem Solving and Search', 'Alpha-Beta pruning', 27),
  ('aisc', 'Module II · Problem Solving and Search', 'Self-learning: Memory bound algorithms: SMA, SMA*', 28),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'Knowledge-based agents', 29),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'FOL: syntax and semantics', 30),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'Knowledge engineering in FOL', 31),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'Inference in FOL: unification, forward chaining, backward chaining, resolution', 32),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'Partial order planning', 33),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'Hierarchical planning', 34),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'Conditional planning', 35),
  ('aisc', 'Module III · Knowledge, Reasoning & Planning', 'Self-learning: Bayesian Belief Network; Types of planning', 36),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Biological neural system', 37),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Elements of artificial neural networks', 38),
  ('aisc', 'Module IV · Artificial Neural Networks', 'McCulloch-Pitts neuron', 39),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Activation functions: unipolar and bipolar', 40),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Hebbian learning', 41),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Perceptron', 42),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Delta learning rule', 43),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Competitive learning', 44),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Single layer feed forward ANN', 45),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Multilayer feed forward ANN', 46),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Back propagation algorithm', 47),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Kohonen Self Organizing Maps', 48),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Learning Vector Quantization (LVQ)', 49),
  ('aisc', 'Module IV · Artificial Neural Networks', 'Self-learning: Feedback neural network; Recurrent neural network; Radial basis network', 50),
  ('aisc', 'Module V · Associative Memory Networks', 'Introduction to associative memory', 51),
  ('aisc', 'Module V · Associative Memory Networks', 'Auto associative and hetero associative memory networks', 52),
  ('aisc', 'Module V · Associative Memory Networks', 'Bidirectional Associative Memory (BAM)', 53),
  ('aisc', 'Module V · Associative Memory Networks', 'Hopfield network', 54),
  ('aisc', 'Module V · Associative Memory Networks', 'Self-learning: Learning rules used in associative memory networks (Hebbian, correlation learning)', 55),
  ('aisc', 'Module VI · Fuzzy Systems', 'Fuzzy set theory', 56),
  ('aisc', 'Module VI · Fuzzy Systems', 'Fuzzy set vs crisp set', 57),
  ('aisc', 'Module VI · Fuzzy Systems', 'Fuzzy relations', 58),
  ('aisc', 'Module VI · Fuzzy Systems', 'Membership functions: triangular, trapezoid, sigmoid, Gaussian', 59),
  ('aisc', 'Module VI · Fuzzy Systems', 'Fuzzy logic basics', 60),
  ('aisc', 'Module VI · Fuzzy Systems', 'Fuzzy rules and fuzzy reasoning', 61),
  ('aisc', 'Module VI · Fuzzy Systems', 'Fuzzification methods', 62),
  ('aisc', 'Module VI · Fuzzy Systems', 'Defuzzification: Centre of Gravity, Mean-of-Max, Smallest of Max, Largest of Max', 63),
  ('aisc', 'Module VI · Fuzzy Systems', 'Mamdani model for fuzzy controllers', 64),
  ('aisc', 'Module VI · Fuzzy Systems', 'Self-learning: Takagi-Sugeno model; ANFIS, CANFIS; Genetic algorithms', 65),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Data, information and knowledge', 10),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Need for organized data storage', 11),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Examples: education, banking, healthcare, commerce, library, design, government services', 12),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'File system vs database system', 13),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Definition and functions of a DBMS', 14),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Advantages and limitations', 15),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Users of database systems', 16),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Real-world DBMS examples', 17),
  ('dbs', 'Module 1 · Data, Databases & Basics', 'Self-learning: Data privacy laws and responsible data handling', 18),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Basic idea of database models', 19),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Hierarchical, network, relational and object-based models', 20),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Three-level database architecture', 21),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Data independence', 22),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Tables, rows, columns, records, fields', 23),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Domains and attributes', 24),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Primary key, foreign key, candidate key', 25),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Relationships between tables', 26),
  ('dbs', 'Module 2 · Models, Architecture & Relational Concepts', 'Self-learning: Introduction to dashboards and reports', 27),
  ('dbs', 'Module 3 · Database Design & ER Model', 'Need for database design', 28),
  ('dbs', 'Module 3 · Database Design & ER Model', 'Entity, attribute, relationship', 29),
  ('dbs', 'Module 3 · Database Design & ER Model', 'One-to-one, one-to-many, many-to-many relationships', 30),
  ('dbs', 'Module 3 · Database Design & ER Model', 'Simple ER diagrams', 31),
  ('dbs', 'Module 3 · Database Design & ER Model', 'Converting an ER model to tables', 32),
  ('dbs', 'Module 3 · Database Design & ER Model', 'Self-learning: Databases used in mobile apps and websites', 33),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'Meaning and role of SQL', 34),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'DDL, DML, DCL, TCL', 35),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'Creating databases and tables', 36),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'Data types', 37),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'INSERT, UPDATE, DELETE commands', 38),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'SELECT statement', 39),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'WHERE clause', 40),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'ORDER BY', 41),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'Filtering using AND, OR, NOT', 42),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'Pattern matching using LIKE', 43),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'Real-life query examples', 44),
  ('dbs', 'Module 4 · SQL & Data Retrieval', 'Self-learning: Basics of NoSQL databases', 45),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'COUNT, SUM, AVG, MIN, MAX', 46),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'GROUP BY and HAVING', 47),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'Simple database reports', 48),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'Examples: marks, sales, attendance, survey, finance data', 49),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'Need for multiple tables', 50),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'Joins in simple terms: INNER JOIN and LEFT JOIN', 51),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'Examples: student-course, customer-order, product-sales', 52),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'Avoiding repetition', 53),
  ('dbs', 'Module 5 · SQL Functions, Grouping & Joins', 'Self-learning: Normalization basics', 54),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'Meaning of a transaction (ATM, online shopping, ticket booking examples)', 55),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'ACID properties', 56),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'COMMIT and ROLLBACK', 57),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'Accuracy and consistency', 58),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'Need for database security', 59),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'User roles and access control', 60),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'Password protection and authentication', 61),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'Data privacy and ethical use', 62),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'Backup and recovery basics', 63),
  ('dbs', 'Module 6 · Transactions, Security & Backup', 'Self-learning: Data privacy laws and responsible data handling', 64),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Introduction to data warehouse', 10),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Data warehouse architecture', 11),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Data warehouse vs data marts', 12),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'E-R modeling vs dimensional modeling', 13),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Star schema', 14),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Snowflake schema', 15),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Factless fact table', 16),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Fact constellation schema', 17),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Updates to the dimension tables', 18),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Major steps in the ETL process', 19),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'OLTP vs OLAP', 20),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'OLAP operations: slice, dice, roll-up, drill-down, pivot', 21),
  ('dwm', 'Module I · Introduction to Data Warehouse', 'Self-learning: Relating cloud computing with data warehousing; Real-time ETL; Introduction to Big Data', 22),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Data mining task primitives', 23),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Data mining architecture', 24),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'KDD process', 25),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Issues in data mining', 26),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Types of attributes', 27),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Statistical description of data', 28),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Data visualization', 29),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Descriptive data summarization', 30),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Cleaning', 31),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Integration and transformation', 32),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Data reduction', 33),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Data discretization and concept hierarchy generation', 34),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Applications of data mining', 35),
  ('dwm', 'Module II · Data Mining & Preprocessing', 'Self-learning: Data cleaning and data normalization methods', 36),
  ('dwm', 'Module III · Classification', 'Basic concepts of classification', 37),
  ('dwm', 'Module III · Classification', 'ID3 algorithm', 38),
  ('dwm', 'Module III · Classification', 'Naive Bayesian classification', 39),
  ('dwm', 'Module III · Classification', 'Confusion matrix, precision, recall, F1 score, specificity', 40),
  ('dwm', 'Module III · Classification', 'AUC-ROC curve', 41),
  ('dwm', 'Module III · Classification', 'Holdout and random subsampling', 42),
  ('dwm', 'Module III · Classification', 'Cross validation', 43),
  ('dwm', 'Module III · Classification', 'Bootstrap', 44),
  ('dwm', 'Module III · Classification', 'Self-learning: Ensemble models', 45),
  ('dwm', 'Module IV · Clustering', 'Types of data in cluster analysis', 46),
  ('dwm', 'Module IV · Clustering', 'Partitioning methods: k-Means, k-Medoids', 47),
  ('dwm', 'Module IV · Clustering', 'Hierarchical methods: agglomerative, divisive', 48),
  ('dwm', 'Module IV · Clustering', 'Density-based clustering: DBSCAN', 49),
  ('dwm', 'Module IV · Clustering', 'Self-learning: Advanced clustering algorithms: BIRCH, CLIQUE', 50),
  ('dwm', 'Module V · Rule Mining', 'Market basket analysis', 51),
  ('dwm', 'Module V · Rule Mining', 'Frequent itemsets and association rules', 52),
  ('dwm', 'Module V · Rule Mining', 'Apriori algorithm', 53),
  ('dwm', 'Module V · Rule Mining', 'Improving the efficiency of Apriori', 54),
  ('dwm', 'Module V · Rule Mining', 'FP-Tree and FP-Growth algorithm', 55),
  ('dwm', 'Module V · Rule Mining', 'Introduction to mining multilevel association rules', 56),
  ('dwm', 'Module V · Rule Mining', 'Introduction to mining multidimensional association rules', 57),
  ('dwm', 'Module V · Rule Mining', 'Self-learning: Constraint-based mining', 58),
  ('dwm', 'Module VI · Types of Mining', 'Descriptive and predictive mining', 59),
  ('dwm', 'Module VI · Types of Mining', 'Web mining: web content, web structure, web usage', 60),
  ('dwm', 'Module VI · Types of Mining', 'Introduction to graph mining', 61),
  ('dwm', 'Module VI · Types of Mining', 'Introduction to text mining', 62),
  ('dwm', 'Module VI · Types of Mining', 'Introduction to social media mining', 63),
  ('dwm', 'Module VI · Types of Mining', 'Mining time series data', 64),
  ('dwm', 'Module VI · Types of Mining', 'Self-learning: PageRank; HITS algorithm', 65),
  ('se', 'Module I · Software Engineering & Process Models', 'Nature of software', 10),
  ('se', 'Module I · Software Engineering & Process Models', 'Software engineering', 11),
  ('se', 'Module I · Software Engineering & Process Models', 'Software process', 12),
  ('se', 'Module I · Software Engineering & Process Models', 'Capability Maturity Model (CMM)', 13),
  ('se', 'Module I · Software Engineering & Process Models', 'Prescriptive: Waterfall, Incremental', 14),
  ('se', 'Module I · Software Engineering & Process Models', 'Evolutionary: RAD, Spiral', 15),
  ('se', 'Module I · Software Engineering & Process Models', 'Agile: Extreme Programming (XP), Scrum, Kanban', 16),
  ('se', 'Module I · Software Engineering & Process Models', 'Introduction to AI/ML concepts in software engineering', 17),
  ('se', 'Module I · Software Engineering & Process Models', 'Advanced trends in software engineering', 18),
  ('se', 'Module I · Software Engineering & Process Models', 'Self-learning: Applications of the Agile approach (to-do list for small projects); Case studies on software process models', 19),
  ('se', 'Module II · Requirements Analysis & Modeling', 'Requirement engineering', 20),
  ('se', 'Module II · Requirements Analysis & Modeling', 'Requirement modeling', 21),
  ('se', 'Module II · Requirements Analysis & Modeling', 'Scenario-based model: use case and activity diagram', 22),
  ('se', 'Module II · Requirements Analysis & Modeling', 'Software Requirement Specification (SRS) document format (IEEE)', 23),
  ('se', 'Module II · Requirements Analysis & Modeling', 'Data flow diagram', 24),
  ('se', 'Module II · Requirements Analysis & Modeling', 'Self-learning: More examples on scenario-based models and SRS preparation', 25),
  ('se', 'Module III · Software Estimation Metrics', 'Software metrics', 26),
  ('se', 'Module III · Software Estimation Metrics', 'Software project estimation: LOC, FP, COCOMO', 27),
  ('se', 'Module III · Software Estimation Metrics', 'Project scheduling using Gantt and PERT charts', 28),
  ('se', 'Module III · Software Estimation Metrics', 'Self-learning: Project management case studies (e.g. disaster management)', 29),
  ('se', 'Module IV · Software Design', 'Design principles and concepts', 30),
  ('se', 'Module IV · Software Design', 'Effective modular design', 31),
  ('se', 'Module IV · Software Design', 'Cohesion and coupling', 32),
  ('se', 'Module IV · Software Design', 'Architectural design', 33),
  ('se', 'Module IV · Software Design', 'UML diagrams', 34),
  ('se', 'Module IV · Software Design', 'Self-learning: Case studies on UML diagrams for more real-time applications', 35),
  ('se', 'Module V · Software Testing', 'Unit testing', 36),
  ('se', 'Module V · Software Testing', 'Integration testing', 37),
  ('se', 'Module V · Software Testing', 'Validation testing', 38),
  ('se', 'Module V · Software Testing', 'System testing', 39),
  ('se', 'Module V · Software Testing', 'Testing techniques', 40),
  ('se', 'Module V · Software Testing', 'Basis path testing', 41),
  ('se', 'Module V · Software Testing', 'Control structure testing', 42),
  ('se', 'Module V · Software Testing', 'Graph-based testing', 43),
  ('se', 'Module V · Software Testing', 'Static testing', 44),
  ('se', 'Module V · Software Testing', 'Equivalence partitioning', 45),
  ('se', 'Module V · Software Testing', 'Boundary value analysis', 46),
  ('se', 'Module V · Software Testing', 'Self-learning: Preparing test cases for real-time applications using the V-model and use case diagrams', 47),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Risk analysis and management: mitigation, monitoring and management plan (RMMM)', 48),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Quality concepts and software quality assurance metrics', 49),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Formal technical reviews', 50),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Software reliability', 51),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Software Configuration Management (SCM)', 52),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Version control and change control', 53),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Types of software maintenance', 54),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Re-engineering', 55),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Reverse engineering', 56),
  ('se', 'Module VI · SCM, Quality & Maintenance', 'Self-learning: Software engineering with traditional vs AI/ML approaches', 57),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'LAN, MAN, WAN, wireless networks', 10),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'Network software and protocols', 11),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'Design issues for the network layers', 12),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'OSI reference model and TCP/IP model', 13),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'Network topologies', 14),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'Types of transmission medium', 15),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'Client-Server and Peer-to-Peer architectures', 16),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'Bridge, Switch, Router, Gateway, Access Point', 17),
  ('cn', 'Module I · Fundamentals of Computer Networks', 'Self-learning: Encodings; Frequency Hopping (FHSS) and Direct Sequence Spread Spectrum (DSSS)', 18),
  ('cn', 'Module II · Data Link Layer & MAC', 'Introduction and functions', 19),
  ('cn', 'Module II · Data Link Layer & MAC', 'Services to the network layer', 20),
  ('cn', 'Module II · Data Link Layer & MAC', 'Framing', 21),
  ('cn', 'Module II · Data Link Layer & MAC', 'Error detection and correction: parity bits, checksum, Hamming codes, CRC', 22),
  ('cn', 'Module II · Data Link Layer & MAC', 'Unrestricted simplex, Stop and Wait, Sliding Window protocols', 23),
  ('cn', 'Module II · Data Link Layer & MAC', 'PPP and HDLC', 24),
  ('cn', 'Module II · Data Link Layer & MAC', 'Pure and Slotted ALOHA', 25),
  ('cn', 'Module II · Data Link Layer & MAC', 'CSMA, CSMA/CD, CSMA/CA', 26),
  ('cn', 'Module II · Data Link Layer & MAC', 'IEEE 802.3 and IEEE 802.11', 27),
  ('cn', 'Module II · Data Link Layer & MAC', 'Self-learning: Demonstration of DLL protocols on a simulator', 28),
  ('cn', 'Module III · Network Layer & Routing', 'Introduction, network layer protocols, routing concepts', 29),
  ('cn', 'Module III · Network Layer & Routing', 'IPv4 and IPv6 addressing', 30),
  ('cn', 'Module III · Network Layer & Routing', 'Subnetting and supernetting', 31),
  ('cn', 'Module III · Network Layer & Routing', 'Static (non-adaptive) routing algorithms', 32),
  ('cn', 'Module III · Network Layer & Routing', 'Dynamic (adaptive) routing algorithms', 33),
  ('cn', 'Module III · Network Layer & Routing', 'Internet routing protocols', 34),
  ('cn', 'Module III · Network Layer & Routing', 'Congestion control and Quality of Service (QoS)', 35),
  ('cn', 'Module III · Network Layer & Routing', 'Self-learning: QoS mechanisms and parameters', 36),
  ('cn', 'Module IV · Transport Layer Protocols', 'Transport service primitives and Berkeley sockets', 37),
  ('cn', 'Module IV · Transport Layer Protocols', 'TCP: characteristics, header structure, connection management (handshake), timers', 38),
  ('cn', 'Module IV · Transport Layer Protocols', 'UDP: characteristics, header structure, applications', 39),
  ('cn', 'Module IV · Transport Layer Protocols', 'TCP flow control (sliding window)', 40),
  ('cn', 'Module IV · Transport Layer Protocols', 'TCP congestion control: slow start, AIMD', 41),
  ('cn', 'Module IV · Transport Layer Protocols', 'Congestion avoidance: DECbit, RED', 42),
  ('cn', 'Module IV · Transport Layer Protocols', 'SCTP and quality of service', 43),
  ('cn', 'Module IV · Transport Layer Protocols', 'Self-learning: Transport service primitives and sockets programming', 44),
  ('cn', 'Module V · Application Layer & Services', 'Application layer paradigms', 45),
  ('cn', 'Module V · Application Layer & Services', 'Client-Server paradigm and application programming interface', 46),
  ('cn', 'Module V · Application Layer & Services', 'World Wide Web and HTTP', 47),
  ('cn', 'Module V · Application Layer & Services', 'FTP', 48),
  ('cn', 'Module V · Application Layer & Services', 'TELNET', 49),
  ('cn', 'Module V · Application Layer & Services', 'Secure Shell (SSH)', 50),
  ('cn', 'Module V · Application Layer & Services', 'Domain Name System (DNS)', 51),
  ('cn', 'Module V · Application Layer & Services', 'Self-learning: SFTP and SCP; SMTP, POP3 and IMAP', 52),
  ('cn', 'Module VI · Emerging Tech & Security', 'Introduction, header and working', 53),
  ('cn', 'Module VI · Emerging Tech & Security', 'Advantages and disadvantages', 54),
  ('cn', 'Module VI · Emerging Tech & Security', '5G spectrum landscape and requirements', 55),
  ('cn', 'Module VI · Emerging Tech & Security', 'Spectrum access modes and sharing scenarios', 56),
  ('cn', 'Module VI · Emerging Tech & Security', '5G spectrum technologies', 57),
  ('cn', 'Module VI · Emerging Tech & Security', '5G architecture', 58),
  ('cn', 'Module VI · Emerging Tech & Security', 'Introduction and need to study cyber security', 59),
  ('cn', 'Module VI · Emerging Tech & Security', 'Cybercrime: definition and types', 60),
  ('cn', 'Module VI · Emerging Tech & Security', 'Self-learning: Cyber-attacks, vulnerabilities and precautions', 61);

insert into public.topics (subject_id, module, title, sort_order, is_builtin)
select subject_id, module, title, sort_order, true from _topic_seed
on conflict (subject_id, module, title) do update set
  sort_order = excluded.sort_order,
  is_builtin = true;

delete from public.topics t
where t.is_builtin
  and not exists (
    select 1 from _topic_seed s
    where s.subject_id = t.subject_id
      and s.module = t.module
      and s.title = t.title
  );

drop table _topic_seed;

-- Public document bucket for syllabus PDFs/images and PYQs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'exam-docs',
  'exam-docs',
  true,
  26214400,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update set
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read exam-docs" on storage.objects;
create policy "Public read exam-docs" on storage.objects
  for select to authenticated
  using (bucket_id = 'exam-docs');

drop policy if exists "Public read exam-docs anon" on storage.objects;
-- Anonymous listing is deliberately not allowed: files are fetched by their
-- public URL, and removing this policy also cleans it up from databases created
-- with an earlier version of this file.

drop policy if exists "Admins upload exam-docs" on storage.objects;
create policy "Admins upload exam-docs" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'exam-docs' and public.is_admin_aal2());

drop policy if exists "Admins update exam-docs" on storage.objects;
create policy "Admins update exam-docs" on storage.objects
  for update to authenticated
  using (bucket_id = 'exam-docs' and public.is_admin_aal2())
  with check (bucket_id = 'exam-docs' and public.is_admin_aal2());

drop policy if exists "Admins delete exam-docs" on storage.objects;
create policy "Admins delete exam-docs" on storage.objects
  for delete to authenticated
  using (bucket_id = 'exam-docs' and public.is_admin_aal2());

-- ---------------------------------------------------------------------------
-- Server-side validation.
--
-- The React forms already trim and slice every field, but client-side checks are
-- advisory only: anyone can call the REST API directly. These CHECK constraints
-- are the authoritative version of that validation and run inside Postgres for
-- every INSERT and UPDATE regardless of who is calling.
--
-- They are created NOT VALID so that pre-existing rows are never rejected by a
-- re-run of this file; new and updated rows are always enforced.
-- ---------------------------------------------------------------------------

do $$
begin
  alter table public.profiles drop constraint if exists profiles_display_name_len;
  alter table public.profiles add constraint profiles_display_name_len
    check (char_length(display_name) <= 30) not valid;

  alter table public.subjects drop constraint if exists subjects_name_len;
  alter table public.subjects add constraint subjects_name_len
    check (char_length(name) <= 80 and char_length(short_name) <= 40) not valid;

  alter table public.topics drop constraint if exists topics_title_len;
  alter table public.topics add constraint topics_title_len
    check (char_length(title) between 1 and 180) not valid;
  alter table public.topics drop constraint if exists topics_module_len;
  alter table public.topics add constraint topics_module_len
    check (char_length(module) between 1 and 60) not valid;

  alter table public.notes drop constraint if exists notes_body_len;
  alter table public.notes add constraint notes_body_len
    check (char_length(body) <= 50000) not valid;

  -- A board scene holds the artwork itself, photos included, so it gets a far
  -- larger ceiling than a text note. The JSON must also be an object, otherwise
  -- nothing downstream could ever restore it.
  alter table public.boards drop constraint if exists boards_scene_shape;
  alter table public.boards add constraint boards_scene_shape
    check (jsonb_typeof(scene) = 'object' and length(scene::text) <= 16777216) not valid;

  alter table public.board_shares drop constraint if exists board_shares_token_shape;
  alter table public.board_shares add constraint board_shares_token_shape
    check (token ~ '^[0-9a-f]{32}$') not valid;

  alter table public.exam_dates drop constraint if exists exam_dates_range;
  alter table public.exam_dates add constraint exam_dates_range
    check (exam_date between date '2000-01-01' and date '2100-12-31') not valid;

  alter table public.documents drop constraint if exists documents_title_len;
  alter table public.documents add constraint documents_title_len
    check (char_length(title) between 1 and 140) not valid;
  alter table public.documents drop constraint if exists documents_meta_len;
  alter table public.documents add constraint documents_meta_len
    check (char_length(meta) <= 180) not valid;
  alter table public.documents drop constraint if exists documents_url_shape;
  alter table public.documents add constraint documents_url_shape
    check (char_length(url) <= 2048 and url ~ '^https?://[^[:space:]]+$') not valid;

  alter table public.flashcards drop constraint if exists flashcards_question_len;
  alter table public.flashcards add constraint flashcards_question_len
    check (char_length(question) between 1 and 220) not valid;
  alter table public.flashcards drop constraint if exists flashcards_answer_len;
  alter table public.flashcards add constraint flashcards_answer_len
    check (char_length(answer) between 1 and 360) not valid;
  alter table public.flashcards drop constraint if exists flashcards_module_len;
  alter table public.flashcards add constraint flashcards_module_len
    check (char_length(module) <= 60) not valid;
end $$;

-- ---------------------------------------------------------------------------
-- Self-check: fail the migration loudly if any table lost row-level security.
-- ---------------------------------------------------------------------------
do $$
declare
  missing text[] := array[]::text[];
  table_name text;
begin
  for table_name in
    select name from (values
      ('profiles'), ('subjects'), ('topics'), ('user_progress'),
      ('exam_dates'), ('notes'), ('boards'), ('board_shares'),
      ('documents'), ('flashcards')
    ) as app_tables(name)
  loop
    if not exists (
      select 1
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = table_name
        and c.relkind = 'r'
        and c.relrowsecurity
    ) then
      missing := missing || table_name;
    end if;
  end loop;

  if array_length(missing, 1) > 0 then
    raise exception 'Row level security is not enabled on: %', array_to_string(missing, ', ');
  end if;
end $$;
