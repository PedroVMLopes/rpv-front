-- ============================================================================
-- pgTAP: reopen session/encounter + restore combatant.
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email) values
  ('e2000000-0000-0000-0000-000000000001', 'reopen_owner@test.com');

insert into public.profiles (id, display_name) values
  ('e2000000-0000-0000-0000-000000000001', 'Owner');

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

select has_function(
  'public',
  'restore_encounter_combatant',
  array['uuid'],
  'restore_encounter_combatant exists'
);
select has_function(
  'public',
  'reopen_play_encounter',
  array['uuid'],
  'reopen_play_encounter exists'
);
select has_function(
  'public',
  'reopen_play_session',
  array['uuid'],
  'reopen_play_session exists'
);

select public.t_as('e2000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.bootstrap_solo_workspace('dnd', 'Owner', 'Solo', 'Solo Session');

insert into t_bag (k, v)
values ('created', public.create_campaign('Reopen Camp', 'dnd'));

insert into t_bag (k, v)
values (
  'play',
  public.open_play_session(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'created'),
    'Night one',
    current_date
  )
);

insert into t_bag (k, v)
values (
  'encounter',
  public.open_play_encounter(
    (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
    'Gate',
    'combat'
  )
);

insert into t_bag (k, v)
values (
  'foe',
  public.add_encounter_combatant(
    (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter'),
    'Goblin',
    7,
    null
  )
);

select public.remove_encounter_combatant(
  (select (v ->> 'combatant_id')::uuid from t_bag where k = 'foe')
);

insert into t_bag (k, v)
values (
  'restored',
  public.restore_encounter_combatant(
    (select (v ->> 'combatant_id')::uuid from t_bag where k = 'foe')
  )
);

select is(
  (select v ->> 'status' from t_bag where k = 'restored'),
  'up',
  'restore_encounter_combatant returns up'
);

select public.close_play_encounter(
  (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
);

insert into t_bag (k, v)
values (
  'reopened_enc',
  public.reopen_play_encounter(
    (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')
  )
);

select is(
  (select v ->> 'status' from t_bag where k = 'reopened_enc'),
  'open',
  'reopen_play_encounter returns open'
);

select public.close_play_session(
  (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
);

insert into t_bag (k, v)
values (
  'reopened_sess',
  public.reopen_play_session(
    (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')
  )
);

select is(
  (select v ->> 'status' from t_bag where k = 'reopened_sess'),
  'open',
  'reopen_play_session returns open'
);

select is(
  (select status from public.play_encounters
    where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'encounter')),
  'closed',
  'reopening a sitting does not reopen its encounters'
);

select * from finish();
rollback;
