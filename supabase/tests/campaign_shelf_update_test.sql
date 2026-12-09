-- ============================================================================
-- pgTAP: F3 shelf update RPCs (rename/edit).
-- Run with: supabase test db
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (id, email) values
  ('a3000000-0000-0000-0000-000000000001', 'shelf_owner@test.com'),
  ('a3000000-0000-0000-0000-000000000002', 'shelf_player@test.com');

insert into public.profiles (id, display_name) values
  ('a3000000-0000-0000-0000-000000000001', 'Owner'),
  ('a3000000-0000-0000-0000-000000000002', 'Player');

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

select public.t_as('a3000000-0000-0000-0000-000000000001');
set local role authenticated;

insert into t_bag (k, v)
values ('campaign', public.create_campaign('Shelf Edit', 'dnd'));

insert into t_bag (k, v)
values (
  'enc',
  public.create_campaign_encounter(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    'Gate',
    'combat',
    'dnd',
    'before',
    '{}'::jsonb,
    null
  )
);

insert into t_bag (k, v)
values (
  'arc',
  public.create_campaign_arc(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    'Act I',
    'dnd',
    null,
    '{}'::jsonb,
    null
  )
);

select is(
  (
    select public.update_campaign_encounter(
      (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'enc'),
      'North Gate',
      'social',
      'after'
    ) ->> 'name'
  ),
  'North Gate',
  'guide can rename shelf encounter'
);

select is(
  (
    select kind from public.campaign_encounters
     where id = (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'enc')
  ),
  'social',
  'guide can change shelf encounter kind'
);

select is(
  (
    select summary from public.campaign_encounters
     where id = (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'enc')
  ),
  'after',
  'guide can edit shelf encounter summary'
);

select is(
  (
    select public.update_campaign_arc(
      (select (v ->> 'campaign_arc_id')::uuid from t_bag where k = 'arc'),
      'Act One',
      'harbor'
    ) ->> 'name'
  ),
  'Act One',
  'guide can rename shelf arc'
);

reset role;

select public.t_as('a3000000-0000-0000-0000-000000000002');
set local role authenticated;
select public.bootstrap_solo_workspace('dnd', 'Player', 'Solo', 'Solo Session');
select public.apply_game_event(
  'e3000000-0000-4000-8000-0000000000a1'::uuid,
  'CHARACTER_CREATED', 'shelf-hero',
  '{"snapshot": {"name": "Hero", "system": "dnd", "type": "player", "resources": {"hp": 10}}}'::jsonb
);
select public.join_campaign(
  (select v ->> 'invite_code' from t_bag where k = 'campaign'),
  'shelf-hero'
);

select throws_ok(
  $$select public.update_campaign_encounter(
      (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'enc'),
      'Nope',
      'combat',
      null
    )$$,
  '42501',
  'only a campaign guide may do this',
  'player cannot update shelf encounter'
);

select throws_ok(
  $$select public.update_campaign_arc(
      (select (v ->> 'campaign_arc_id')::uuid from t_bag where k = 'arc'),
      'Nope',
      null
    )$$,
  '42501',
  'only a campaign guide may do this',
  'player cannot update shelf arc'
);
reset role;

select * from finish();
rollback;
