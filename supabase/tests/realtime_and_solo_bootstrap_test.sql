-- ============================================================================
-- pgTAP tests for P0 Etapa 5: Realtime publication membership and the
-- race-free solo workspace bootstrap (public.bootstrap_solo_workspace +
-- campaigns.is_solo partial unique index).
-- Run with: supabase test db  (requires the local Docker stack).
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

-- ---------------------------------------------------------------------------
-- Setup (as postgres)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('b0000000-0000-0000-0000-00000000000a', 'solo_a@test.com'),
  ('b0000000-0000-0000-0000-00000000000b', 'solo_b@test.com'),
  ('b0000000-0000-0000-0000-00000000000c', 'solo_c@test.com');

-- User C starts with a blank-named profile (no row for A / B on purpose).
insert into public.profiles (id, display_name) values
  ('b0000000-0000-0000-0000-00000000000c', '');

create function public.t_as(p uuid) returns void
language plpgsql as
$$
begin
  perform set_config('request.jwt.claim.sub', p::text, true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p, 'role', 'authenticated')::text,
    true
  );
end;
$$;

create table public.t_results (name text primary key, r jsonb not null);
grant all on public.t_results to authenticated, anon;
grant execute on function public.t_as(uuid) to authenticated, anon;

-- ---------------------------------------------------------------------------
-- 1) Realtime publication membership
-- ---------------------------------------------------------------------------
select ok(
  exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'game_events'
  ),
  'supabase_realtime publishes public.game_events'
);
select ok(
  exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'roll_log'
  ),
  'supabase_realtime publishes public.roll_log'
);
select ok(
  exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'characters'
  ),
  'supabase_realtime publishes public.characters'
);
select ok(
  exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'character_notes'
  ),
  'supabase_realtime publishes public.character_notes'
);

-- ---------------------------------------------------------------------------
-- 2) Privileges and input validation
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege(
    'anon', 'public.bootstrap_solo_workspace(text, text, text, text)', 'execute'
  ),
  'anon has no EXECUTE on bootstrap_solo_workspace'
);
select ok(
  has_function_privilege(
    'authenticated', 'public.bootstrap_solo_workspace(text, text, text, text)', 'execute'
  ),
  'authenticated has EXECUTE on bootstrap_solo_workspace'
);

set local role anon;
select throws_ok(
  $$select public.bootstrap_solo_workspace('testsys')$$,
  '42501',
  null,
  'anon cannot call bootstrap_solo_workspace'
);
reset role;

set local role authenticated;
select throws_ok(
  $$select public.bootstrap_solo_workspace('testsys')$$,
  '42501',
  'authentication required',
  'a request without a JWT subject is rejected'
);
reset role;

select public.t_as('b0000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok(
  $$select public.bootstrap_solo_workspace('   ')$$,
  '22023',
  'invalid input: system key is required',
  'a blank system key is rejected'
);

-- ---------------------------------------------------------------------------
-- 3) First call for user A creates everything
-- ---------------------------------------------------------------------------
insert into public.t_results
select 'a1', public.bootstrap_solo_workspace('testsys', 'Alice', 'Alice Solo', 'Alice Session');
reset role;

select is(
  (select (r ->> 'created')::boolean from public.t_results where name = 'a1'),
  true,
  'first call reports created = true'
);
select is(
  (select display_name from public.profiles
    where id = 'b0000000-0000-0000-0000-00000000000a'),
  'Alice',
  'first call creates the profile with the display name'
);
select is(
  (select count(*)::integer from public.campaigns
    where owner_id = 'b0000000-0000-0000-0000-00000000000a'
      and is_solo = true and deleted_at is null
      and id = (select (r ->> 'campaign_id')::uuid from public.t_results where name = 'a1')),
  1,
  'first call creates exactly one active is_solo campaign'
);
select is(
  (select system_key || '/' || name from public.campaigns
    where id = (select (r ->> 'campaign_id')::uuid from public.t_results where name = 'a1')),
  'testsys/Alice Solo',
  'solo campaign stores the opaque system key and the requested name'
);
select is(
  (select count(*)::integer from public.sessions
    where id = (select (r ->> 'session_id')::uuid from public.t_results where name = 'a1')
      and campaign_id = (select (r ->> 'campaign_id')::uuid from public.t_results where name = 'a1')
      and status = 'active' and deleted_at is null),
  1,
  'first call creates one active session inside the solo campaign'
);
select is(
  (select count(*)::integer from public.session_members
    where session_id = (select (r ->> 'session_id')::uuid from public.t_results where name = 'a1')
      and user_id = 'b0000000-0000-0000-0000-00000000000a'
      and role = 'gm'),
  1,
  'first call adds the caller as gm of the session'
);

-- ---------------------------------------------------------------------------
-- 4) Idempotency
-- ---------------------------------------------------------------------------
select public.t_as('b0000000-0000-0000-0000-00000000000a');
set local role authenticated;
insert into public.t_results
select 'a2', public.bootstrap_solo_workspace('testsys', '');
insert into public.t_results
select 'a3', public.bootstrap_solo_workspace('testsys', 'Totally Different');
reset role;

