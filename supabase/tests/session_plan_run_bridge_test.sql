-- ============================================================================
-- pgTAP: F4 open_play_encounter shelf bridge + plan/log still work.
-- Run with: supabase test db
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, email) values
  ('a4000000-0000-0000-0000-000000000001', 'plan_owner@test.com');

insert into public.profiles (id, display_name) values
  ('a4000000-0000-0000-0000-000000000001', 'Owner');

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

select public.t_as('a4000000-0000-0000-0000-000000000001');
set local role authenticated;

insert into t_bag (k, v)
values ('campaign', public.create_campaign('Plan Bridge', 'dnd'));

insert into t_bag (k, v)
values (
  'shelf',
  public.create_campaign_encounter(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    'Gate',
    'combat',
    'dnd',
    null,
    '{}'::jsonb,
    null
  )
);

insert into t_bag (k, v)
values (
  'play',
  public.open_play_session(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    'Night one',
    current_date
  )
);

select public.set_play_session_plan(
  (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
  jsonb_build_array(
    jsonb_build_object(
      'campaign_encounter_id',
      (select v ->> 'campaign_encounter_id' from t_bag where k = 'shelf')
    )
  )
);

select is(
  (select count(*)::integer from public.play_session_plan_items
    where play_session_id = (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play')),
  1,
  'guide can set the sitting plan'
);

insert into t_bag (k, v)
values (
  'enc',
  public.open_play_encounter(
    (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
    'Gate',
    'combat',
    (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'shelf'),
    null
  )
);

select is(
  (
    select campaign_encounter_id::text from public.play_encounters
     where id = (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'enc')
  ),
  (select v ->> 'campaign_encounter_id' from t_bag where k = 'shelf'),
  'open_play_encounter stores shelf bridge'
);

select lives_ok(
  $$select public.open_play_encounter(
      (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
      'Ad hoc',
      'social'
    )$$,
  'open_play_encounter still works without shelf bridges'
);

select is(
  (
    select public.append_play_session_run_log(
      (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
      'Gate',
      'combat',
      (select (v ->> 'play_encounter_id')::uuid from t_bag where k = 'enc'),
      (select (v ->> 'campaign_encounter_id')::uuid from t_bag where k = 'shelf'),
      null
    ) ->> 'name'
  ),
  'Gate',
  'guide can append run log for a played shelf scene'
);

insert into t_bag (k, v)
values (
  'arc',
  public.create_campaign_arc(
    (select (v ->> 'campaign_id')::uuid from t_bag where k = 'campaign'),
    'Bridge arc',
    'dnd'
  )
);

select throws_ok(
  $$select public.open_play_encounter(
      (select (v ->> 'play_session_id')::uuid from t_bag where k = 'play'),
      'Bad',
      'combat',
      null,
      (select (v ->> 'campaign_arc_id')::uuid from t_bag where k = 'arc')
    )$$,
  '22023',
  'invalid input: campaign encounter required with arc',
  'arc bridge alone is rejected'
);

reset role;

select * from finish();
rollback;
