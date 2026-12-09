-- ============================================================================
-- pgTAP: F5 library def update / soft-delete RPCs.
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, email) values
  ('a5000000-0000-0000-0000-000000000001', 'lib_owner@test.com'),
  ('a5000000-0000-0000-0000-000000000002', 'lib_other@test.com');

insert into public.profiles (id, display_name) values
  ('a5000000-0000-0000-0000-000000000001', 'Owner'),
  ('a5000000-0000-0000-0000-000000000002', 'Other');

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

select public.t_as('a5000000-0000-0000-0000-000000000001');
set local role authenticated;

insert into t_bag (k, v)
values (
  'enc',
  public.create_encounter_def('Gate', 'combat', 'dnd', 'before', '{}'::jsonb)
);

insert into t_bag (k, v)
values (
  'arc',
  public.create_arc_def('Act I', 'dnd', null, '{}'::jsonb)
);

select is(
  (
    select public.update_encounter_def(
      (select (v ->> 'encounter_def_id')::uuid from t_bag where k = 'enc'),
      'North Gate',
      'social',
      'after'
    ) ->> 'name'
  ),
  'North Gate',
  'owner can rename encounter_def'
);

select is(
  (
    select public.update_arc_def(
      (select (v ->> 'arc_def_id')::uuid from t_bag where k = 'arc'),
      'Act One',
      'harbor'
    ) ->> 'name'
  ),
  'Act One',
  'owner can rename arc_def'
);

select is(
  (
    select public.soft_delete_encounter_def(
      (select (v ->> 'encounter_def_id')::uuid from t_bag where k = 'enc')
    ) ->> 'deleted'
  ),
  'true',
  'owner can soft-delete encounter_def'
);

select is(
  (
    select public.soft_delete_arc_def(
      (select (v ->> 'arc_def_id')::uuid from t_bag where k = 'arc')
    ) ->> 'deleted'
  ),
  'true',
  'owner can soft-delete arc_def'
);

reset role;

select public.t_as('a5000000-0000-0000-0000-000000000001');
set local role authenticated;
insert into t_bag (k, v)
values (
  'enc3',
  public.create_encounter_def('Private', 'combat', 'dnd', null, '{}'::jsonb)
);
reset role;

select public.t_as('a5000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$select public.update_encounter_def(
      (select (v ->> 'encounter_def_id')::uuid from t_bag where k = 'enc3'),
      'Stolen',
      'combat',
      null
    )$$,
  '42501',
  'only the owner may edit this encounter',
  'non-owner cannot update encounter_def'
);
reset role;

select * from finish();
rollback;