select is(
  (select (r ->> 'created')::boolean from public.t_results where name = 'a2'),
  false,
  'second call reports created = false'
);
select is(
  (select r ->> 'campaign_id' from public.t_results where name = 'a2'),
  (select r ->> 'campaign_id' from public.t_results where name = 'a1'),
  'second call returns the same campaign id'
);
select is(
  (select r ->> 'session_id' from public.t_results where name = 'a2'),
  (select r ->> 'session_id' from public.t_results where name = 'a1'),
  'second call returns the same session id'
);
select is(
  (select r ->> 'display_name' from public.t_results where name = 'a2'),
  'Alice',
  'a blank display name never overwrites an existing one'
);
select is(
  (select count(*)::integer from public.campaigns
    where owner_id = 'b0000000-0000-0000-0000-00000000000a' and is_solo = true),
  1,
  'repeated calls keep a single solo campaign'
);
select is(
  (select count(*)::integer from public.sessions s
    join public.campaigns c on c.id = s.campaign_id
    where c.owner_id = 'b0000000-0000-0000-0000-00000000000a' and c.is_solo = true),
  1,
  'repeated calls keep a single session'
);
select is(
  (select count(*)::integer from public.session_members
    where user_id = 'b0000000-0000-0000-0000-00000000000a'),
  1,
  'repeated calls keep a single membership row'
);
select is(
  (select r ->> 'display_name' from public.t_results where name = 'a3'),
  'Alice',
  'a non-blank existing display name is not replaced by later calls'
);

-- ---------------------------------------------------------------------------
-- 5) Partial unique index
-- ---------------------------------------------------------------------------
select public.t_as('b0000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok(
  $$insert into public.campaigns (name, owner_id, system_key, is_solo)
    values ('Second Solo', 'b0000000-0000-0000-0000-00000000000a', 'testsys', true)$$,
  '23505',
  null,
  'a second active is_solo campaign for the same owner violates the unique index'
);
select lives_ok(
  $$insert into public.campaigns (name, owner_id, system_key, is_solo)
    values ('Regular Campaign', 'b0000000-0000-0000-0000-00000000000a', 'testsys', false)$$,
  'a regular (non-solo) campaign is unaffected by the index'
);
select lives_ok(
  $$insert into public.campaigns (name, owner_id, system_key, is_solo, deleted_at)
    values ('Archived Solo', 'b0000000-0000-0000-0000-00000000000a', 'testsys', true, now())$$,
  'a soft-deleted is_solo campaign does not count against the index'
);
reset role;

-- ---------------------------------------------------------------------------
-- 6) Blank pre-existing profile name gets filled
-- ---------------------------------------------------------------------------
select public.t_as('b0000000-0000-0000-0000-00000000000c');
set local role authenticated;
insert into public.t_results
select 'c1', public.bootstrap_solo_workspace('testsys', '');
insert into public.t_results
select 'c2', public.bootstrap_solo_workspace('testsys', 'Carol');
reset role;

select is(
  (select r ->> 'display_name' from public.t_results where name = 'c1'),
  '',
  'a blank input leaves a blank profile name blank'
);
select is(
  (select r ->> 'display_name' from public.t_results where name = 'c2'),
  'Carol',
  'a non-blank input fills a blank profile name'
);

-- ---------------------------------------------------------------------------
-- 7) Isolation between users
-- ---------------------------------------------------------------------------
select public.t_as('b0000000-0000-0000-0000-00000000000b');
set local role authenticated;
insert into public.t_results
select 'b1', public.bootstrap_solo_workspace('testsys', 'Bob', 'Bob Solo', 'Bob Session');

select is(
  (select (r ->> 'created')::boolean from public.t_results where name = 'b1'),
  true,
  'user B gets a freshly created solo workspace'
);
select isnt(
  (select r ->> 'campaign_id' from public.t_results where name = 'b1'),
  (select r ->> 'campaign_id' from public.t_results where name = 'a1'),
  'user B solo campaign differs from user A'
);
select isnt(
  (select r ->> 'session_id' from public.t_results where name = 'b1'),
  (select r ->> 'session_id' from public.t_results where name = 'a1'),
  'user B session differs from user A'
);
select is(
  (select count(*)::integer from public.campaigns
    where id = (select (r ->> 'campaign_id')::uuid from public.t_results where name = 'a1')),
  0,
  'user B cannot read user A solo campaign'
);
select is(
  (select count(*)::integer from public.sessions
    where id = (select (r ->> 'session_id')::uuid from public.t_results where name = 'a1')),
  0,
  'user B cannot read user A session'
);
select is(
  (select count(*)::integer from public.session_members
    where session_id = (select (r ->> 'session_id')::uuid from public.t_results where name = 'a1')),
  0,
  'user B cannot read user A session roster'
);
reset role;

select public.t_as('b0000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is(
  (select count(*)::integer from public.campaigns
    where id = (select (r ->> 'campaign_id')::uuid from public.t_results where name = 'b1')),
  0,
  'user A cannot read user B solo campaign'
);
reset role;

select is(
  (select display_name from public.profiles
    where id = 'b0000000-0000-0000-0000-00000000000b'),
  'Bob',
  'user B profile holds its own display name'
);

select * from finish();
rollback;
