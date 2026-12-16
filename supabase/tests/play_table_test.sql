-- ============================================================================
-- pgTAP: play sessions, encounters, combatants, turn order, roll feed.
-- Run with: supabase test db
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(52);

insert into auth.users (id, email) values
  ('d2000000-0000-0000-0000-000000000001', 'play_owner@test.com'),
  ('d2000000-0000-0000-0000-000000000002', 'play_player@test.com'),
  ('d2000000-0000-0000-0000-000000000003', 'play_late@test.com'),
  ('d2000000-0000-0000-0000-000000000004', 'play_out@test.com');

insert into public.profiles (id, display_name) values
  ('d2000000-0000-0000-0000-000000000001', 'Owner'),
  ('d2000000-0000-0000-0000-000000000002', 'Player'),
  ('d2000000-0000-0000-0000-000000000003', 'Late'),
  ('d2000000-0000-0000-0000-000000000004', 'Out');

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

select ok(
  exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'play_sessions'
  ),
  'supabase_realtime publishes play_sessions'
);
select ok(
  not has_function_privilege(
    'anon', 'public.open_play_session(uuid, text, date)', 'execute'
  ),
  'anon has no EXECUTE on open_play_session'
);
select ok(
  exists (
    select 1
      from pg_trigger
     where tgname = 'play_encounter_participants_one_open'
       and not tgisinternal
  ),
  'play_encounter_participants_one_open trigger is present'
);

