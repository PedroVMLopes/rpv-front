-- ============================================================================
-- pgTAP tests for Etapa -1 RLS (profiles / campaigns / sessions /
-- session_members). Run with: supabase test db  (requires the local
-- stack: `supabase start`, i.e. a running Docker daemon).
--
-- Setup rows are inserted as `postgres` (bypasses RLS). Each assertion
-- block then switches to a signed-in role exactly like a real request
-- (`set local role authenticated` + JWT sub claim), per Supabase docs.
-- Denied writes are asserted with DO blocks: if the write unexpectedly
-- succeeds, the block raises and fails the whole suite loudly; the
-- following count assertion proves no row was added.
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- ---------------------------------------------------------------------------
-- Setup: owner (GM), player (member), outsider (not a member).
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@test.com'),
  ('22222222-2222-2222-2222-222222222222', 'player@test.com'),
  ('33333333-3333-3333-3333-333333333333', 'outsider@test.com');

insert into public.profiles (id, display_name) values
  ('11111111-1111-1111-1111-111111111111', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'Player'),
  ('33333333-3333-3333-3333-333333333333', 'Outsider');

insert into public.campaigns (id, name, owner_id, system_key) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Test Campaign',
   '11111111-1111-1111-1111-111111111111', 'dnd');

insert into public.sessions (id, campaign_id, name, status) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Session 1', 'scheduled');

insert into public.session_members (session_id, user_id, role) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   '11111111-1111-1111-1111-111111111111', 'gm'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   '22222222-2222-2222-2222-222222222222', 'player');

-- ---------------------------------------------------------------------------
-- Owner: sees everything they own, can write their own rows, cannot
-- create rows owned by someone else.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

select results_eq(
  'select count(*) from public.campaigns',
  array[1::bigint],
  'Owner sees own campaign'
);

select results_eq(
  'select count(*) from public.sessions',
  array[1::bigint],
  'Owner sees own session'
);

select results_eq(
  'select count(*) from public.session_members',
  array[2::bigint],
  'Owner sees full session roster'
);

select results_eq(
  $$insert into public.campaigns (name, owner_id, system_key)
    values ('Owner Second', '11111111-1111-1111-1111-111111111111', 'dnd')
    returning name$$,
  array['Owner Second'],
  'Owner can create own campaign'
);

do $$
begin
  begin
    insert into public.campaigns (name, owner_id, system_key)
    values ('Hijack', '22222222-2222-2222-2222-222222222222', 'dnd');
    raise exception 'insert should have been rejected by RLS';
  exception when insufficient_privilege then
    null;
  end;
end $$;

select results_eq(
  'select count(*) from public.campaigns',
  array[2::bigint],
  'Owner cannot create campaign owned by player'
);

-- ---------------------------------------------------------------------------
-- Player (session member): reads campaign/session/roster through
-- membership, cannot update the campaign or create sessions.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

select results_eq(
  'select count(*) from public.campaigns',
  array[1::bigint],
  'Player sees campaign through membership'
);

select results_eq(
  'select count(*) from public.sessions',
  array[1::bigint],
  'Player sees session through membership'
);

select results_eq(
  'select count(*) from public.session_members',
  array[2::bigint],
  'Player sees session roster'
);

select is_empty(
  $$update public.campaigns set name = 'Renamed by player'
    where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' returning 1$$,
  'Player cannot update campaign'
);

do $$
begin
  begin
    insert into public.sessions (campaign_id, name, status)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Forged Session', 'scheduled');
    raise exception 'insert should have been rejected by RLS';
  exception when insufficient_privilege then
    null;
  end;
end $$;

select results_eq(
  'select count(*) from public.sessions',
  array[1::bigint],
  'Player cannot create session in owner campaign'
);

-- ---------------------------------------------------------------------------
-- Outsider: no membership, sees nothing of the campaign world.
-- Profiles stay readable: they are a display directory (no PII beyond
-- display_name) so the app can resolve member lists.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';

select results_eq(
  'select count(*) from public.campaigns',
  array[0::bigint],
  'Outsider sees no campaigns'
);

select results_eq(
  'select count(*) from public.sessions',
  array[0::bigint],
  'Outsider sees no sessions'
);

select results_eq(
  'select count(*) from public.session_members',
  array[0::bigint],
  'Outsider sees no session members'
);

do $$
begin
  begin
    insert into public.sessions (campaign_id, name, status)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Forged Session', 'scheduled');
    raise exception 'insert should have been rejected by RLS';
  exception when insufficient_privilege then
    null;
  end;
end $$;

select results_eq(
  'select count(*) from public.sessions',
  array[0::bigint],
  'Outsider cannot create session in foreign campaign'
);

-- ---------------------------------------------------------------------------
-- Profiles: users write only their own row.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

select results_eq(
  $$update public.profiles set display_name = 'Owner Renamed'
    where id = '11111111-1111-1111-1111-111111111111' returning display_name$$,
  array['Owner Renamed'],
  'User can update own profile'
);

select is_empty(
  $$update public.profiles set display_name = 'Hijacked'
    where id = '22222222-2222-2222-2222-222222222222' returning 1$$,
  'User cannot update another user profile'
);

-- ---------------------------------------------------------------------------
-- Anon: no grants at all. A select must fail with insufficient_privilege
-- (permission denied), not return rows. The final assertion (back as
-- owner) proves the attempt changed nothing.
-- ---------------------------------------------------------------------------
set local role anon;

do $$
begin
  begin
    if exists (select 1 from public.campaigns) then
      raise exception 'anon select should have been rejected';
    end if;
  exception when insufficient_privilege then
    null;
  end;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

select results_eq(
  'select count(*) from public.campaigns',
  array[2::bigint],
  'Anon attempt left data unchanged'
);

select * from finish();
rollback;
