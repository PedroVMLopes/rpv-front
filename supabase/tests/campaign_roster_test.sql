-- ============================================================================
-- pgTAP: playable campaign roster (invites, join, swap, kick, GM write limit).
-- Run with: supabase test db
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

insert into auth.users (id, email) values
  ('d1000000-0000-0000-0000-000000000001', 'roster_owner@test.com'),
  ('d1000000-0000-0000-0000-000000000002', 'roster_player@test.com'),
  ('d1000000-0000-0000-0000-000000000003', 'roster_other@test.com');

insert into public.profiles (id, display_name) values
  ('d1000000-0000-0000-0000-000000000001', 'Owner'),
  ('d1000000-0000-0000-0000-000000000002', 'Player'),
  ('d1000000-0000-0000-0000-000000000003', 'Other');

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

create temp table t_bag (k text primary key, v jsonb not null);
grant all on t_bag to authenticated, anon;
grant execute on function public.t_as(uuid) to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Publication + privileges
-- ---------------------------------------------------------------------------
select ok(
  exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'session_members'
  ),
  'supabase_realtime publishes public.session_members'
);

select ok(
  not has_function_privilege('anon', 'public.create_campaign(text, text)', 'execute'),
  'anon has no EXECUTE on create_campaign'
);
select ok(
  not has_function_privilege('anon', 'public.join_campaign(text, text)', 'execute'),
  'anon has no EXECUTE on join_campaign'
);
select ok(
  not has_function_privilege('anon', 'public.lookup_campaign_invite(text)', 'execute'),
  'anon has no EXECUTE on lookup_campaign_invite'
);

set local role authenticated;
select throws_ok(
  $$select public.create_campaign('Mesa', 'dnd')$$,
  '42501',
  'authentication required',
  'create_campaign without a JWT subject is rejected'
);
reset role;

