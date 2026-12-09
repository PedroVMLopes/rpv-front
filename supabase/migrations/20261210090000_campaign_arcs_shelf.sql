-- ============================================================================
-- F2: Library defs (encounter/arc), campaign shelf, session plan queue, run log,
-- and optional bridge columns on play_encounters.
--
-- Prep (shelf + plan) is guide-visible only (D4). Run log is readable by all
-- campaign members. Community publish UI is out of scope; visibility/origin
-- columns are reserved.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.content_kind_valid(p_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_kind in ('combat', 'social', 'exploration', 'other');
$$;

create or replace function public.content_visibility_valid(p_visibility text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_visibility in ('private', 'unlisted', 'published');
$$;

create or replace function public.content_origin_valid(p_origin text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_origin in ('user', 'official');
$$;

revoke all on function public.content_kind_valid(text) from public, anon, authenticated;
revoke all on function public.content_visibility_valid(text) from public, anon, authenticated;
revoke all on function public.content_origin_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Library: encounter_defs / arc_defs / arc_def_members
-- ---------------------------------------------------------------------------
create table public.encounter_defs (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  name         text not null,
  kind         text not null,
  summary      text,
  system_key   text not null,
  payload      jsonb not null default '{}'::jsonb,
  visibility   text not null default 'private',
  origin       text not null default 'user',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  constraint encounter_defs_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint encounter_defs_kind_valid
    check (public.content_kind_valid(kind)),
  constraint encounter_defs_system_not_blank
    check (char_length(btrim(system_key)) > 0 and char_length(system_key) <= 64),
  constraint encounter_defs_visibility_valid
    check (public.content_visibility_valid(visibility)),
  constraint encounter_defs_origin_valid
    check (public.content_origin_valid(origin)),
  constraint encounter_defs_payload_object
    check (jsonb_typeof(payload) = 'object')
);

comment on table public.encounter_defs is
  'Library encounter definitions. Private by default; visibility/origin reserved for community.';

create index encounter_defs_owner_idx
  on public.encounter_defs (owner_id)
  where deleted_at is null;

create trigger encounter_defs_set_updated_at
  before update on public.encounter_defs
  for each row execute function public.set_updated_at();

create table public.arc_defs (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  name         text not null,
  summary      text,
  system_key   text not null,
  payload      jsonb not null default '{}'::jsonb,
  visibility   text not null default 'private',
  origin       text not null default 'user',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  constraint arc_defs_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint arc_defs_system_not_blank
    check (char_length(btrim(system_key)) > 0 and char_length(system_key) <= 64),
  constraint arc_defs_visibility_valid
    check (public.content_visibility_valid(visibility)),
  constraint arc_defs_origin_valid
    check (public.content_origin_valid(origin)),
  constraint arc_defs_payload_object
    check (jsonb_typeof(payload) = 'object')
);

comment on table public.arc_defs is
  'Library arc definitions (ordered groups of encounter_defs).';

create index arc_defs_owner_idx
  on public.arc_defs (owner_id)
  where deleted_at is null;

create trigger arc_defs_set_updated_at
  before update on public.arc_defs
  for each row execute function public.set_updated_at();

create table public.arc_def_members (
  arc_def_id       uuid not null references public.arc_defs (id) on delete cascade,
  encounter_def_id uuid not null references public.encounter_defs (id) on delete restrict,
  position         integer not null,
  primary key (arc_def_id, encounter_def_id),
  constraint arc_def_members_position_valid check (position >= 0)
);

comment on table public.arc_def_members is
  'Ordered encounter_def membership inside an arc_def. Same encounter_def may appear in many arcs.';

create unique index arc_def_members_position_idx
  on public.arc_def_members (arc_def_id, position);

create index arc_def_members_encounter_idx
  on public.arc_def_members (encounter_def_id);

alter table public.encounter_defs enable row level security;
alter table public.arc_defs enable row level security;
alter table public.arc_def_members enable row level security;

revoke all on table public.encounter_defs from anon, authenticated;
revoke all on table public.arc_defs from anon, authenticated;
revoke all on table public.arc_def_members from anon, authenticated;

grant select on table public.encounter_defs to authenticated;
grant select on table public.arc_defs to authenticated;
grant select on table public.arc_def_members to authenticated;

-- Owner reads own defs (published community browse is future).
create policy "encounter_defs_select_owner"
  on public.encounter_defs for select
  to authenticated
  using (owner_id = (select auth.uid()) and deleted_at is null);

create policy "arc_defs_select_owner"
  on public.arc_defs for select
  to authenticated
  using (owner_id = (select auth.uid()) and deleted_at is null);

create policy "arc_def_members_select_owner"
  on public.arc_def_members for select
  to authenticated
  using (
    exists (
      select 1 from public.arc_defs a
       where a.id = arc_def_id
         and a.owner_id = (select auth.uid())
         and a.deleted_at is null
    )
  );

-- ---------------------------------------------------------------------------
-- Campaign shelf
-- ---------------------------------------------------------------------------
create table public.campaign_encounters (
  id                      uuid primary key default gen_random_uuid(),
  campaign_id             uuid not null references public.campaigns (id) on delete cascade,
  source_encounter_def_id uuid references public.encounter_defs (id) on delete set null,
  name                    text not null,
  kind                    text not null,
  summary                 text,
  system_key              text not null,
  payload                 jsonb not null default '{}'::jsonb,
  created_by              uuid not null references public.profiles (id) on delete cascade,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  deleted_at              timestamptz,
  constraint campaign_encounters_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint campaign_encounters_kind_valid
    check (public.content_kind_valid(kind)),
  constraint campaign_encounters_system_not_blank
    check (char_length(btrim(system_key)) > 0 and char_length(system_key) <= 64),
  constraint campaign_encounters_payload_object
    check (jsonb_typeof(payload) = 'object')
);

comment on table public.campaign_encounters is
  'Campaign shelf encounter (editable fork). Shared across arcs by default; fork to detach.';

create index campaign_encounters_campaign_idx
  on public.campaign_encounters (campaign_id)
  where deleted_at is null;

create trigger campaign_encounters_set_updated_at
  before update on public.campaign_encounters
  for each row execute function public.set_updated_at();

create table public.campaign_arcs (
  id                uuid primary key default gen_random_uuid(),
  campaign_id       uuid not null references public.campaigns (id) on delete cascade,
  source_arc_def_id uuid references public.arc_defs (id) on delete set null,
  name              text not null,
  summary           text,
  system_key        text not null,
  payload           jsonb not null default '{}'::jsonb,
  created_by        uuid not null references public.profiles (id) on delete cascade,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  constraint campaign_arcs_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint campaign_arcs_system_not_blank
    check (char_length(btrim(system_key)) > 0 and char_length(system_key) <= 64),
  constraint campaign_arcs_payload_object
    check (jsonb_typeof(payload) = 'object')
);

comment on table public.campaign_arcs is
  'Campaign shelf arc. Progress lives on campaign_arc_members (manual).';

create index campaign_arcs_campaign_idx
  on public.campaign_arcs (campaign_id)
  where deleted_at is null;

create trigger campaign_arcs_set_updated_at
  before update on public.campaign_arcs
  for each row execute function public.set_updated_at();

create table public.campaign_arc_members (
  campaign_arc_id       uuid not null references public.campaign_arcs (id) on delete cascade,
  campaign_encounter_id uuid not null references public.campaign_encounters (id) on delete restrict,
  position              integer not null,
  progress              text not null default 'pending',
  primary key (campaign_arc_id, campaign_encounter_id),
  constraint campaign_arc_members_position_valid check (position >= 0),
  constraint campaign_arc_members_progress_valid
    check (progress in ('pending', 'done'))
);

comment on table public.campaign_arc_members is
  'Ordered shelf membership + manual progress. One campaign_encounter may sit in many arcs.';

create unique index campaign_arc_members_position_idx
  on public.campaign_arc_members (campaign_arc_id, position);

create index campaign_arc_members_encounter_idx
  on public.campaign_arc_members (campaign_encounter_id);

alter table public.campaign_encounters enable row level security;
alter table public.campaign_arcs enable row level security;
alter table public.campaign_arc_members enable row level security;

revoke all on table public.campaign_encounters from anon, authenticated;
revoke all on table public.campaign_arcs from anon, authenticated;
revoke all on table public.campaign_arc_members from anon, authenticated;

grant select on table public.campaign_encounters to authenticated;
grant select on table public.campaign_arcs to authenticated;
grant select on table public.campaign_arc_members to authenticated;

-- D4: prep secret — owner or guide only.
create policy "campaign_encounters_select_guide"
  on public.campaign_encounters for select
  to authenticated
  using (public.is_campaign_gm(campaign_id) and deleted_at is null);

create policy "campaign_arcs_select_guide"
  on public.campaign_arcs for select
  to authenticated
  using (public.is_campaign_gm(campaign_id) and deleted_at is null);

create policy "campaign_arc_members_select_guide"
  on public.campaign_arc_members for select
  to authenticated
  using (
    exists (
      select 1 from public.campaign_arcs a
       where a.id = campaign_arc_id
         and public.is_campaign_gm(a.campaign_id)
         and a.deleted_at is null
    )
  );

-- ---------------------------------------------------------------------------
-- Session plan + run log
-- ---------------------------------------------------------------------------
create table public.play_session_plan_items (
  id                    uuid primary key default gen_random_uuid(),
  play_session_id       uuid not null references public.play_sessions (id) on delete cascade,
  campaign_id           uuid not null references public.campaigns (id) on delete cascade,
  campaign_encounter_id uuid not null references public.campaign_encounters (id) on delete cascade,
  campaign_arc_id       uuid references public.campaign_arcs (id) on delete set null,
  position              integer not null,
  created_at            timestamptz not null default now(),
  constraint play_session_plan_items_position_valid check (position >= 0)
);

comment on table public.play_session_plan_items is
  'Light ordered agenda for one open sitting. Guide-visible only.';

create unique index play_session_plan_items_position_idx
  on public.play_session_plan_items (play_session_id, position);

create index play_session_plan_items_session_idx
  on public.play_session_plan_items (play_session_id);

create table public.play_session_run_log (
  id                    uuid primary key default gen_random_uuid(),
  play_session_id       uuid not null references public.play_sessions (id) on delete cascade,
  campaign_id           uuid not null references public.campaigns (id) on delete cascade,
  play_encounter_id     uuid references public.play_encounters (id) on delete set null,
  campaign_encounter_id uuid references public.campaign_encounters (id) on delete set null,
  campaign_arc_id       uuid references public.campaign_arcs (id) on delete set null,
  name                  text not null,
  kind                  text not null,
  logged_by             uuid not null references public.profiles (id) on delete cascade,
  logged_at             timestamptz not null default now(),
  constraint play_session_run_log_name_not_blank
    check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  constraint play_session_run_log_kind_valid
    check (public.content_kind_valid(kind))
);

comment on table public.play_session_run_log is
  'What was played in a sitting. Visible to all campaign members (D4).';

create index play_session_run_log_session_idx
  on public.play_session_run_log (play_session_id, logged_at);

alter table public.play_session_plan_items enable row level security;
alter table public.play_session_run_log enable row level security;

revoke all on table public.play_session_plan_items from anon, authenticated;
revoke all on table public.play_session_run_log from anon, authenticated;

grant select on table public.play_session_plan_items to authenticated;
grant select on table public.play_session_run_log to authenticated;

create policy "play_session_plan_items_select_guide"
  on public.play_session_plan_items for select
  to authenticated
  using (public.is_campaign_gm(campaign_id));

create policy "play_session_run_log_select_member"
  on public.play_session_run_log for select
  to authenticated
  using (
    public.is_campaign_owner(campaign_id)
    or public.is_campaign_member(campaign_id)
  );

-- ---------------------------------------------------------------------------
-- Bridge on live play_encounters
-- ---------------------------------------------------------------------------
alter table public.play_encounters
  add column if not exists campaign_encounter_id uuid
    references public.campaign_encounters (id) on delete set null,
  add column if not exists campaign_arc_id uuid
    references public.campaign_arcs (id) on delete set null;

create index if not exists play_encounters_campaign_encounter_idx
  on public.play_encounters (campaign_encounter_id)
  where campaign_encounter_id is not null;

create index if not exists play_encounters_campaign_arc_idx
  on public.play_encounters (campaign_arc_id)
  where campaign_arc_id is not null;

-- ---------------------------------------------------------------------------
-- RPCs — library
-- ---------------------------------------------------------------------------
create or replace function public.create_encounter_def(
  p_name text,
  p_kind text,
  p_system_key text,
  p_summary text default null,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_system text := btrim(coalesce(p_system_key, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_id uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if not public.content_kind_valid(v_kind) then
    raise exception 'invalid input: encounter kind' using errcode = '22023';
  end if;
  if v_system = '' or char_length(v_system) > 64 then
    raise exception 'invalid input: system key is required' using errcode = '22023';
  end if;
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'invalid input: payload must be an object' using errcode = '22023';
  end if;

  insert into public.encounter_defs (
    owner_id, name, kind, summary, system_key, payload
  )
  values (v_user, v_name, v_kind, v_summary, v_system, v_payload)
  returning id into v_id;

  return jsonb_build_object(
    'encounter_def_id', v_id,
    'name', v_name,
    'kind', v_kind,
    'system_key', v_system,
    'visibility', 'private',
    'origin', 'user'
  );
end;
$$;

comment on function public.create_encounter_def(text, text, text, text, jsonb) is
  'Authenticated user creates a private encounter_def in their library.';

revoke all on function public.create_encounter_def(text, text, text, text, jsonb)
  from public, anon;
grant execute on function public.create_encounter_def(text, text, text, text, jsonb)
  to authenticated;

create or replace function public.create_arc_def(
  p_name text,
  p_system_key text,
  p_summary text default null,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_system text := btrim(coalesce(p_system_key, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_id uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if v_system = '' or char_length(v_system) > 64 then
    raise exception 'invalid input: system key is required' using errcode = '22023';
  end if;
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'invalid input: payload must be an object' using errcode = '22023';
  end if;

  insert into public.arc_defs (owner_id, name, summary, system_key, payload)
  values (v_user, v_name, v_summary, v_system, v_payload)
  returning id into v_id;

  return jsonb_build_object(
    'arc_def_id', v_id,
    'name', v_name,
    'system_key', v_system,
    'visibility', 'private',
    'origin', 'user'
  );
end;
$$;

comment on function public.create_arc_def(text, text, text, jsonb) is
  'Authenticated user creates a private arc_def in their library.';

revoke all on function public.create_arc_def(text, text, text, jsonb)
  from public, anon;
grant execute on function public.create_arc_def(text, text, text, jsonb)
  to authenticated;

create or replace function public.set_arc_def_members(
  p_arc_def_id uuid,
  p_encounter_def_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_arc public.arc_defs%rowtype;
  v_ids uuid[] := coalesce(p_encounter_def_ids, array[]::uuid[]);
  v_id uuid;
  v_pos integer := 0;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_arc_def_id is null then
    raise exception 'invalid input: arc def id is required' using errcode = '22023';
  end if;

  select * into v_arc from public.arc_defs where id = p_arc_def_id;
  if not found or v_arc.deleted_at is not null then
    raise exception 'arc def not found' using errcode = 'P0002';
  end if;
  if v_arc.owner_id <> v_user then
    raise exception 'only the owner may edit this arc' using errcode = '42501';
  end if;

  foreach v_id in array v_ids
  loop
    if not exists (
      select 1 from public.encounter_defs e
       where e.id = v_id
         and e.owner_id = v_user
         and e.deleted_at is null
    ) then
      raise exception 'encounter def not found' using errcode = 'P0002';
    end if;
  end loop;

  delete from public.arc_def_members where arc_def_id = v_arc.id;

  foreach v_id in array v_ids
  loop
    insert into public.arc_def_members (arc_def_id, encounter_def_id, position)
    values (v_arc.id, v_id, v_pos);
    v_pos := v_pos + 1;
  end loop;

  return jsonb_build_object(
    'arc_def_id', v_arc.id,
    'member_count', coalesce(array_length(v_ids, 1), 0)
  );
end;
$$;

comment on function public.set_arc_def_members(uuid, uuid[]) is
  'Replace ordered encounter_def membership of an owned arc_def.';

revoke all on function public.set_arc_def_members(uuid, uuid[]) from public, anon;
grant execute on function public.set_arc_def_members(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- RPCs — campaign shelf
-- ---------------------------------------------------------------------------
create or replace function public.create_campaign_encounter(
  p_campaign_id uuid,
  p_name text,
  p_kind text,
  p_system_key text,
  p_summary text default null,
  p_payload jsonb default '{}'::jsonb,
  p_source_encounter_def_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_system text := btrim(coalesce(p_system_key, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_id uuid;
begin
  v_campaign := public.play_require_guide(p_campaign_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if not public.content_kind_valid(v_kind) then
    raise exception 'invalid input: encounter kind' using errcode = '22023';
  end if;
  if v_system = '' or char_length(v_system) > 64 then
    raise exception 'invalid input: system key is required' using errcode = '22023';
  end if;
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'invalid input: payload must be an object' using errcode = '22023';
  end if;

  if p_source_encounter_def_id is not null then
    if not exists (
      select 1 from public.encounter_defs e
       where e.id = p_source_encounter_def_id
         and e.deleted_at is null
         and e.owner_id = v_user
    ) then
      raise exception 'encounter def not found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.campaign_encounters (
    campaign_id, source_encounter_def_id, name, kind, summary, system_key, payload, created_by
  )
  values (
    v_campaign.id, p_source_encounter_def_id, v_name, v_kind, v_summary, v_system, v_payload, v_user
  )
  returning id into v_id;

  return jsonb_build_object(
    'campaign_encounter_id', v_id,
    'campaign_id', v_campaign.id,
    'name', v_name,
    'kind', v_kind
  );
end;
$$;

comment on function public.create_campaign_encounter(uuid, text, text, text, text, jsonb, uuid) is
  'Guide adds an encounter to the campaign shelf (optional fork provenance from a owned def).';

revoke all on function public.create_campaign_encounter(uuid, text, text, text, text, jsonb, uuid)
  from public, anon;
grant execute on function public.create_campaign_encounter(uuid, text, text, text, text, jsonb, uuid)
  to authenticated;

create or replace function public.create_campaign_arc(
  p_campaign_id uuid,
  p_name text,
  p_system_key text,
  p_summary text default null,
  p_payload jsonb default '{}'::jsonb,
  p_source_arc_def_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_system text := btrim(coalesce(p_system_key, ''));
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_id uuid;
begin
  v_campaign := public.play_require_guide(p_campaign_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if v_system = '' or char_length(v_system) > 64 then
    raise exception 'invalid input: system key is required' using errcode = '22023';
  end if;
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'invalid input: payload must be an object' using errcode = '22023';
  end if;

  if p_source_arc_def_id is not null then
    if not exists (
      select 1 from public.arc_defs a
       where a.id = p_source_arc_def_id
         and a.deleted_at is null
         and a.owner_id = v_user
    ) then
      raise exception 'arc def not found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.campaign_arcs (
    campaign_id, source_arc_def_id, name, summary, system_key, payload, created_by
  )
  values (
    v_campaign.id, p_source_arc_def_id, v_name, v_summary, v_system, v_payload, v_user
  )
  returning id into v_id;

  return jsonb_build_object(
    'campaign_arc_id', v_id,
    'campaign_id', v_campaign.id,
    'name', v_name
  );
end;
$$;

comment on function public.create_campaign_arc(uuid, text, text, text, jsonb, uuid) is
  'Guide adds an arc to the campaign shelf.';

revoke all on function public.create_campaign_arc(uuid, text, text, text, jsonb, uuid)
  from public, anon;
grant execute on function public.create_campaign_arc(uuid, text, text, text, jsonb, uuid)
  to authenticated;

create or replace function public.set_campaign_arc_members(
  p_campaign_arc_id uuid,
  p_campaign_encounter_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_arc public.campaign_arcs%rowtype;
  v_ids uuid[] := coalesce(p_campaign_encounter_ids, array[]::uuid[]);
  v_id uuid;
  v_pos integer := 0;
  v_progress_map jsonb;
begin
  if p_campaign_arc_id is null then
    raise exception 'invalid input: campaign arc id is required' using errcode = '22023';
  end if;

  select * into v_arc from public.campaign_arcs where id = p_campaign_arc_id;
  if not found or v_arc.deleted_at is not null then
    raise exception 'campaign arc not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_arc.campaign_id);

  foreach v_id in array v_ids
  loop
    if not exists (
      select 1 from public.campaign_encounters e
       where e.id = v_id
         and e.campaign_id = v_arc.campaign_id
         and e.deleted_at is null
    ) then
      raise exception 'campaign encounter not found' using errcode = 'P0002';
    end if;
  end loop;

  v_progress_map := coalesce(
    (
      select jsonb_object_agg(campaign_encounter_id::text, to_jsonb(progress))
        from public.campaign_arc_members
       where campaign_arc_id = v_arc.id
    ),
    '{}'::jsonb
  );

  delete from public.campaign_arc_members where campaign_arc_id = v_arc.id;

  foreach v_id in array v_ids
  loop
    insert into public.campaign_arc_members (
      campaign_arc_id, campaign_encounter_id, position, progress
    )
    values (
      v_arc.id,
      v_id,
      v_pos,
      coalesce(v_progress_map ->> v_id::text, 'pending')
    );
    v_pos := v_pos + 1;
  end loop;

  return jsonb_build_object(
    'campaign_arc_id', v_arc.id,
    'member_count', coalesce(array_length(v_ids, 1), 0)
  );
end;
$$;

comment on function public.set_campaign_arc_members(uuid, uuid[]) is
  'Replace ordered shelf membership of a campaign arc; keeps progress for retained encounters.';

revoke all on function public.set_campaign_arc_members(uuid, uuid[]) from public, anon;
grant execute on function public.set_campaign_arc_members(uuid, uuid[]) to authenticated;

create or replace function public.mark_campaign_arc_member_progress(
  p_campaign_arc_id uuid,
  p_campaign_encounter_id uuid,
  p_progress text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_arc public.campaign_arcs%rowtype;
  v_progress text := btrim(coalesce(p_progress, ''));
begin
  if p_campaign_arc_id is null or p_campaign_encounter_id is null then
    raise exception 'invalid input: arc and encounter ids are required' using errcode = '22023';
  end if;
  if v_progress not in ('pending', 'done') then
    raise exception 'invalid input: progress' using errcode = '22023';
  end if;

  select * into v_arc from public.campaign_arcs where id = p_campaign_arc_id;
  if not found or v_arc.deleted_at is not null then
    raise exception 'campaign arc not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_arc.campaign_id);

  update public.campaign_arc_members
     set progress = v_progress
   where campaign_arc_id = v_arc.id
     and campaign_encounter_id = p_campaign_encounter_id;

  if not found then
    raise exception 'campaign arc member not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'campaign_arc_id', v_arc.id,
    'campaign_encounter_id', p_campaign_encounter_id,
    'progress', v_progress
  );
end;
$$;

comment on function public.mark_campaign_arc_member_progress(uuid, uuid, text) is
  'Guide manually marks arc member progress (pending|done).';

revoke all on function public.mark_campaign_arc_member_progress(uuid, uuid, text)
  from public, anon;
grant execute on function public.mark_campaign_arc_member_progress(uuid, uuid, text)
  to authenticated;

create or replace function public.fork_campaign_encounter(
  p_campaign_encounter_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src public.campaign_encounters%rowtype;
  v_user uuid := (select auth.uid());
  v_id uuid;
begin
  if p_campaign_encounter_id is null then
    raise exception 'invalid input: campaign encounter id is required' using errcode = '22023';
  end if;

  select * into v_src
    from public.campaign_encounters
   where id = p_campaign_encounter_id;

  if not found or v_src.deleted_at is not null then
    raise exception 'campaign encounter not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_src.campaign_id);

  insert into public.campaign_encounters (
    campaign_id, source_encounter_def_id, name, kind, summary, system_key, payload, created_by
  )
  values (
    v_src.campaign_id,
    v_src.source_encounter_def_id,
    v_src.name,
    v_src.kind,
    v_src.summary,
    v_src.system_key,
    v_src.payload,
    v_user
  )
  returning id into v_id;

  return jsonb_build_object(
    'campaign_encounter_id', v_id,
    'forked_from', v_src.id,
    'campaign_id', v_src.campaign_id
  );
end;
$$;

comment on function public.fork_campaign_encounter(uuid) is
  'Guide copies a shelf encounter (desanexar). Does not rewrite arc memberships.';

revoke all on function public.fork_campaign_encounter(uuid) from public, anon;
grant execute on function public.fork_campaign_encounter(uuid) to authenticated;

create or replace function public.fork_encounter_def_to_campaign(
  p_campaign_id uuid,
  p_encounter_def_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_def public.encounter_defs%rowtype;
begin
  perform public.play_require_guide(p_campaign_id);

  select * into v_def from public.encounter_defs where id = p_encounter_def_id;
  if not found or v_def.deleted_at is not null or v_def.owner_id <> v_user then
    raise exception 'encounter def not found' using errcode = 'P0002';
  end if;

  return public.create_campaign_encounter(
    p_campaign_id,
    v_def.name,
    v_def.kind,
    v_def.system_key,
    v_def.summary,
    v_def.payload,
    v_def.id
  );
end;
$$;

comment on function public.fork_encounter_def_to_campaign(uuid, uuid) is
  'Guide forks an owned encounter_def onto the campaign shelf.';

revoke all on function public.fork_encounter_def_to_campaign(uuid, uuid)
  from public, anon;
grant execute on function public.fork_encounter_def_to_campaign(uuid, uuid)
  to authenticated;

create or replace function public.fork_arc_def_to_campaign(
  p_campaign_id uuid,
  p_arc_def_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_def public.arc_defs%rowtype;
  v_arc jsonb;
  v_arc_id uuid;
  v_member record;
  v_enc jsonb;
  v_enc_ids uuid[] := array[]::uuid[];
  v_enc_id uuid;
begin
  perform public.play_require_guide(p_campaign_id);

  select * into v_def from public.arc_defs where id = p_arc_def_id;
  if not found or v_def.deleted_at is not null or v_def.owner_id <> v_user then
    raise exception 'arc def not found' using errcode = 'P0002';
  end if;

  v_arc := public.create_campaign_arc(
    p_campaign_id,
    v_def.name,
    v_def.system_key,
    v_def.summary,
    v_def.payload,
    v_def.id
  );
  v_arc_id := (v_arc ->> 'campaign_arc_id')::uuid;

  for v_member in
    select m.encounter_def_id, m.position
      from public.arc_def_members m
     where m.arc_def_id = v_def.id
     order by m.position
  loop
    v_enc := public.fork_encounter_def_to_campaign(
      p_campaign_id,
      v_member.encounter_def_id
    );
    v_enc_id := (v_enc ->> 'campaign_encounter_id')::uuid;
    v_enc_ids := array_append(v_enc_ids, v_enc_id);
  end loop;

  perform public.set_campaign_arc_members(v_arc_id, v_enc_ids);

  return jsonb_build_object(
    'campaign_arc_id', v_arc_id,
    'campaign_id', p_campaign_id,
    'member_count', coalesce(array_length(v_enc_ids, 1), 0)
  );
end;
$$;

comment on function public.fork_arc_def_to_campaign(uuid, uuid) is
  'Guide forks an owned arc_def and its encounter_defs onto the campaign shelf.';

revoke all on function public.fork_arc_def_to_campaign(uuid, uuid) from public, anon;
grant execute on function public.fork_arc_def_to_campaign(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPCs — session plan + run log
-- ---------------------------------------------------------------------------
create or replace function public.set_play_session_plan(
  p_play_session_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.play_sessions%rowtype;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_elem jsonb;
  v_pos integer := 0;
  v_enc uuid;
  v_arc uuid;
begin
  if p_play_session_id is null then
    raise exception 'invalid input: play session id is required' using errcode = '22023';
  end if;

  select * into v_session
    from public.play_sessions
   where id = p_play_session_id
   for update;

  if not found then
    raise exception 'play session not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_session.campaign_id);

  if v_session.status <> 'open' then
    raise exception 'play session is not open' using errcode = '22023';
  end if;
  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'invalid input: items must be an array' using errcode = '22023';
  end if;

  delete from public.play_session_plan_items
   where play_session_id = v_session.id;

  for v_elem in select * from jsonb_array_elements(v_items)
  loop
    v_enc := nullif(v_elem ->> 'campaign_encounter_id', '')::uuid;
    v_arc := nullif(v_elem ->> 'campaign_arc_id', '')::uuid;
    if v_enc is null then
      raise exception 'invalid input: campaign_encounter_id is required' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.campaign_encounters e
       where e.id = v_enc
         and e.campaign_id = v_session.campaign_id
         and e.deleted_at is null
    ) then
      raise exception 'campaign encounter not found' using errcode = 'P0002';
    end if;
    if v_arc is not null and not exists (
      select 1 from public.campaign_arcs a
       where a.id = v_arc
         and a.campaign_id = v_session.campaign_id
         and a.deleted_at is null
    ) then
      raise exception 'campaign arc not found' using errcode = 'P0002';
    end if;

    insert into public.play_session_plan_items (
      play_session_id, campaign_id, campaign_encounter_id, campaign_arc_id, position
    )
    values (v_session.id, v_session.campaign_id, v_enc, v_arc, v_pos);
    v_pos := v_pos + 1;
  end loop;

  return jsonb_build_object(
    'play_session_id', v_session.id,
    'item_count', v_pos
  );
end;
$$;

comment on function public.set_play_session_plan(uuid, jsonb) is
  'Guide replaces the light agenda for an open sitting. Items: [{campaign_encounter_id, campaign_arc_id?}].';

revoke all on function public.set_play_session_plan(uuid, jsonb) from public, anon;
grant execute on function public.set_play_session_plan(uuid, jsonb) to authenticated;

create or replace function public.append_play_session_run_log(
  p_play_session_id uuid,
  p_name text,
  p_kind text,
  p_play_encounter_id uuid default null,
  p_campaign_encounter_id uuid default null,
  p_campaign_arc_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.play_sessions%rowtype;
  v_user uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_id uuid;
begin
  if p_play_session_id is null then
    raise exception 'invalid input: play session id is required' using errcode = '22023';
  end if;

  select * into v_session from public.play_sessions where id = p_play_session_id;
  if not found then
    raise exception 'play session not found' using errcode = 'P0002';
  end if;

  perform public.play_require_guide(v_session.campaign_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if not public.content_kind_valid(v_kind) then
    raise exception 'invalid input: encounter kind' using errcode = '22023';
  end if;

  insert into public.play_session_run_log (
    play_session_id, campaign_id, play_encounter_id,
    campaign_encounter_id, campaign_arc_id, name, kind, logged_by
  )
  values (
    v_session.id, v_session.campaign_id, p_play_encounter_id,
    p_campaign_encounter_id, p_campaign_arc_id, v_name, v_kind, v_user
  )
  returning id into v_id;

  return jsonb_build_object(
    'run_log_id', v_id,
    'play_session_id', v_session.id,
    'name', v_name,
    'kind', v_kind
  );
end;
$$;

comment on function public.append_play_session_run_log(uuid, text, text, uuid, uuid, uuid) is
  'Guide appends a played slice to the sitting run log (member-visible).';

revoke all on function public.append_play_session_run_log(uuid, text, text, uuid, uuid, uuid)
  from public, anon;
grant execute on function public.append_play_session_run_log(uuid, text, text, uuid, uuid, uuid)
  to authenticated;