set local role authenticated;
select throws_ok(
  $$select public.open_play_session(
      'd2000000-0000-0000-0000-000000000099', 'Noite', current_date)$$,
  '42501',
  'authentication required',
  'open_play_session without a JWT subject is rejected'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.bootstrap_solo_workspace('dnd', 'Owner', 'Solo', 'Solo Session');
select throws_ok(
  $$select public.open_play_session(
      (select id from public.campaigns
        where owner_id = 'd2000000-0000-0000-0000-000000000001' and is_solo),
      'Noite', current_date)$$,
  'P0002',
  'campaign not found',
  'a solo campaign cannot open a play session'
);

insert into t_bag (k, v)
values ('created', public.create_campaign('Mesa do Porto', 'dnd'));

insert into t_bag (k, v)
values (
  'play',
  public.open_play_session(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
    'Sábado no porto',
    current_date
  )
);

select is(
  (select status from public.sessions
    where id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')),
  'active',
  'opening a play session leaves the roster session active'
);
select throws_ok(
  $$select public.open_play_session(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      'Outra', current_date)$$,
  '23505',
  'a session is already open',
  'a second open play session is rejected'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000002');
set local role authenticated;
select public.bootstrap_solo_workspace('dnd', 'Player', 'Solo', 'Solo Session');
select public.apply_game_event(
  'e2000000-0000-4000-8000-000000000001'::uuid,
  'CHARACTER_CREATED', 'play-hero',
  '{"snapshot": {"name": "Hero", "system": "dnd", "type": "player", "resources": {"hp": 20}}}'::jsonb
);
select public.apply_game_event(
  'e2000000-0000-4000-8000-000000000002'::uuid,
  'CHARACTER_CREATED', 'play-wolf',
  '{"snapshot": {"name": "Wolf", "system": "dnd", "type": "enemy", "resources": {"hp": 8}}}'::jsonb
);
select public.join_campaign(
  (select v ->> 'invite_code' from t_bag where k = 'created'),
  'play-hero'
);
select throws_ok(
  $$select public.open_play_session(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      'Noite do jogador', current_date)$$,
  '42501',
  'only a campaign guide may do this',
  'a player cannot open a play session'
);
select is(
  (select count(*)::integer from public.play_sessions
    where id = (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')),
  1,
  'a seated player can read the open play session'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000004');
set local role authenticated;
select is(
  (select count(*)::integer from public.play_sessions
    where id = (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')),
  0,
  'an outsider cannot read the play session'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into t_bag (k, v)
values (
  'encounter',
  public.open_play_encounter(
    (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
    'Portão',
    'combat'
  )
);
select is(
  (select count(*)::integer from public.play_encounter_participants
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
      and character_id = 'play-hero'),
  1,
  'opening an encounter snapshots the seated character'
);
select is(
  (select combatant_secrets from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  true,
  'a combat encounter hides combatant vitals by default'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000003');
set local role authenticated;
select public.bootstrap_solo_workspace('dnd', 'Late', 'Solo', 'Solo Session');
select public.apply_game_event(
  'e2000000-0000-4000-8000-000000000003'::uuid,
  'CHARACTER_CREATED', 'play-late',
  '{"snapshot": {"name": "Late", "system": "dnd", "type": "player", "resources": {"hp": 11}}}'::jsonb
);
select public.join_campaign(
  (select v ->> 'invite_code' from t_bag where k = 'created'),
  'play-late'
);
select is(
  (select count(*)::integer from public.play_encounter_participants
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
      and character_id = 'play-late'),
  0,
  'a character who sits after the encounter opens is not added'
);
select is(
  (select count(*)::integer from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  1,
  'a member who is not in the encounter can still read it'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.remove_encounter_participant(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'),
  'play-hero'
);
select is(
  (select count(*)::integer from public.session_members
    where session_id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')
      and user_id = 'd2000000-0000-0000-0000-000000000002'
      and character_id = 'play-hero'),
  1,
  'removing someone from the encounter keeps their campaign seat'
);
select public.add_encounter_participant(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'),
  'play-hero'
);
insert into t_bag (k, v)
values (
  'goblin',
  public.add_encounter_combatant(
    (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'),
    'Goblin',
    7,
    'esconde uma faca'
  )
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000002');
set local role authenticated;
select is(
  (
    select elem ->> 'name'
      from jsonb_array_elements(
        public.list_play_encounter_combatants(
          (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
        )
      ) as elem
     where elem ->> 'id' = (select v ->> 'combatant_id' from t_bag where k = 'goblin')
  ),
  'Goblin',
  'a player can still read the combatant name through the list RPC'
);
select is(
  (
    select elem ->> 'hp'
      from jsonb_array_elements(
        public.list_play_encounter_combatants(
          (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
        )
      ) as elem
     where elem ->> 'id' = (select v ->> 'combatant_id' from t_bag where k = 'goblin')
  ),
  null,
  'a player does not read combatant hit points while secrets are on'
);
select throws_ok(
  $$update public.play_encounter_combatants set hp = 1
     where id = (select (v ->> 'combatant_id')::uuid from t_bag where k = 'goblin')$$,
  '42501',
  null,
  'a player cannot update a combatant directly'
);
select is(
  (select count(*)::integer from public.play_encounter_turns
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  0,
  'a player cannot read the order before it starts'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.set_encounter_order(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'),
  jsonb_build_array(
    jsonb_build_object(
      'kind', 'combatant',
      'id', (select v ->> 'combatant_id' from t_bag where k = 'goblin')
    ),
    jsonb_build_object('kind', 'character', 'id', 'play-hero')
  )
);
select is(
  (select count(*)::integer from public.play_encounter_turns
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  2,
  'the owner can read and write the order during setup'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000002');
set local role authenticated;
select is(
  (select count(*)::integer from public.play_encounter_turns
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  0,
  'a player cannot read the order while it is still being arranged'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.start_encounter_turns(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
);
select is(
  (select turn_index from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  0,
  'starting the order points at the first entry'
);
select public.defeat_encounter_combatant(
  (select (v ->> 'combatant_id')::uuid from t_bag where k = 'goblin')
);
select is(
  (select turn_index from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  1,
  'defeating the acting combatant skips to the next'
);
reset role;
select is(
  (select count(*)::integer from public.characters where id = 'play-wolf'),
  1,
  'defeating a combatant does not delete a character'
);
select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.advance_encounter_turn(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
);
select public.rewind_encounter_turn(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
);
select is(
  (select turn_index from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  1,
  'rewind skips the defeated combatant and stays on the character'
);
select public.remove_encounter_combatant(
  (select (v ->> 'combatant_id')::uuid from t_bag where k = 'goblin')
);
select is(
  (
    select elem ->> 'status'
      from jsonb_array_elements(
        public.list_play_encounter_combatants(
          (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
        )
      ) as elem
     where elem ->> 'id' = (select v ->> 'combatant_id' from t_bag where k = 'goblin')
  ),
  'removed',
  'removing a combatant keeps the row and does not delete characters'
);
reset role;
select is(
  (select count(*)::integer from public.characters where id in ('play-hero', 'play-wolf')),
  2,
  'the player character and the library enemy are still there'
);

select public.t_as('d2000000-0000-0000-0000-000000000002');
set local role authenticated;
select is(
  (select count(*)::integer from public.play_encounter_turns
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  1,
  'once the order is running a player can see who is in it'
);
select is(
  (select turn_state from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  'running',
  'a player can see that the order is running'
);

insert into public.roll_log (
  id, campaign_id, session_id, actor_id, device_id, roll_kind, label,
  payload, visibility, client_created_at, play_session_id, play_encounter_id
) values (
  'a2000000-0000-4000-8000-000000000001',
  (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
  (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
  'd2000000-0000-0000-0000-000000000002',
  'dev', 'check', 'Percepção',
  '{"dice":[],"total":14}'::jsonb,
  'party', now(),
  (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
);
insert into public.roll_log (
  id, campaign_id, session_id, actor_id, device_id, roll_kind, label,
  payload, visibility, client_created_at, play_session_id
) values (
  'a2000000-0000-4000-8000-000000000002',
  (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
  (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
  'd2000000-0000-0000-0000-000000000002',
  'dev', 'check', 'Furtividade',
  '{"dice":[],"total":8}'::jsonb,
  'private', now(),
  (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000003');
set local role authenticated;
select is(
  (select count(*)::integer from public.roll_log
    where id = 'a2000000-0000-4000-8000-000000000001'),
  1,
  'a party roll is visible to another member'
);
select is(
  (select count(*)::integer from public.roll_log
    where id = 'a2000000-0000-4000-8000-000000000002'),
  0,
  'a private roll stays out of the group feed'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into public.roll_log (
  id, campaign_id, session_id, actor_id, device_id, roll_kind, label,
  payload, visibility, client_created_at, play_session_id
) values (
  'a2000000-0000-4000-8000-000000000003',
  (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
  (select (v ->> 'session_id')::uuid from t_bag where k = 'created'),
  'd2000000-0000-0000-0000-000000000001',
  'dev', 'check', 'Sabedoria',
  '{"dice":[],"total":18}'::jsonb,
  'gm', now(),
  (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
);
select is(
  (select count(*)::integer from public.roll_log
    where id = 'a2000000-0000-4000-8000-000000000003'),
  1,
  'the owner can read a gm roll'
);
select throws_ok(
  $$insert into public.roll_log (
      id, campaign_id, actor_id, roll_kind, label, payload, visibility,
      client_created_at, play_session_id
    ) values (
      'a2000000-0000-4000-8000-000000000004',
      (select id from public.campaigns
        where owner_id = 'd2000000-0000-0000-0000-000000000001' and is_solo),
      'd2000000-0000-0000-0000-000000000001',
      'check', 'Solo', '{"dice":[],"total":1}'::jsonb, 'party', now(),
      (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
    )$$,
  '22023',
  'roll campaign does not match the play session',
  'a roll cannot stamp a play session from another campaign'
);
select public.set_campaign_member_role(
  (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
  'd2000000-0000-0000-0000-000000000002',
  'gm'
);
select is(
  (select role from public.session_members
    where session_id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')
      and user_id = 'd2000000-0000-0000-0000-000000000002'),
  'gm',
  'the owner can promote a seated player to guide'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000002');
set local role authenticated;
insert into t_bag (k, v)
values (
  'cogm-foe',
  public.add_encounter_combatant(
    (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'),
    'Co-GM Goblin',
    7,
    ''
  )
);
select ok(
  (select v ? 'combatant_id' from t_bag where k = 'cogm-foe'),
  'a promoted guide can add combatants'
);
select is(
  (select public.list_play_encounter_combatants(
      (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
    ) -> 0 ->> 'hp'),
  '7',
  'a guide can read combatant hit points while secrets are on'
);
select throws_ok(
  $$select public.set_campaign_member_role(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      'd2000000-0000-0000-0000-000000000003',
      'gm')$$,
  '42501',
  'only the campaign owner may do this',
  'a guide who is not the owner cannot change roles'
);
select public.set_encounter_initiative(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'),
  jsonb_build_array(
    jsonb_build_object('kind', 'character', 'id', 'play-hero', 'initiative', 14),
    jsonb_build_object(
      'kind', 'combatant',
      'id', (select v ->> 'combatant_id' from t_bag where k = 'cogm-foe'),
      'initiative', 18
    )
  )
);
select is(
  (select initiative from public.play_encounter_participants
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
      and character_id = 'play-hero'),
  14::numeric,
  'a guide can set participant initiative'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000003');
set local role authenticated;
select is(
  (select public.list_play_encounter_combatants(
      (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
    ) -> 0 ->> 'hp'),
  null,
  'a player cannot read combatant hit points while secrets are on'
);
select throws_ok(
  $$select hp from public.play_encounter_combatants
      where play_encounter_id = (
        select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'
      ) limit 1$$,
  '42501',
  NULL,
  'direct select on combatants is revoked for members'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into t_bag (k, v)
values (
  'encounter_b',
  public.open_play_encounter(
    (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
    'Torre oeste',
    'exploration'
  )
);
select isnt(
  (select v ->> 'play_encounter_id' from t_bag where k = 'encounter_b'),
  null,
  'a second open encounter is allowed on the same sitting'
);
select is(
  (select count(*)::integer from public.play_encounter_participants
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter_b')
      and character_id = 'play-hero'),
  0,
  'opening a second encounter does not re-snapshot a character already in another open'
);
select is(
  (select count(*)::integer from public.play_encounter_participants
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter_b')
      and character_id = 'play-late'),
  1,
  'opening a second encounter snapshots a seated character free of other opens'
);
select throws_ok(
  $$select public.add_encounter_participant(
      (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter_b'),
      'play-hero')$$,
  '23505',
  'character is already in an open encounter',
  'adding a character already in another open encounter is rejected'
);
select public.move_encounter_participant(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter_b'),
  'play-hero'
);
select is(
  (select count(*)::integer from public.play_encounter_participants
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
      and character_id = 'play-hero'),
  0,
  'moving a character removes them from the previous open encounter'
);
select is(
  (select count(*)::integer from public.play_encounter_participants
    where play_encounter_id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter_b')
      and character_id = 'play-hero'),
  1,
  'moving a character places them in the target open encounter'
);
select public.move_encounter_participant(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter_b'),
  'play-hero'
);
select is(
  (select count(*)::integer from public.play_encounter_participants pep
    join public.play_encounters pe on pe.id = pep.play_encounter_id
   where pep.character_id = 'play-hero'
     and pe.play_session_id = (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
     and pe.status = 'open'),
  1,
  'a character remains in at most one open encounter after a repeat move'
);
select public.close_play_encounter(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
);
select ok(
  (select turn_index is null from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  'closing the encounter clears whose turn it is'
);
select public.close_play_session(
  (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
);
select is(
  (select status from public.sessions
    where id = (select (v ->> 'session_id')::uuid from t_bag where k = 'created')),
  'active',
  'closing the play session leaves the roster session active'
);
select is(
  public.lookup_campaign_invite(
    (select v ->> 'invite_code' from t_bag where k = 'created')
  ) ->> 'name',
  'Mesa do Porto',
  'the invite still resolves after the play session closes'
);
select throws_ok(
  $$insert into public.roll_log (
      id, campaign_id, actor_id, roll_kind, label, payload, visibility,
      client_created_at, play_session_id
    ) values (
      'a2000000-0000-4000-8000-000000000005',
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
      'd2000000-0000-0000-0000-000000000001',
      'check', 'Tarde', '{"dice":[],"total":2}'::jsonb, 'party', now(),
      (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
    )$$,
  '22023',
  'play session is not open',
  'a roll cannot stamp a closed play session'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.set_campaign_member_role(
  (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
  'd2000000-0000-0000-0000-000000000002',
  'player'
);
reset role;

select public.t_as('d2000000-0000-0000-0000-000000000002');
set local role authenticated;
select is(
  (select count(*)::integer from public.roll_log
    where id = 'a2000000-0000-4000-8000-000000000003'),
  0,
  'a gm roll is hidden from a player'
);
reset role;

select * from finish();
rollback;