-- ---------------------------------------------------------------------------
-- Create keeps the solo workspace and returns a one-time code
-- ---------------------------------------------------------------------------
select public.t_as('d1000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.bootstrap_solo_workspace('dnd', 'Owner', 'Solo', 'Solo Session');
select is(
  (select count(*)::integer from public.campaigns
    where owner_id = 'd1000000-0000-0000-0000-000000000001'
      and is_solo and deleted_at is null),
  1,
  'owner has one solo campaign before create_campaign'
);

insert into t_bag (k, v)
values ('created', public.create_campaign('Mesa do Porto', 'dnd'));

select is(
  (select count(*)::integer from public.campaigns
    where owner_id = 'd1000000-0000-0000-0000-000000000001'
      and is_solo and deleted_at is null),
  1,
  'create_campaign does not add or replace the solo campaign'
);
select is(
  (select c.is_solo from public.campaigns c
    where c.id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created')),
  false,
  'the new campaign is not solo'
);
select is(
  (select v ->> 'system_key' from public.lookup_campaign_invite(
    (select v ->> 'invite_code' from t_bag where k = 'created')
  ) as v),
  'dnd',
  'lookup_campaign_invite returns the campaign system without the roster'
);
select is(
  (select role from public.session_members
    where session_id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')
      and user_id = 'd1000000-0000-0000-0000-000000000001'),
  'gm',
  'the owner sits as gm'
);
select is(
  (select count(*)::integer from public.campaign_invites
    where campaign_id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created')
      and revoked_at is null
      and code_hash = public.campaign_invite_code_hash(
        (select v ->> 'invite_code' from t_bag where k = 'created')
      )),
  1,
  'the active invite stores the hash of the returned code'
);
select ok(
  (select code_hash <> (select v ->> 'invite_code' from t_bag where k = 'created')
     from public.campaign_invites
    where campaign_id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created')
      and revoked_at is null),
  'the plaintext code is not what is stored'
);
reset role;

-- ---------------------------------------------------------------------------
-- Characters the player owns (and one they must not be able to bring)
-- ---------------------------------------------------------------------------
select public.t_as('d1000000-0000-0000-0000-000000000002');
set local role authenticated;
select public.apply_game_event(
  'e1000000-0000-4000-8000-000000000001'::uuid,
  'CHARACTER_CREATED', 'roster-hero',
  '{"snapshot": {"name": "Hero", "system": "dnd", "type": "player", "resources": {"hp": 20}}}'::jsonb
);
select public.apply_game_event(
  'e1000000-0000-4000-8000-000000000002'::uuid,
  'CHARACTER_CREATED', 'roster-alt',
  '{"snapshot": {"name": "Alt", "system": "dnd", "type": "player", "resources": {"hp": 12}}}'::jsonb
);
select public.apply_game_event(
  'e1000000-0000-4000-8000-000000000003'::uuid,
  'CHARACTER_CREATED', 'roster-wolf',
  '{"snapshot": {"name": "Wolf", "system": "dnd", "type": "enemy", "resources": {"hp": 8}}}'::jsonb
);
select public.apply_game_event(
  'e1000000-0000-4000-8000-000000000004'::uuid,
  'CHARACTER_CREATED', 'roster-other-system',
  '{"snapshot": {"name": "Wanderer", "system": "other", "type": "player", "resources": {"hp": 9}}}'::jsonb
);
reset role;

select public.t_as('d1000000-0000-0000-0000-000000000003');
set local role authenticated;
select public.apply_game_event(
  'e1000000-0000-4000-8000-000000000005'::uuid,
  'CHARACTER_CREATED', 'roster-foreign',
  '{"snapshot": {"name": "Foreign", "system": "dnd", "type": "player", "resources": {"hp": 10}}}'::jsonb
);
reset role;

-- ---------------------------------------------------------------------------
-- Join failures and the one seat
-- ---------------------------------------------------------------------------
select public.t_as('d1000000-0000-0000-0000-000000000002');
set local role authenticated;

select throws_ok(
  $$insert into public.session_members (session_id, user_id, role, character_id)
    values (
      (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
      'd1000000-0000-0000-0000-000000000002',
      'player',
      'roster-hero'
    )$$,
  '42501',
  null,
  'a player cannot insert their own session_members row'
);

select throws_ok(
  $$select public.join_campaign('NOTACODE1', 'roster-hero')$$,
  'P0002',
  'invite not found',
  'an unknown code is rejected'
);

select throws_ok(
  $$select public.join_campaign(
      (select v ->> 'invite_code' from t_bag where k = 'created'),
      'roster-foreign')$$,
  '42501',
  'character is not yours',
  'a player cannot link someone else''s character'
);

select throws_ok(
  $$select public.join_campaign(
      (select v ->> 'invite_code' from t_bag where k = 'created'),
      'roster-wolf')$$,
  '42501',
  'character must be a player',
  'an enemy cannot be linked to a seat'
);

select throws_ok(
  $$select public.join_campaign(
      (select v ->> 'invite_code' from t_bag where k = 'created'),
      'roster-other-system')$$,
  '22023',
  'character system does not match the campaign',
  'a character from another system is rejected'
);

select is(
  (public.join_campaign(
      (select v ->> 'invite_code' from t_bag where k = 'created'),
      'roster-hero'
  ) ->> 'character_id'),
  'roster-hero',
  'join links the caller''s character'
);
select is(
  (select count(*)::integer from public.session_members
    where session_id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')
      and user_id = 'd1000000-0000-0000-0000-000000000002'),
  1,
  'join creates a single seat'
);

select is(
  (public.join_campaign(
      (select v ->> 'invite_code' from t_bag where k = 'created'),
      'roster-alt'
  ) ->> 'swapped'),
  'true',
  'joining again swaps the linked character'
);
select is(
  (select count(*)::integer from public.session_members
    where session_id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')
      and user_id = 'd1000000-0000-0000-0000-000000000002'),
  1,
  'a second join does not add a seat'
);
select is(
  (select character_id from public.session_members
    where session_id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')
      and user_id = 'd1000000-0000-0000-0000-000000000002'),
  'roster-alt',
  'the seat points at the swapped character'
);

select is(
  (public.set_my_campaign_character(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      'roster-hero'
  ) ->> 'character_id'),
  'roster-hero',
  'set_my_campaign_character swaps without a new invite'
);

-- Revoked code dies. The new code still works for someone else... player is
-- already seated; regenerate as the owner, then the old code must fail.
reset role;
select public.t_as('d1000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into t_bag (k, v)
values (
  'regen',
  public.regenerate_campaign_invite(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created')
  )
);
select is(
  (select count(*)::integer from public.campaign_invites
    where campaign_id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created')
      and revoked_at is null),
  1,
  'regenerate leaves a single active invite'
);
reset role;

select public.t_as('d1000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$select public.join_campaign(
      (select v ->> 'invite_code' from t_bag where k = 'created'),
      'roster-hero')$$,
  'P0002',
  'invite not found',
  'a revoked code is rejected'
);

-- ---------------------------------------------------------------------------
-- Kick and leave keep the character. Owner cannot drop their own seat.
-- ---------------------------------------------------------------------------
select public.t_as('d1000000-0000-0000-0000-000000000001');
select throws_ok(
  $$select public.leave_campaign(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'))$$,
  '42501',
  'campaign owner cannot leave',
  'the owner cannot leave through leave_campaign'
);
select throws_ok(
  $$select public.remove_campaign_member(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      'd1000000-0000-0000-0000-000000000001')$$,
  '42501',
  'cannot remove the campaign owner',
  'the owner cannot kick themselves'
);
select is(
  (public.remove_campaign_member(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      'd1000000-0000-0000-0000-000000000002'
  ) ->> 'removed'),
  'true',
  'the owner can remove a player'
);
reset role;
select is(
  (select count(*)::integer from public.characters where id = 'roster-hero' and deleted_at is null),
  1,
  'kicking a player does not delete their character'
);

select public.t_as('d1000000-0000-0000-0000-000000000002');
set local role authenticated;
select public.join_campaign(
  (select v ->> 'invite_code' from t_bag where k = 'regen'),
  'roster-hero'
);
select is(
  (public.leave_campaign(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created')
  ) ->> 'left'),
  'true',
  'a player can leave'
);
reset role;
select is(
  (select count(*)::integer from public.characters where id = 'roster-hero' and deleted_at is null),
  1,
  'leaving does not delete the character'
);
select is(
  (select count(*)::integer from public.session_members
    where user_id = 'd1000000-0000-0000-0000-000000000002'
      and session_id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')),
  0,
  'leaving removes the seat'
);

-- ---------------------------------------------------------------------------
-- GM vitals are allowed. Rest, undo, and another player's damage are not.
-- Re-seat the player so the GM can mutate the linked character.
-- ---------------------------------------------------------------------------
select public.t_as('d1000000-0000-0000-0000-000000000002');
set local role authenticated;
select public.join_campaign(
  (select v ->> 'invite_code' from t_bag where k = 'regen'),
  'roster-hero'
);
reset role;

select public.t_as('d1000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(
  (public.apply_game_event(
      'e1000000-0000-4000-8000-000000000010'::uuid,
      'VITALITY_DAMAGE', 'roster-hero', '{"amount": 3}'::jsonb,
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
      'device-gm', 0, now(), null
  ) ->> 'status'),
  'applied',
  'the GM can apply damage to a linked character'
);
select throws_ok(
  $$select public.apply_game_event(
      'e1000000-0000-4000-8000-000000000011'::uuid,
      'REST_APPLIED', 'roster-hero', '{"kind": "long_rest"}'::jsonb,
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
      'device-gm', 0, now(), null)$$,
  '42501',
  'only the character owner may do this',
  'the GM cannot apply a rest'
);
select throws_ok(
  $$select public.apply_game_event(
      'e1000000-0000-4000-8000-000000000012'::uuid,
      'UNDO_APPLIED', 'roster-hero',
      '{"inversePatch": {"kind": "noop"}}'::jsonb,
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
      'device-gm', 0, now(), null)$$,
  '42501',
  'only the character owner may do this',
  'the GM cannot undo'
);
reset role;

select public.t_as('d1000000-0000-0000-0000-000000000003');
set local role authenticated;
select throws_ok(
  $$select public.apply_game_event(
      'e1000000-0000-4000-8000-000000000013'::uuid,
      'VITALITY_DAMAGE', 'roster-hero', '{"amount": 1}'::jsonb,
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
      'device-other', 0, now(), null)$$,
  '42501',
  null,
  'another player cannot damage a character they do not own'
);
reset role;

select is(
  (select hp from public.character_session_state where character_id = 'roster-hero'),
  17,
  'GM damage stuck and the rejected rest did not run'
);

select * from finish();
rollback;
