-- ============================================================================
-- Etapa -1 / Migration 1: schema inicial (profiles, campaigns, sessions,
-- session_members)
--
-- Design notes (system-agnostic, per AGENTS.md):
--   * `system_key` is an opaque string slug (e.g. "dnd"). No RPG-system
--     specifics live in this schema; new systems only add new values.
--   * This migration intentionally covers ONLY the multiplayer skeleton.
--     Characters, session currents, events and roll history land in the
--     P0 Etapa 1 migration (characters + character_session_state +
--     game_events + roll_log). `session_members.character_id` will be
--     added then, with its FK, when `characters` exists.
--   * No `auth.users` trigger here: the app creates the `profiles` row
--     on first sign-in (client-side upsert). This avoids SECURITY DEFINER
--     triggers, which would bypass RLS by design.
--   * Soft delete via `deleted_at` on campaigns/sessions. No hard DELETE
--     grants are issued in the RLS migration for these tables.
-- ============================================================================

-- Keeps `updated_at` fresh on every UPDATE. SECURITY INVOKER (default):
-- it only touches the NEW row, so it never needs elevated privileges.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles: one row per authenticated user. No email here on purpose
-- (auth.users owns it); display data only, readable as a directory.
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.profiles is
  'Directory of signed-in users (display data only). Created client-side on first sign-in.';

-- ---------------------------------------------------------------------------
-- campaigns: a persistent table/world. `owner_id` is the GM/creator.
-- ---------------------------------------------------------------------------
create table public.campaigns (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  system_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint campaigns_name_not_blank check (char_length(trim(name)) > 0),
  constraint campaigns_system_key_not_blank check (char_length(trim(system_key)) > 0)
);

comment on table public.campaigns is
  'Persistent table/world owned by one user (the GM). System-agnostic: system_key only names the content set.';

create index campaigns_owner_idx on public.campaigns (owner_id);

-- ---------------------------------------------------------------------------
-- sessions: one play session instance inside a campaign.
-- ---------------------------------------------------------------------------
create table public.sessions (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  name        text not null,
  status      text not null default 'scheduled',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  constraint sessions_name_not_blank check (char_length(trim(name)) > 0),
  constraint sessions_status_valid
    check (status in ('scheduled', 'active', 'completed', 'cancelled'))
);

comment on table public.sessions is
  'One play-session instance inside a campaign. P0 runs a single default solo session per campaign.';

create index sessions_campaign_idx on public.sessions (campaign_id);

-- ---------------------------------------------------------------------------
-- session_members: who plays in a session, with a role.
-- Role is generic on purpose: gm / player / observer (no RPG rules here).
-- ---------------------------------------------------------------------------
create table public.session_members (
  id         uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint session_members_role_valid check (role in ('gm', 'player', 'observer')),
  constraint session_members_one_row_per_user unique (session_id, user_id)
);

comment on table public.session_members is
  'Membership of a user in a session. character_id is added in the P0 Etapa 1 migration, once characters exist.';

create index session_members_session_idx on public.session_members (session_id);
create index session_members_user_idx on public.session_members (user_id);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger campaigns_set_updated_at
  before update on public.campaigns
  for each row execute function public.set_updated_at();

create trigger sessions_set_updated_at
  before update on public.sessions
  for each row execute function public.set_updated_at();

create trigger session_members_set_updated_at
  before update on public.session_members
  for each row execute function public.set_updated_at();
