-- ============================================================================
-- pgTAP: F2 library defs, campaign shelf, plan queue, run log.
-- Run with: supabase test db
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

insert into auth.users (id, email) values
  ('a2000000-0000-0000-0000-000000000001', 'arcs_owner@test.com'),
  ('a2000000-0000-0000-0000-000000000002', 'arcs_player@test.com');

insert into public.profiles (id, display_name) values
  ('a2000000-0000-0000-0000-000000000001', 'Owner'),
  ('a2000000-0000-0000-0000-000000000002', 'Player');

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

select has_table('public', 'encounter_defs', 'encounter_defs exists');
select has_table('public', 'arc_defs', 'arc_defs exists');
select has_table('public', 'campaign_encounters', 'campaign_encounters exists');
select has_table('public', 'campaign_arcs', 'campaign_arcs exists');
select has_table('public', 'play_session_plan_items', 'play_session_plan_items exists');
select has_table('public', 'play_session_run_log', 'play_session_run_log exists');
select has_column('public', 'play_encounters', 'campaign_encounter_id',
  'play_encounters has campaign_encounter_id bridge');

select public.t_as('a2000000-0000-0000-0000-000000000001');
set local role authenticated;

insert into t_bag (k, v)
values ('campaign', public.create_campaign('Arcos Teste', 'dnd'));

insert into t_bag (k, v)
values (
  'enc_def',
  public.create_encounter_def('Portão', 'combat', 'dnd', 'Guarda o portão', '{}'::jsonb)
);

insert into t_bag (k, v)
values (
  'enc_def_b',
  public.create_encounter_def('Torre', 'exploration', 'dnd', null, '{}'::jsonb)
);

insert into t_bag (k, v)
values (
  'arc_def',
  public.create_arc_def('Castelo', 'dnd', 'Explorar o castelo', '{}'::jsonb)
);

select public.set_arc_def_members(
  (select (v ->> 'arc_def_id')::uuid from t_bag where k = 'arc_def'),
  array[
    (select (v ->> 'encounter_def_id')::uuid from t_bag where k = 'enc_def'),
    (select (v ->> 'encounter_def_id')::uuid from t_bag where k = 'enc_def_b')
  ]
);

select is(
  (select count(*)::integer from public.arc_def_members
    where arc_def_id = (select (v ->> 'arc_def_id')::uuid from t_bag where k = 'arc_def')),
  2,
  'arc_def has two ordered members'
);

insert into t_bag (k, v)
values (
  'shelf_fork',
  public.fork_arc_def_to_campaign(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    (select (v ->> 'arc_def_id')::uuid from t_bag where k = 'arc_def')
  )
);

select is(
  (select (v ->> 'member_count')::integer from t_bag where k = 'shelf_fork'),
  2,
  'forking an arc_def creates two shelf encounters'
);

select is(
  (select count(*)::integer from public.campaign_arcs
    where campaign_id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign')
      and deleted_at is null),
  1,
  'campaign has one shelf arc'
);

insert into t_bag (k, v)
values (
  'shelf_loose',
  public.create_campaign_encounter(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    'Encontro solto',
    'social',
    'dnd',
    'Sem arco',
    '{}'::jsonb,
    null
  )
);

select public.mark_campaign_arc_member_progress(
  (select (v ->> 'campaign_arc_id')::uuid from t_bag where k = 'shelf_fork'),
  (
    select campaign_encounter_id
      from public.campaign_arc_members
     where campaign_arc_id = (select (v ->> 'campaign_arc_id')::uuid from t_bag where k = 'shelf_fork')
     order by position
     limit 1
  ),
  'done'
);

select is(
  (
    select progress
      from public.campaign_arc_members
     where campaign_arc_id = (select (v ->> 'campaign_arc_id')::uuid from t_bag where k = 'shelf_fork')
     order by position
     limit 1
  ),
  'done',
  'guide can mark arc member progress'
);

insert into t_bag (k, v)
values (
  'forked_enc',
  public.fork_campaign_encounter(
    (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'shelf_loose')
  )
);

select isnt(
  (select v ->> 'campaign_encounter_id' from t_bag where k = 'forked_enc'),
  (select v ->> 'campaign_encounter_id' from t_bag where k = 'shelf_loose'),
  'fork_campaign_encounter creates a new shelf row'
);

insert into t_bag (k, v)
values (
  'play',
  public.open_play_session(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    'Noite 1',
    current_date
  )
);

select public.set_play_session_plan(
  (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
  jsonb_build_array(
    jsonb_build_object(
      'campaign_encounter_id',
      (select v ->> 'campaign_encounter_id' from t_bag where k = 'shelf_loose')
    ),
    jsonb_build_object(
      'campaign_encounter_id',
      (
        select campaign_encounter_id::text
          from public.campaign_arc_members
         where campaign_arc_id = (select (v ->> 'campaign_arc_id')::uuid from t_bag where k = 'shelf_fork')
         order by position
         limit 1
      ),
      'campaign_arc_id',
      (select v ->> 'campaign_arc_id' from t_bag where k = 'shelf_fork')
    )
  )
);

select is(
  (select count(*)::integer from public.play_session_plan_items
    where play_session_id = (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')),
  2,
  'session plan holds two items'
);

insert into t_bag (k, v)
values (
  'run',
  public.append_play_session_run_log(
    (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
    'Encontro solto',
    'social',
    null,
    (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'shelf_loose'),
    null
  )
);

select is(
  (select count(*)::integer from public.play_session_run_log
    where play_session_id = (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')),
  1,
  'run log accepts a played slice'
);
reset role;

-- Player can read run log but not shelf / plan.
select public.t_as('a2000000-0000-0000-0000-000000000002');
set local role authenticated;
select public.bootstrap_solo_workspace('dnd', 'Player', 'Solo', 'Solo Session');
select public.apply_game_event(
  'e2000000-0000-4000-8000-0000000000a1'::uuid,
  'CHARACTER_CREATED', 'arcs-hero',
  '{"snapshot": {"name": "Hero", "system": "dnd", "type": "player", "resources": {"hp": 10}}}'::jsonb
);
select public.join_campaign(
  (select v ->> 'invite_code' from t_bag where k = 'campaign'),
  'arcs-hero'
);

select is(
  (select count(*)::integer from public.play_session_run_log
    where campaign_id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign')),
  1,
  'a seated player can read the run log'
);
select is(
  (select count(*)::integer from public.campaign_encounters
    where campaign_id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign')),
  0,
  'a player cannot read the campaign shelf'
);
select is(
  (select count(*)::integer from public.play_session_plan_items
    where campaign_id = (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign')),
  0,
  'a player cannot read the session plan'
);
select throws_ok(
  $$select public.create_campaign_encounter(
      (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
      'Hack', 'combat', 'dnd')$$,
  '42501',
  'only a campaign guide may do this',
  'a player cannot create shelf encounters'
);
reset role;

select public.t_as('a2000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(
  (select visibility from public.encounter_defs
    where id = (select (v ->> 'encounter_def_id')::uuid from t_bag where k = 'enc_def')),
  'private',
  'new encounter_defs default to private visibility'
);
select is(
  (select origin from public.encounter_defs
    where id = (select (v ->> 'encounter_def_id')::uuid from t_bag where k = 'enc_def')),
  'user',
  'new encounter_defs default to user origin'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.create_encounter_def(text, text, text, text, jsonb)',
    'execute'
  ),
  'anon has no EXECUTE on create_encounter_def'
);
reset role;

select * from finish();
rollback;
