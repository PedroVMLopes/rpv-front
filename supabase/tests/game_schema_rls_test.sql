-- ============================================================================
-- pgTAP tests for P0 Etapa 1: game schema, apply_game_event RPC and RLS.
-- Run with: supabase test db  (requires the local Docker stack).
--
-- Cast: gm (campaign owner + gm member), player_a (owns the characters),
-- player_b (party member of the same session), outsider (no membership).
-- Setup rows are inserted as `postgres`; assertions switch to a signed-in
-- role exactly like a real request. Denied writes are asserted with
-- throws_ok / DO blocks; state is verified as `postgres` (reset role).
-- ============================================================================

begin;
create extension if not exists pgtap with schema extensions;
select plan(215);

-- ---------------------------------------------------------------------------
-- Setup
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'gm@test.com'),
  ('a0000000-0000-0000-0000-000000000002', 'player_a@test.com'),
  ('a0000000-0000-0000-0000-000000000003', 'player_b@test.com'),
  ('a0000000-0000-0000-0000-000000000004', 'outsider@test.com');

insert into public.profiles (id, display_name) values
  ('a0000000-0000-0000-0000-000000000001', 'GM'),
  ('a0000000-0000-0000-0000-000000000002', 'Player A'),
  ('a0000000-0000-0000-0000-000000000003', 'Player B'),
  ('a0000000-0000-0000-0000-000000000004', 'Outsider');

insert into public.campaigns (id, name, owner_id, system_key) values
  ('c0000000-0000-0000-0000-000000000001', 'Game Campaign',
   'a0000000-0000-0000-0000-000000000001', 'testsys');

insert into public.sessions (id, campaign_id, name, status) values
  ('d0000000-0000-0000-0000-000000000001',
   'c0000000-0000-0000-0000-000000000001', 'Session 1', 'active');

insert into public.session_members (session_id, user_id, role) values
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'gm'),
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'player'),
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 'player');

-- Test helpers (live in the rolled-back transaction only).
create function public.t_eid(n integer) returns uuid
language sql immutable as
$$ select ('e0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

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

create function public.t_ev(
  n integer, p_type text, p_char text, p_payload jsonb,
  p_inverse jsonb default null
) returns jsonb
language sql as
$$
  select public.apply_game_event(
    public.t_eid(n), p_type, p_char, p_payload,
    'c0000000-0000-0000-0000-000000000001'::uuid,
    'd0000000-0000-0000-0000-000000000001'::uuid,
    'device-1', 0, now(), p_inverse
  )
$$;

create function public.t_state(p_char text) returns jsonb
language sql as
$$
  select jsonb_build_object(
    'hp', hp, 'temp', temp_hp, 'exh', exhaustion,
    'conc', concentrating_on, 'ds', death_saves, 'meta', meta_points
  )
  from public.character_session_state where character_id = p_char
$$;

create function public.t_res(p_char text, p_ref text) returns integer
language sql as
$$ select current_value from public.character_resources
   where character_id = p_char and resource_ref = p_ref $$;

create function public.t_conds(p_char text) returns text[]
language sql as
$$ select coalesce(array_agg(condition_slug order by condition_slug), '{}')
   from public.character_conditions where character_id = p_char $$;

create temp table t_marks (n integer);
grant all on t_marks to public;

-- ===========================================================================
-- 1. Schema shape
-- ===========================================================================
select has_table('public', 'characters', 'characters exists');
select has_table('public', 'game_events', 'game_events exists');
select has_table('public', 'roll_log', 'roll_log exists');
select col_type_is('public', 'characters', 'id', 'text', 'characters.id is text');
select col_type_is('public', 'character_notes', 'id', 'text', 'character_notes.id is text');
select col_type_is('public', 'game_events', 'id', 'uuid', 'game_events.id is uuid');
select col_type_is('public', 'roll_log', 'id', 'uuid', 'roll_log.id is uuid');
select has_column('public', 'session_members', 'character_id', 'session_members.character_id added');
select is(
  (select count(*)::integer from pg_indexes
    where schemaname = 'public' and tablename = 'game_events'
      and indexdef ~ '\(seq\)$'),
  1,
  'game_events has exactly one index on (seq) (the unique constraint)'
);

-- ===========================================================================
-- 2. CHARACTER_CREATED (legacy non-UUID ids, snapshot split, idempotency)
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');

select is(
  (public.t_ev(1, 'CHARACTER_CREATED', 'char-legacy-a', $j${
    "system": "testsys", "characterType": "player", "locale": "pt-BR", "formData": {},
    "snapshot": {
      "id": "ignored", "schemaVersion": 1, "type": "player", "system": "testsys",
      "language": "pt-BR", "name": "Legacy A",
      "baseStats": {"str": 10},
      "modifiers": [{"derived": true}], "grants": [{"derived": true}],
      "selections": {
        "race": "r1", "choices": {},
        "grantedCurrency": {"gold": 5},
        "inventory": {
          "bag": [
            {"slug": "rope", "quantity": 1},
            {"slug": "wand", "quantity": 1, "instanceId": "w1", "charges": {"current": 1, "max": 7}}
          ],
          "equipped": {"head": "hat"}, "equippedMulti": {}, "attuned": ["wand"]
        },
        "currency": {"gold": 10}
      },
      "resources": {"hp": 20, "slots-1": 2, "hit-dice": 3},
      "systemData": {"level": 3, "ac": 15, "preset": "free text"},
      "notes": [
        {"id": "note-1", "body": "private body", "visibility": "private", "createdAt": "x", "updatedAt": "x"},
        {"id": "note-party", "body": "party body", "visibility": "party", "createdAt": "x", "updatedAt": "x"}
      ],
      "session": {
        "tempHp": 4, "exhaustion": 1, "activeConditions": ["poisoned"],
        "concentratingOn": {"slug": "focus"}, "deathSaves": {"successes": 1, "failures": 0},
        "metaPoints": {"luck": 2}
      }
    }
  }$j$))->>'status',
  'applied',
  'CHARACTER_CREATED with legacy id char-legacy-a is applied'
);

reset role;
select is(
  (select jsonb_build_object(
     'owner', owner_id, 'campaign', campaign_id, 'system', system_key,
     'lang', language, 'name', name, 'type', character_type, 'version', version,
     'base', base_stats, 'data', system_data)
   from public.characters where id = 'char-legacy-a'),
  jsonb_build_object(
    'owner', 'a0000000-0000-0000-0000-000000000002'::uuid,
    'campaign', 'c0000000-0000-0000-0000-000000000001'::uuid,
    'system', 'testsys', 'lang', 'pt-BR', 'name', 'Legacy A', 'type', 'player',
    'version', 1, 'base', '{"str": 10}'::jsonb,
    'data', '{"level": 3, "ac": 15, "preset": "free text"}'::jsonb),
  'character row stores owner, campaign, system, base_stats and system_data'
);
select is(
  (select selections from public.characters where id = 'char-legacy-a'),
  '{"race": "r1", "choices": {}, "grantedCurrency": {"gold": 5}}'::jsonb,
  'selections are stored WITHOUT inventory and currency'
);
select is(
  (select jsonb_build_object('bag', bag, 'equipped', equipped, 'attuned', attuned, 'currency', currency)
   from public.character_inventory where character_id = 'char-legacy-a'),
  jsonb_build_object(
    'bag', '[{"slug": "rope", "quantity": 1}, {"slug": "wand", "quantity": 1, "instanceId": "w1", "charges": {"current": 1, "max": 7}}]'::jsonb,
    'equipped', '{"head": "hat"}'::jsonb, 'attuned', '["wand"]'::jsonb,
    'currency', '{"gold": 10}'::jsonb),
  'inventory + object currency round-trip'
);
select is(
  public.t_state('char-legacy-a'),
  '{"hp": 20, "temp": 4, "exh": 1, "conc": {"slug": "focus"}, "ds": {"successes": 1, "failures": 0}, "meta": {"luck": 2}}'::jsonb,
  'session state seeded from snapshot.session / resources.hp'
);
select is(
  (select jsonb_object_agg(resource_ref, current_value) from public.character_resources
    where character_id = 'char-legacy-a'),
  '{"slots-1": 2, "hit-dice": 3}'::jsonb,
  'non-HP resources seeded (HP lives in session state)'
);
select is(public.t_conds('char-legacy-a'), array['poisoned'], 'active conditions seeded');
select is(
  (select jsonb_object_agg(id, jsonb_build_array(visibility, author_id))
     from public.character_notes where character_id = 'char-legacy-a'),
  jsonb_build_object(
    'note-1', jsonb_build_array('private', 'a0000000-0000-0000-0000-000000000002'::uuid),
    'note-party', jsonb_build_array('party', 'a0000000-0000-0000-0000-000000000002'::uuid)),
  'snapshot notes seeded with legacy ids, authored by the creator'
);
select is(
  (select payload #> '{snapshot,notes}' from public.game_events where id = public.t_eid(1)),
  '[{"id": "note-party", "body": "party body", "visibility": "party", "createdAt": "x", "updatedAt": "x"}]'::jsonb,
  'stored CHARACTER_CREATED payload keeps only party notes'
);
select is(
  (select last_seq from public.character_session_state where character_id = 'char-legacy-a'),
  (select seq from public.game_events where id = public.t_eid(1)),
  'last_seq tracks the created event seq'
);

-- Idempotent duplicate, duplicate character id.
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');

select is(
  (public.t_ev(1, 'CHARACTER_CREATED', 'char-legacy-a', '{"snapshot": {"name": "x", "system": "testsys"}}'::jsonb))->>'status',
  'duplicate',
  'replaying the same p_id returns status duplicate'
);
select throws_ok(
  $$select public.t_ev(2, 'CHARACTER_CREATED', 'char-legacy-a',
      '{"snapshot": {"name": "x", "system": "testsys"}}'::jsonb)$$,
  '23505', null,
  'creating an existing character id is rejected with 23505'
);
select throws_ok(
  $$select public.t_ev(2, 'CHARACTER_CREATED', 'char-no-snapshot', '{}'::jsonb)$$,
  '22023', null,
  'CHARACTER_CREATED without snapshot is invalid input'
);
select throws_ok(
  $$select public.t_ev(2, 'NOT_AN_EVENT', 'char-legacy-a', '{}'::jsonb)$$,
  '22023', null,
  'unknown event type is invalid input'
);

-- UUID-style character with an unseeded (undefined) wallet.
select is(
  (public.t_ev(3, 'CHARACTER_CREATED', 'f0000000-0000-0000-0000-000000000001', $j${
    "snapshot": {"name": "Uuid Char", "system": "testsys", "type": "player",
      "selections": {"inventory": {"bag": [], "equipped": {}, "equippedMulti": {}}},
      "resources": {"hp": 7}, "systemData": {}}
  }$j$))->>'status',
  'applied',
  'CHARACTER_CREATED with a UUID-style character id'
);
reset role;
select is(
  (select currency from public.character_inventory
    where character_id = 'f0000000-0000-0000-0000-000000000001'),
  null::jsonb,
  'undefined wallet is stored as NULL currency'
);
select is(
  (select hp from public.character_session_state
    where character_id = 'f0000000-0000-0000-0000-000000000001'),
  7,
  'UUID character HP seeded'
);

-- ===========================================================================
-- 3. Vitality events
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');

select is((public.t_ev(10, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 6}'))->>'status', 'applied', 'damage applied');
reset role;
select is(public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh',
  '{"hp": 18, "temp": 0, "ds": {"successes": 1, "failures": 0}}'::jsonb,
  'damage absorbs temp HP first (4) then HP (2)');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(11, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 100}');
reset role;
select is((public.t_state('char-legacy-a')->>'hp')::integer, 0, 'damage floors HP at 0');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(12, 'VITALITY_HEAL', 'char-legacy-a', '{"amount": 5, "maxHpCap": 20}');
reset role;
select is(public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' - 'temp',
  '{"hp": 5, "ds": null}'::jsonb,
  'heal from 0 HP revives and clears death saves');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(13, 'VITALITY_HEAL', 'char-legacy-a', '{"amount": 100, "maxHpCap": 12}');
reset role;
select is((public.t_state('char-legacy-a')->>'hp')::integer, 12, 'heal clamps to maxHpCap');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(14, 'VITALITY_HEAL', 'char-legacy-a', '{"amount": 5, "maxHpCap": 8}');
reset role;
select is((public.t_state('char-legacy-a')->>'hp')::integer, 12, 'heal never lowers HP when the cap is below current HP');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(15, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "set", "deathSaves": {"successes": 1, "failures": 1}}');
select public.t_ev(16, 'VITALITY_HEAL', 'char-legacy-a', '{"amount": 1, "maxHpCap": 20, "clearDeathSavesWhenPositive": true}');
reset role;
select is(public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' - 'temp',
  '{"hp": 13, "ds": null}'::jsonb,
  'clearDeathSavesWhenPositive clears death saves on a positive-HP heal');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(17, 'TEMP_HP_SET', 'char-legacy-a', '{"value": 7.9}');
reset role;
select is((public.t_state('char-legacy-a')->>'temp')::integer, 7, 'TEMP_HP_SET floors the value');
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(18, 'TEMP_HP_SET', 'char-legacy-a', '{"value": -3}');
reset role;
select is((public.t_state('char-legacy-a')->>'temp')::integer, 0, 'TEMP_HP_SET never goes negative');

-- Death saves: set + outcome.
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(19, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 100}');
select public.t_ev(20, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "set", "deathSaves": {"successes": 2, "failures": 1}}');
reset role;
select is(public.t_state('char-legacy-a')->'ds', '{"successes": 2, "failures": 1}'::jsonb, 'DEATH_SAVE_SET mode=set stores pips');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(21, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "outcome", "outcome": "failure"}');
reset role;
select is(public.t_state('char-legacy-a')->'ds', '{"successes": 2, "failures": 2}'::jsonb, 'outcome=failure adds one failure');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(22, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "outcome", "outcome": "critical_failure"}');
reset role;
select is(public.t_state('char-legacy-a')->'ds', '{"successes": 2, "failures": 3}'::jsonb, 'outcome=critical_failure adds two failures (capped)');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(23, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "outcome", "outcome": "success"}');
reset role;
select is(public.t_state('char-legacy-a')->'ds', '{"successes": 2, "failures": 3}'::jsonb, 'outcome on a dead character is a no-op');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(24, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "set", "deathSaves": {"successes": 0, "failures": 1}}');
select public.t_ev(25, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "outcome", "outcome": "success"}');
reset role;
select is(public.t_state('char-legacy-a')->'ds', '{"successes": 1, "failures": 1}'::jsonb, 'outcome=success adds one success');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(26, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "outcome", "outcome": "critical_success"}');
reset role;
select is(public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' - 'temp',
  '{"hp": 1, "ds": null}'::jsonb,
  'outcome=critical_success heals 1 and clears death saves');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(27, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "outcome", "outcome": "failure"}');
reset role;
select is(public.t_state('char-legacy-a')->'ds', 'null'::jsonb, 'outcome while not dying is a no-op');

-- Hit dice.
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(28, 'HIT_DIE_SPENT', 'char-legacy-a', '{"dieRoll": 4, "maxHpCap": 10}');
reset role;
select is(
  jsonb_build_array((public.t_state('char-legacy-a')->>'hp')::integer, public.t_res('char-legacy-a', 'hit-dice')),
  '[5, 2]'::jsonb,
  'HIT_DIE_SPENT (default ref hit-dice) heals dieRoll and spends one die'
);

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(29, 'HIT_DIE_SPENT', 'char-legacy-a', '{"dieRoll": 1, "healAmount": 20, "maxHpCap": 10}');
reset role;
select is(
  jsonb_build_array((public.t_state('char-legacy-a')->>'hp')::integer, public.t_res('char-legacy-a', 'hit-dice')),
  '[10, 1]'::jsonb,
  'HIT_DIE_SPENT uses healAmount capped by maxHpCap'
);

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(30, 'HIT_DIE_SPENT', 'char-legacy-a', '{"dieRoll": 1, "healAmount": 1, "maxHpCap": 10}');
select public.t_ev(31, 'HIT_DIE_SPENT', 'char-legacy-a', '{"dieRoll": 1, "healAmount": 1, "maxHpCap": 10, "hitDiceRef": "hit-dice"}');
reset role;
select is(
  jsonb_build_array((public.t_state('char-legacy-a')->>'hp')::integer, public.t_res('char-legacy-a', 'hit-dice')),
  '[10, 0]'::jsonb,
  'HIT_DIE_SPENT with no dice left changes nothing'
);

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(32, 'RESOURCE_DELTA', 'char-legacy-a', '{"ref": "hit-dice", "delta": 2}');
select public.t_ev(33, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 100}');
select public.t_ev(34, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "set", "deathSaves": {"successes": 1, "failures": 2}}');
select public.t_ev(35, 'HIT_DIE_SPENT', 'char-legacy-a', '{"dieRoll": 2, "healAmount": 3, "maxHpCap": 10}');
reset role;
select is(
  public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' - 'temp' || jsonb_build_object('dice', public.t_res('char-legacy-a', 'hit-dice')),
  '{"hp": 3, "ds": null, "dice": 1}'::jsonb,
  'HIT_DIE_SPENT reviving from 0 HP clears death saves'
);

-- ===========================================================================
-- 4. Resources
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(40, 'RESOURCE_DELTA', 'char-legacy-a', '{"ref": "slots-1", "delta": -5}');
reset role;
select is(public.t_res('char-legacy-a', 'slots-1'), 0, 'RESOURCE_DELTA floors at 0');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(41, 'RESOURCE_DELTA', 'char-legacy-a', '{"ref": "slots-1", "delta": 10, "maxCap": 4}');
reset role;
select is(public.t_res('char-legacy-a', 'slots-1'), 4, 'RESOURCE_DELTA clamps to maxCap');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(42, 'RESOURCE_DELTA', 'char-legacy-a', '{"ref": "rage", "delta": 3}');
reset role;
select is(public.t_res('char-legacy-a', 'rage'), 3, 'RESOURCE_DELTA creates unseen refs without a cap');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(43, 'RESOURCE_DELTA', 'char-legacy-a', '{"ref": "hp", "delta": -100}');
reset role;
select is((public.t_state('char-legacy-a')->>'hp')::integer, 0, 'RESOURCE_DELTA ref=hp routes to session-state hp (floor 0)');
select is(
  (select count(*)::integer from public.character_resources where character_id = 'char-legacy-a' and resource_ref = 'hp'),
  0, 'no hp row ever lands in character_resources');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(44, 'RESOURCE_DELTA', 'char-legacy-a', '{"ref": "hp", "delta": 50, "maxCap": 30}');
reset role;
select is((public.t_state('char-legacy-a')->>'hp')::integer, 30, 'RESOURCE_DELTA ref=hp clamps to maxCap');

-- ===========================================================================
-- 5. Rests (+ undo of a rest including per-instance item charges)
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(50, 'TEMP_HP_SET', 'char-legacy-a', '{"value": 5}');
select public.t_ev(51, 'DEATH_SAVE_SET', 'char-legacy-a', '{"mode": "set", "deathSaves": {"successes": 1, "failures": 0}}');
select public.t_ev(52, 'REST_APPLIED', 'char-legacy-a', $j${
  "kind": "short_rest", "resourceTargets": {"rage": 1}
}$j$);
reset role;
select is(
  public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' || jsonb_build_object('rage', public.t_res('char-legacy-a', 'rage')),
  '{"hp": 30, "temp": 5, "ds": {"successes": 1, "failures": 0}, "rage": 1}'::jsonb,
  'short rest applies targets and keeps temp HP / death saves by default'
);

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(53, 'REST_APPLIED', 'char-legacy-a', '{"kind": "short_rest", "clearTempHp": true}');
reset role;
select is((public.t_state('char-legacy-a')->>'temp')::integer, 0, 'short rest honors explicit clearTempHp');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(54, 'TEMP_HP_SET', 'char-legacy-a', '{"value": 5}');
select is(
  (public.t_ev(55, 'REST_APPLIED', 'char-legacy-a', $j${
    "kind": "long_rest",
    "resourceTargets": {"slots-1": 9, "hp": 25},
    "hpTarget": 27,
    "rechargedInventory": {
      "bag": [{"slug": "rope", "quantity": 1},
              {"slug": "wand", "quantity": 1, "instanceId": "w1", "charges": {"current": 7, "max": 7}}],
      "equipped": {}, "equippedMulti": {}
    }
  }$j$, '{"kind": "rest", "resources": {"slots-1": 4, "hp": 30}, "tempHp": 5, "deathSaves": {"successes": 1, "failures": 0}, "itemCharges": {"w1": 1}}'::jsonb))->>'status',
  'applied',
  'long rest applied'
);
reset role;
select is(
  public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' || jsonb_build_object('slots', public.t_res('char-legacy-a', 'slots-1')),
  '{"hp": 27, "temp": 0, "ds": null, "slots": 9}'::jsonb,
  'long rest: resource targets (incl. hp routing), hpTarget override, default clearTempHp/clearDeathSaves'
);
select is(
  (select jsonb_build_object('wand', bag -> 1 -> 'charges', 'equipped', equipped, 'currency', currency)
     from public.character_inventory where character_id = 'char-legacy-a'),
  '{"wand": {"current": 7, "max": 7}, "equipped": {"head": "hat"}, "currency": {"gold": 10}}'::jsonb,
  'long rest recharges item charges while preserving equipment and currency'
);

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(56, 'UNDO_APPLIED', 'char-legacy-a', $j${
  "targetEventId": "x", "targetEventType": "REST_APPLIED",
  "inversePatch": {"kind": "rest", "resources": {"slots-1": 4, "hp": 30}, "tempHp": 5,
                   "deathSaves": {"successes": 1, "failures": 0}, "itemCharges": {"w1": 1}}
}$j$);
reset role;
select is(
  public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' || jsonb_build_object('slots', public.t_res('char-legacy-a', 'slots-1')),
  '{"hp": 30, "temp": 5, "ds": {"successes": 1, "failures": 0}, "slots": 4}'::jsonb,
  'UNDO rest restores resources (incl. hp), temp HP and death saves'
);
select is(
  (select bag -> 1 -> 'charges' from public.character_inventory where character_id = 'char-legacy-a'),
  '{"current": 1, "max": 7}'::jsonb,
  'UNDO rest restores per-instance itemCharges'
);

-- ===========================================================================
-- 6. Conditions, exhaustion, concentration, meta points
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(60, 'CONDITION_ADDED', 'char-legacy-a', '{"slug": "prone"}');
select public.t_ev(61, 'CONDITION_ADDED', 'char-legacy-a', '{"slug": "prone"}');
reset role;
select is(public.t_conds('char-legacy-a'), array['poisoned', 'prone'], 'CONDITION_ADDED is idempotent');
select is(
  (select applied_by from public.character_conditions
    where character_id = 'char-legacy-a' and condition_slug = 'prone'),
  'a0000000-0000-0000-0000-000000000002'::uuid,
  'applied_by records the actor'
);

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(62, 'CONDITION_REMOVED', 'char-legacy-a', '{"slug": "poisoned"}');
reset role;
select is(public.t_conds('char-legacy-a'), array['prone'], 'CONDITION_REMOVED deletes the row');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(63, 'EXHAUSTION_SET', 'char-legacy-a', '{"level": 9}');
reset role;
select is((public.t_state('char-legacy-a')->>'exh')::integer, 9, 'EXHAUSTION_SET has no upper cap (9 > 6)');
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(64, 'EXHAUSTION_SET', 'char-legacy-a', '{"level": -2}');
reset role;
select is((public.t_state('char-legacy-a')->>'exh')::integer, 0, 'EXHAUSTION_SET floors at 0');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(65, 'CONCENTRATION_SET', 'char-legacy-a', '{"concentration": {"slug": "haste", "slotLevel": 3}}');
reset role;
select is(public.t_state('char-legacy-a')->'conc', '{"slug": "haste", "slotLevel": 3}'::jsonb, 'CONCENTRATION_SET stores the object');
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(66, 'CONCENTRATION_SET', 'char-legacy-a', '{"concentration": null}');
reset role;
select is(public.t_state('char-legacy-a')->'conc', 'null'::jsonb, 'CONCENTRATION_SET null clears');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(67, 'META_POINT_SET', 'char-legacy-a', '{"ref": "luck", "value": 5}');
reset role;
select is(public.t_state('char-legacy-a')->'meta', '{"luck": 5}'::jsonb, 'META_POINT_SET stores any positive value (no cap)');
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(68, 'META_POINT_SET', 'char-legacy-a', '{"ref": "luck", "value": 0}');
reset role;
select is(public.t_state('char-legacy-a')->'meta', '{}'::jsonb, 'META_POINT_SET <= 0 removes the key');

-- ===========================================================================
-- 7. Inventory and currency
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(70, 'INVENTORY_UPDATED', 'char-legacy-a', $j${
    "action": {"type": "add_to_bag", "slug": "sword"},
    "resultingInventory": {"bag": [{"slug": "sword", "quantity": 1}], "equipped": {"main": "sword"},
                           "equippedMulti": {"cosmetic": ["cloak"]}, "attuned": []}
  }$j$))->>'version',
  '4',
  'INVENTORY_UPDATED returns the bumped inventory version'
);
reset role;
select is(
  (select jsonb_build_object('bag', bag, 'equipped', equipped, 'multi', equipped_multi, 'currency', currency)
     from public.character_inventory where character_id = 'char-legacy-a'),
  '{"bag": [{"slug": "sword", "quantity": 1}], "equipped": {"main": "sword"}, "multi": {"cosmetic": ["cloak"]}, "currency": {"gold": 10}}'::jsonb,
  'INVENTORY_UPDATED writes resultingInventory and preserves currency'
);

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(71, 'INVENTORY_UPDATED', 'char-legacy-a', $j${
  "action": {"type": "replace", "inventory": {"bag": [{"slug": "shield", "quantity": 2}],
             "equipped": {}, "equippedMulti": {}}}
}$j$);
reset role;
select is(
  (select bag from public.character_inventory where character_id = 'char-legacy-a'),
  '[{"slug": "shield", "quantity": 2}]'::jsonb,
  'INVENTORY_UPDATED falls back to action.inventory for replace'
);
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select throws_ok(
  $$select public.t_ev(72, 'INVENTORY_UPDATED', 'char-legacy-a', '{"action": {"type": "add_to_bag", "slug": "x"}}'::jsonb)$$,
  '22023', null,
  'INVENTORY_UPDATED without a derivable inventory is invalid input'
);

select public.t_ev(73, 'CURRENCY_SET', 'char-legacy-a', '{"mode": "set", "ref": "Gold ", "amount": 50.9}');
reset role;
select is((select currency from public.character_inventory where character_id = 'char-legacy-a'),
  '{"gold": 50}'::jsonb, 'CURRENCY_SET set floors and canonicalizes the ref');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(74, 'CURRENCY_SET', 'char-legacy-a', '{"mode": "adjust", "ref": "gold", "delta": -100}');
select public.t_ev(75, 'CURRENCY_SET', 'char-legacy-a', '{"mode": "adjust", "ref": "silver", "delta": 7.5}');
reset role;
select is((select currency from public.character_inventory where character_id = 'char-legacy-a'),
  '{"gold": 0, "silver": 7}'::jsonb, 'CURRENCY_SET adjust floors at 0');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(76, 'CURRENCY_SET', 'char-legacy-a', '{"mode": "replace", "currency": {"copper": 3}}');
reset role;
select is((select currency from public.character_inventory where character_id = 'char-legacy-a'),
  '{"copper": 3}'::jsonb, 'CURRENCY_SET replace with an object');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(77, 'CURRENCY_SET', 'char-legacy-a', '{"mode": "replace", "currency": null}');
reset role;
select is((select currency from public.character_inventory where character_id = 'char-legacy-a'),
  null::jsonb, 'CURRENCY_SET replace with undefined stores NULL');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(78, 'CURRENCY_SET', 'char-legacy-a', '{"mode": "replace", "currency": {}}');
reset role;
select is((select currency from public.character_inventory where character_id = 'char-legacy-a'),
  '{}'::jsonb, 'empty wallet ({}) is distinct from NULL');

-- ===========================================================================
-- 8. Notes: optimistic concurrency, privacy, delete
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(80, 'NOTE_UPSERTED', 'char-legacy-a', $j${
    "note": {"id": "note-shared", "body": "v1", "visibility": "party", "color": "chart-1"},
    "color": "chart-2"
  }$j$, '{"kind": "note", "noteId": "note-shared", "previous": null}'::jsonb))->>'version',
  '1',
  'new shared note starts at version 1'
);
reset role;
select is(
  (select jsonb_build_array(author_id, color, visibility) from public.character_notes
    where character_id = 'char-legacy-a' and id = 'note-shared'),
  jsonb_build_array('a0000000-0000-0000-0000-000000000002'::uuid, 'chart-2', 'party'),
  'payload.color overrides note.color'
);

-- Owner edits the shared note (fresh baseVersion). A non-owner cannot.
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(81, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-shared", "body": "v2", "visibility": "party"}, "baseVersion": 1}'))->>'version',
  '2',
  'owner can edit a party note with the current baseVersion'
);
reset role;
select is(
  (select jsonb_build_array(author_id, body, version) from public.character_notes
    where character_id = 'char-legacy-a' and id = 'note-shared'),
  jsonb_build_array('a0000000-0000-0000-0000-000000000002'::uuid, 'v2', 2),
  'the original author is preserved when the owner updates a shared note'
);
select is(
  (select color from public.character_notes where character_id = 'char-legacy-a' and id = 'note-shared'),
  null::text,
  'omitted color replaces the note color (client replaces the whole note)'
);

-- Concurrent edit: player still on version 1 -> conflict, nothing written.
reset role;
delete from t_marks; insert into t_marks select count(*)::integer from public.game_events;
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(82, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-shared", "body": "stale player", "visibility": "party"}, "baseVersion": 1}'))->>'status',
  'conflict',
  'stale player edit of a shared note (after a GM edit) is a conflict'
);
select is(
  (public.t_ev(83, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-shared", "body": "stale player 2", "visibility": "party"}, "baseVersion": 1}'))->'conflict_row'->>'body',
  'v2',
  'conflict returns the current server row'
);
reset role;
select is((select count(*)::integer from public.game_events), (select n from t_marks),
  'conflicts insert no game_events row');
select is(
  (select jsonb_build_array(body, version) from public.character_notes
    where character_id = 'char-legacy-a' and id = 'note-shared'),
  jsonb_build_array('v2', 2),
  'conflict does not modify the note');

-- Player edits at the current version, then a stale replay conflicts.
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(84, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-shared", "body": "v3 player", "visibility": "party"}, "baseVersion": 2}'))->>'status',
  'applied',
  'player edit at the current version applies');
select is(
  (public.t_ev(85, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-shared", "body": "stale owner", "visibility": "party"}, "baseVersion": 2}'))->>'status',
  'conflict',
  'a stale owner edit on an old baseVersion is a conflict');

-- Owner's own private note: stale owner edit conflicts.
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(86, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-1", "body": "private v2", "visibility": "private"}, "baseVersion": 1}'))->>'version',
  '2', 'owner edits their private note');
select is(
  (public.t_ev(87, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-1", "body": "stale", "visibility": "private"}, "baseVersion": 1}'))->>'status',
  'conflict', 'stale owner edit of a private note is a conflict');

-- GM cannot edit or delete notes on a character they do not own.
select public.t_as('a0000000-0000-0000-0000-000000000001');
select throws_ok(
  $$select public.t_ev(88, 'NOTE_UPSERTED', 'char-legacy-a',
      '{"note": {"id": "note-1", "body": "gm hijack", "visibility": "party"}}'::jsonb)$$,
  '42501', null, 'GM cannot edit a private note via the RPC');
select throws_ok(
  $$select public.t_ev(89, 'NOTE_DELETED', 'char-legacy-a', '{"noteId": "note-1", "deletedAt": "2026-01-01T00:00:00Z"}'::jsonb)$$,
  '42501', null, 'GM cannot delete a private note via the RPC');
select throws_ok(
  $$select public.t_ev(91, 'NOTE_UPSERTED', 'char-legacy-a',
      '{"note": {"id": "note-shared", "body": "gm reply", "visibility": "party"}, "baseVersion": 3}'::jsonb)$$,
  '42501', null, 'GM cannot edit a party note');

-- GM-only note authored by the player stays the player's to edit.
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(90, 'NOTE_UPSERTED', 'char-legacy-a',
  '{"note": {"id": "note-gm", "body": "for gm eyes", "visibility": "gm"}}');
select public.t_as('a0000000-0000-0000-0000-000000000001');
select throws_ok(
  $$select public.t_ev(93, 'NOTE_UPSERTED', 'char-legacy-a',
      '{"note": {"id": "note-gm", "body": "gm reply", "visibility": "gm"}, "baseVersion": 1}'::jsonb)$$,
  '42501', null, 'GM cannot edit a gm-visibility note');

-- NOTE_DELETED.
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(92, 'NOTE_DELETED', 'char-legacy-a',
     '{"noteId": "note-shared", "deletedAt": "2026-01-01T00:00:00Z"}',
     '{"kind": "note", "noteId": "note-shared", "previous": {"id": "note-shared", "body": "v3 player", "visibility": "party", "color": "chart-3"}}'::jsonb))->>'status',
  'applied', 'NOTE_DELETED applied');
reset role;
select is(
  (select jsonb_build_array(deleted_at is not null, version) from public.character_notes
    where character_id = 'char-legacy-a' and id = 'note-shared'),
  jsonb_build_array(true, 4),
  'NOTE_DELETED soft-deletes and bumps the version');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(93, 'NOTE_UPSERTED', 'char-legacy-a',
     '{"note": {"id": "note-shared", "body": "zombie", "visibility": "party"}, "baseVersion": 4}'))->>'status',
  'conflict', 'upserting a soft-deleted note with a baseVersion conflicts');

-- ===========================================================================
-- 9. UNDO_APPLIED (vitality, session fields, inventory, currency, notes)
-- ===========================================================================
select public.t_ev(100, 'UNDO_APPLIED', 'char-legacy-a', $j${
  "targetEventId": "x", "targetEventType": "VITALITY_DAMAGE",
  "inversePatch": {"kind": "vitality", "hp": 11, "tempHp": 2,
                   "deathSaves": {"successes": 1, "failures": 1}, "resources": {"rage": 9}}
}$j$);
reset role;
select is(
  public.t_state('char-legacy-a') - 'conc' - 'meta' - 'exh' || jsonb_build_object('rage', public.t_res('char-legacy-a', 'rage')),
  '{"hp": 11, "temp": 2, "ds": {"successes": 1, "failures": 1}, "rage": 9}'::jsonb,
  'UNDO vitality restores hp, temp HP, death saves and extra resources');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(101, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "vitality", "deathSaves": null}}');
select public.t_ev(102, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "resources", "values": {"hp": 4, "slots-1": 1}}}');
select public.t_ev(103, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "session_field", "field": "exhaustion", "value": 3}}');
select public.t_ev(104, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "session_field", "field": "concentratingOn", "value": {"slug": "bless"}}}');
select public.t_ev(105, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "session_field", "field": "condition", "slug": "stunned", "wasPresent": true, "index": 0}}');
select public.t_ev(106, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "session_field", "field": "condition", "slug": "prone", "wasPresent": false}}');
select public.t_ev(107, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "meta_point", "ref": "luck", "value": 2}}');
select public.t_ev(108, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "noop"}}');
reset role;
select is(
  public.t_state('char-legacy-a') || jsonb_build_object('slots', public.t_res('char-legacy-a', 'slots-1')),
  '{"hp": 4, "temp": 2, "exh": 3, "conc": {"slug": "bless"}, "ds": null, "meta": {"luck": 2}, "slots": 1}'::jsonb,
  'UNDO resources / session_field / meta_point / noop patches');
select is(public.t_conds('char-legacy-a'), array['stunned'],
  'UNDO condition patch re-adds a removed condition and removes an added one');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(109, 'UNDO_APPLIED', 'char-legacy-a',
  '{"inversePatch": {"kind": "inventory", "inventory": {"bag": [{"slug": "old", "quantity": 1}], "equipped": {}, "equippedMulti": {}}}}');
select public.t_ev(110, 'CURRENCY_SET', 'char-legacy-a', '{"mode": "replace", "currency": {"gold": 4}}');
reset role;
select is(
  (select jsonb_build_object('bag', bag, 'currency', currency) from public.character_inventory where character_id = 'char-legacy-a'),
  '{"bag": [{"slug": "old", "quantity": 1}], "currency": {"gold": 4}}'::jsonb,
  'UNDO inventory restores the bag without touching the wallet');

-- Currency undo with walletWasUndefined (uuid char, wallet was NULL).
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(111, 'CURRENCY_SET', 'f0000000-0000-0000-0000-000000000001', '{"mode": "set", "ref": "gold", "amount": 5}');
reset role;
select is((select currency from public.character_inventory where character_id = 'f0000000-0000-0000-0000-000000000001'),
  '{"gold": 5}'::jsonb, 'set on an unseeded wallet creates it');
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(112, 'UNDO_APPLIED', 'f0000000-0000-0000-0000-000000000001',
  '{"inversePatch": {"kind": "currency", "mode": "refs", "previous": {"gold": null}, "walletWasUndefined": true}}');
reset role;
select is((select currency from public.character_inventory where character_id = 'f0000000-0000-0000-0000-000000000001'),
  null::jsonb, 'UNDO currency with walletWasUndefined restores the NULL wallet');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(113, 'CURRENCY_SET', 'f0000000-0000-0000-0000-000000000001', '{"mode": "set", "ref": "gold", "amount": 5}');
select public.t_ev(114, 'UNDO_APPLIED', 'f0000000-0000-0000-0000-000000000001',
  '{"inversePatch": {"kind": "currency", "mode": "refs", "previous": {"gold": null}}}');
reset role;
select is((select currency from public.character_inventory where character_id = 'f0000000-0000-0000-0000-000000000001'),
  '{}'::jsonb, 'UNDO currency without walletWasUndefined leaves an empty wallet');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(115, 'UNDO_APPLIED', 'f0000000-0000-0000-0000-000000000001',
  '{"inversePatch": {"kind": "currency", "mode": "replace", "previous": {"gold": 2}}}');
reset role;
select is((select currency from public.character_inventory where character_id = 'f0000000-0000-0000-0000-000000000001'),
  '{"gold": 2}'::jsonb, 'UNDO currency replace restores the previous wallet');
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(116, 'UNDO_APPLIED', 'f0000000-0000-0000-0000-000000000001',
  '{"inversePatch": {"kind": "currency", "mode": "replace"}}');
reset role;
select is((select currency from public.character_inventory where character_id = 'f0000000-0000-0000-0000-000000000001'),
  null::jsonb, 'UNDO currency replace with undefined previous restores NULL');

-- Notes: undo of a creation removes the note; undo of a delete resurrects it.
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(117, 'NOTE_UPSERTED', 'char-legacy-a',
  '{"note": {"id": "note-undo", "body": "created", "visibility": "party"}}',
  '{"kind": "note", "noteId": "note-undo", "previous": null}');
select public.t_ev(118, 'UNDO_APPLIED', 'char-legacy-a',
  '{"targetEventType": "NOTE_UPSERTED", "inversePatch": {"kind": "note", "noteId": "note-undo", "previous": null}}');
reset role;
select is(
  (select deleted_at is not null from public.character_notes where character_id = 'char-legacy-a' and id = 'note-undo'),
  true, 'UNDO of a note creation soft-deletes the note');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(119, 'UNDO_APPLIED', 'char-legacy-a', $j${
  "targetEventType": "NOTE_DELETED",
  "inversePatch": {"kind": "note", "noteId": "note-shared", "index": 0,
    "previous": {"id": "note-shared", "body": "restored body", "visibility": "party", "color": "chart-4"}}
}$j$);
reset role;
select is(
  (select jsonb_build_array(deleted_at is null, body, color, visibility) from public.character_notes
    where character_id = 'char-legacy-a' and id = 'note-shared'),
  jsonb_build_array(true, 'restored body', 'chart-4', 'party'),
  'UNDO of a note deletion resurrects the note');

set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(120, 'UNDO_APPLIED', 'char-legacy-a', $j${
  "targetEventType": "NOTE_DELETED",
  "inversePatch": {"kind": "note", "noteId": "note-brand-new",
    "previous": {"id": "note-brand-new", "body": "recreated", "visibility": "party"}}
}$j$);
select public.t_ev(123, 'UNDO_APPLIED', 'char-legacy-a', $j${
  "targetEventType": "NOTE_UPSERTED",
  "inversePatch": {"kind": "note", "noteId": "note-1",
    "previous": {"id": "note-1", "body": "private undo", "visibility": "private"}}
}$j$);
select throws_ok(
  $$select public.t_ev(121, 'UNDO_APPLIED', 'char-legacy-a', '{"inversePatch": {"kind": "bogus"}}'::jsonb)$$,
  '22023', null, 'unknown inversePatch kind is invalid input');
select public.t_as('a0000000-0000-0000-0000-000000000001');
select throws_ok(
  $$select public.t_ev(122, 'UNDO_APPLIED', 'char-legacy-a',
      '{"inversePatch": {"kind": "note", "noteId": "note-1", "previous": null}}'::jsonb)$$,
  '42501', null, 'GM cannot undo-delete a player private note');
reset role;
select is(
  (select count(*)::integer from public.character_notes where character_id = 'char-legacy-a' and id = 'note-brand-new'),
  1, 'UNDO of a delete re-creates a note that no longer exists');

-- ===========================================================================
-- 10. RLS matrix
-- ===========================================================================
-- Roll log fixtures (direct inserts by the actor).
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select lives_ok(
  $$insert into public.roll_log (id, campaign_id, session_id, character_id, actor_id, roll_kind, label, payload, visibility, client_created_at)
    values
    (public.t_eid(900), 'c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
     'char-legacy-a', 'a0000000-0000-0000-0000-000000000002', 'check', 'party roll', '{"total": 11}', 'party', now()),
    (public.t_eid(901), 'c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
     'char-legacy-a', 'a0000000-0000-0000-0000-000000000002', 'attack', 'private roll', '{"total": 12}', 'private', now()),
    (public.t_eid(902), 'c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
     'char-legacy-a', 'a0000000-0000-0000-0000-000000000002', 'save', 'gm roll', '{"total": 13}', 'gm', now())$$,
  'owner can insert own roll_log rows'
);
select throws_ok(
  $$insert into public.roll_log (id, actor_id, roll_kind, payload, client_created_at)
    values (public.t_eid(903), 'a0000000-0000-0000-0000-000000000003', 'check', '{}', now())$$,
  '42501', null, 'forged actor_id on roll_log insert is rejected');
select throws_ok(
  $$insert into public.game_events (id, character_id, actor_id, device_id, event_type, client_created_at)
    values (public.t_eid(904), 'char-legacy-a', 'a0000000-0000-0000-0000-000000000002', 'd', 'VITALITY_DAMAGE', now())$$,
  '42501', null, 'direct INSERT into game_events is rejected for authenticated');
select throws_ok(
  $$update public.game_events set payload = '{}' where id = public.t_eid(10)$$,
  '42501', null, 'direct UPDATE of game_events is rejected');

-- Owner full access.
select is((select count(*)::integer from public.characters where id = 'char-legacy-a'), 1, 'owner reads the character');
select is((select count(*)::integer from public.character_notes where character_id = 'char-legacy-a' and id in ('note-1', 'note-gm', 'note-party')), 3, 'owner reads private/gm/party notes');
select is((select count(*)::integer from public.roll_log), 3, 'owner reads all own rolls');
select is(
  (select count(*)::integer from public.game_events where character_id = 'char-legacy-a' and event_type in ('NOTE_UPSERTED', 'NOTE_DELETED')),
  7,
  'owner reads their note events');
select is(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and event_type = 'UNDO_APPLIED'
      and payload #>> '{inversePatch,noteId}' = 'note-1'),
  1, 'owner reads own private note-targeting undo');
select results_eq(
  $$update public.characters set name = 'Legacy A (renamed)' where id = 'char-legacy-a' returning name$$,
  array['Legacy A (renamed)'], 'owner can update own character');

-- GM.
select public.t_as('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::integer from public.characters where id = 'char-legacy-a'), 1, 'GM reads the character');
select is((select count(*)::integer from public.character_inventory where character_id = 'char-legacy-a'), 1, 'GM reads inventory');
select is((select count(*)::integer from public.character_session_state where character_id = 'char-legacy-a'), 1, 'GM reads session state');
select is((select count(*)::integer from public.character_resources where character_id = 'char-legacy-a'), 3, 'GM reads resources');
select is((select count(*)::integer from public.character_conditions where character_id = 'char-legacy-a'), 1, 'GM reads conditions');
select is(
  (select array_agg(id order by id) from public.character_notes where character_id = 'char-legacy-a'),
  array['note-brand-new', 'note-gm', 'note-party', 'note-shared', 'note-undo'],
  'GM reads party + gm notes but NOT the private note');
select is((select count(*)::integer from public.character_notes where id = 'note-1'), 0, 'GM cannot read the private note');
select is_empty(
  $$update public.character_notes set body = 'gm edit' where id = 'note-1' returning 1$$,
  'GM cannot edit the private note directly');
select is(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and payload #>> '{note,id}' = 'note-1'),
  0, 'GM cannot read private note events (NOTE_UPSERTED)');
select is(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and event_type = 'UNDO_APPLIED'
      and payload #>> '{inversePatch,noteId}' = 'note-1'),
  0, 'GM cannot read private note-targeting undos');
select cmp_ok(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and payload #>> '{note,id}' = 'note-gm'),
  '>', 0, 'GM reads gm-visibility note events');
select is_empty(
  $$update public.characters set name = 'Hijacked by GM' where id = 'char-legacy-a' returning 1$$,
  'GM cannot update characters directly');
select is(
  (public.t_ev(130, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 1}'))->>'status',
  'applied', 'GM can mutate the character session via apply_game_event');
select is(
  (select count(*)::integer from public.roll_log), 2,
  'GM reads party + gm rolls (not private)');
select throws_ok(
  $$select public.t_ev(131, 'CHARACTER_BUILD_UPDATED', 'char-legacy-a', '{"snapshot": {"name": "gm"}}'::jsonb)$$,
  '42501', null, 'GM cannot CHARACTER_BUILD_UPDATED');
select throws_ok(
  $$select public.t_ev(132, 'CHARACTER_DELETED', 'char-legacy-a', '{"deletedAt": "2026-01-01T00:00:00Z"}'::jsonb)$$,
  '42501', null, 'GM cannot CHARACTER_DELETED');
select throws_ok(
  $$update public.character_notes set author_id = 'a0000000-0000-0000-0000-000000000001' where id = 'note-party'$$,
  '42501', null, 'nobody can hijack authorship of a shared note');

-- Party member (player_b).
select public.t_as('a0000000-0000-0000-0000-000000000003');
select is((select count(*)::integer from public.characters where id = 'char-legacy-a'), 1, 'party member reads the character');
select is((select count(*)::integer from public.character_inventory where character_id = 'char-legacy-a'), 1, 'party member reads inventory');
select is((select count(*)::integer from public.character_session_state where character_id = 'char-legacy-a'), 1, 'party member reads session state');
select is((select count(*)::integer from public.character_resources where character_id = 'char-legacy-a'), 3, 'party member reads resources');
select is((select count(*)::integer from public.character_conditions where character_id = 'char-legacy-a'), 1, 'party member reads conditions');
select is(
  (select array_agg(id order by id) from public.character_notes where character_id = 'char-legacy-a'),
  array['note-brand-new', 'note-party', 'note-shared', 'note-undo'],
  'party member reads only party notes');
select is((select count(*)::integer from public.character_notes where id in ('note-1', 'note-gm')), 0,
  'party member cannot read private or gm notes');
select is(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and payload #>> '{note,id}' in ('note-1', 'note-gm')),
  0, 'party member cannot read private/gm note events');
select is(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and event_type = 'UNDO_APPLIED'
      and payload #>> '{inversePatch,noteId}' = 'note-1'),
  0, 'party member cannot read private note-targeting undos');
select cmp_ok(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and payload #>> '{note,id}' = 'note-shared'),
  '>', 0, 'party member reads party note events');
select cmp_ok(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and event_type = 'VITALITY_DAMAGE'),
  '>', 0, 'party member reads non-note events');
select is(
  (select count(*)::integer from public.game_events
    where character_id = 'char-legacy-a' and event_type = 'CHARACTER_CREATED'
      and payload #>> '{snapshot,notes,0,id}' = 'note-party'
      and jsonb_array_length(payload #> '{snapshot,notes}') = 1),
  1, 'CHARACTER_CREATED payload visible to the party carries no private note bodies');
select is((select count(*)::integer from public.roll_log), 1, 'party member reads only the party roll');
select throws_ok(
  $$select public.t_ev(140, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 1}'::jsonb)$$,
  '42501', null, 'party member cannot mutate another player character via RPC');
select is_empty(
  $$update public.character_session_state set hp = 999 where character_id = 'char-legacy-a' returning 1$$,
  'party member cannot mutate session state directly');
select is_empty(
  $$update public.character_inventory set bag = '[]' where character_id = 'char-legacy-a' returning 1$$,
  'party member cannot mutate inventory directly');
select throws_ok(
  $$insert into public.character_resources (character_id, resource_ref, current_value) values ('char-legacy-a', 'cheat', 99)$$,
  '42501', null, 'party member cannot insert resources');
select is_empty(
  $$delete from public.character_conditions where character_id = 'char-legacy-a' returning 1$$,
  'party member cannot delete conditions');
select throws_ok(
  $$insert into public.character_notes (character_id, id, author_id, body, visibility)
    values ('char-legacy-a', 'pb-note', 'a0000000-0000-0000-0000-000000000003', 'hi', 'party')$$,
  '42501', null, 'party member cannot add notes to another player character');
select is_empty(
  $$update public.character_notes set body = 'pb edit' where id = 'note-shared' returning 1$$,
  'party member cannot edit shared notes');
select lives_ok(
  $$insert into public.roll_log (id, campaign_id, session_id, actor_id, roll_kind, payload, visibility, client_created_at)
    values (public.t_eid(905), 'c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
            'a0000000-0000-0000-0000-000000000003', 'check', '{}', 'private', now())$$,
  'party member can insert own roll without a character');
select throws_ok(
  $$insert into public.roll_log (id, character_id, actor_id, roll_kind, payload, client_created_at)
    values (public.t_eid(906), 'char-legacy-a', 'a0000000-0000-0000-0000-000000000003', 'check', '{}', now())$$,
  '42501', null, 'party member cannot roll on behalf of another player character');

-- Outsider.
select public.t_as('a0000000-0000-0000-0000-000000000004');
select is((select count(*)::integer from public.characters), 0, 'outsider sees no characters');
select is((select count(*)::integer from public.character_inventory), 0, 'outsider sees no inventory');
select is((select count(*)::integer from public.character_session_state), 0, 'outsider sees no session state');
select is((select count(*)::integer from public.character_resources), 0, 'outsider sees no resources');
select is((select count(*)::integer from public.character_conditions), 0, 'outsider sees no conditions');
select is((select count(*)::integer from public.character_notes), 0, 'outsider sees no notes');
select is((select count(*)::integer from public.game_events), 0, 'outsider sees no events');
select is((select count(*)::integer from public.roll_log), 0, 'outsider sees no rolls');
select throws_ok(
  $$select public.t_ev(150, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 1}'::jsonb)$$,
  '42501', null, 'outsider is rejected by the RPC');
select throws_ok(
  $$select public.t_ev(1, 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 1}'::jsonb)$$,
  '42501', null, 'outsider duplicate-UUID probe is rejected (no leak of the event)');
select throws_ok(
  $$select public.apply_game_event(public.t_eid(151), 'VITALITY_DAMAGE', 'char-does-not-exist', '{"amount": 1}'::jsonb)$$,
  'P0002', null, 'missing character is P0002');
select throws_ok(
  $$insert into public.roll_log (id, character_id, actor_id, roll_kind, payload, client_created_at)
    values (public.t_eid(907), 'char-legacy-a', 'a0000000-0000-0000-0000-000000000004', 'check', '{}', now())$$,
  '42501', null, 'outsider cannot insert a roll_log row for a foreign character');
select throws_ok(
  $$insert into public.roll_log (id, campaign_id, actor_id, roll_kind, payload, client_created_at)
    values (public.t_eid(908), 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004', 'check', '{}', now())$$,
  '42501', null, 'outsider cannot insert a roll_log row for a foreign campaign');
select throws_ok(
  $$insert into public.characters (id, owner_id, system_key, name)
    values ('sneaky', 'a0000000-0000-0000-0000-000000000002', 'testsys', 'Sneaky')$$,
  '42501', null, 'cannot create a character owned by someone else');
select throws_ok(
  $$insert into public.characters (id, owner_id, campaign_id, system_key, name)
    values ('sneaky-2', 'a0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', 'testsys', 'Sneaky')$$,
  '42501', null, 'cannot create a character inside a campaign you do not belong to');
select throws_ok(
  $$select public.apply_game_event(public.t_eid(152), 'CHARACTER_CREATED', 'sneaky-3',
      '{"snapshot": {"name": "x", "system": "testsys"}}'::jsonb,
      'c0000000-0000-0000-0000-000000000001'::uuid)$$,
  '42501', null, 'cannot CHARACTER_CREATED into a campaign you do not belong to');
select lives_ok(
  $$insert into public.characters (id, owner_id, system_key, name)
    values ('outsider-direct', 'a0000000-0000-0000-0000-000000000004', 'testsys', 'Direct Insert')$$,
  'a user can directly insert their own character');

-- Roster poisoning: a campaign owner cannot attach someone else's character.
select public.t_as('a0000000-0000-0000-0000-000000000001');
select throws_ok(
  $$update public.session_members set character_id = 'outsider-direct'
    where user_id = 'a0000000-0000-0000-0000-000000000003'$$,
  '42501', null, 'campaign owner cannot attach a foreign character to a roster entry');
select throws_ok(
  $$update public.session_members set character_id = 'char-legacy-a'
    where user_id = 'a0000000-0000-0000-0000-000000000002'$$,
  '42501', null, 'campaign owner cannot attach a member''s character (only its owner links it)');
select lives_ok(
  $$insert into public.characters (id, owner_id, system_key, name)
    values ('gm-own', 'a0000000-0000-0000-0000-000000000001', 'testsys', 'GM PC')$$,
  'gm creates a character of their own');
select lives_ok(
  $$update public.session_members set character_id = 'gm-own'
    where user_id = 'a0000000-0000-0000-0000-000000000001'$$,
  'campaign owner can link their own character to their own seat');
select lives_ok(
  $$update public.session_members set character_id = null
    where user_id = 'a0000000-0000-0000-0000-000000000001'$$,
  'campaign owner can clear their own seat link');

-- Roster hijack: a party member who can read char-legacy-a makes a campaign
-- of their own and tries to seat it there to become its GM.
select public.t_as('a0000000-0000-0000-0000-000000000003');
select lives_ok(
  $$insert into public.campaigns (id, name, owner_id, system_key) values
      ('c0000000-0000-0000-0000-0000000000b1', 'Hijack',
       'a0000000-0000-0000-0000-000000000003', 'testsys')$$,
  'party member creates a campaign of their own');
select lives_ok(
  $$insert into public.sessions (id, campaign_id, name, status) values
      ('d0000000-0000-0000-0000-0000000000b1',
       'c0000000-0000-0000-0000-0000000000b1', 'Hijack', 'active')$$,
  'party member creates a session in it');
select lives_ok(
  $$insert into public.session_members (session_id, user_id, role) values
      ('d0000000-0000-0000-0000-0000000000b1', 'a0000000-0000-0000-0000-000000000003', 'gm')$$,
  'party member seats themselves as gm');
select throws_ok(
  $$insert into public.session_members (session_id, user_id, role, character_id) values
      ('d0000000-0000-0000-0000-0000000000b1', 'a0000000-0000-0000-0000-000000000002',
       'player', 'char-legacy-a')$$,
  '42501', null, 'campaign owner cannot seat another user''s character');
select throws_ok(
  $$update public.session_members
       set user_id = 'a0000000-0000-0000-0000-000000000002', character_id = 'char-legacy-a'
     where session_id = 'd0000000-0000-0000-0000-0000000000b1'$$,
  '42501', null, 'campaign owner cannot repoint a seat at another user''s character');
select is(
  public.can_mutate_character_session('char-legacy-a'),
  false,
  'party member still cannot mutate char-legacy-a');

-- ===========================================================================
-- 11. CHARACTER_BUILD_UPDATED and CHARACTER_DELETED
-- ===========================================================================
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(160, 'CHARACTER_BUILD_UPDATED', 'char-legacy-a', $j${
    "locale": "pt-BR", "formData": {},
    "snapshot": {
      "name": "Rebuilt", "schemaVersion": 1,
      "baseStats": {"str": 12},
      "selections": {"race": "r2", "choices": {},
        "inventory": {"bag": [{"slug": "bow", "quantity": 1}], "equipped": {}, "equippedMulti": {}},
        "currency": {"gold": 99}},
      "resources": {"hp": 8, "slots-1": 2},
      "systemData": {"level": 4},
      "notes": [{"id": "note-1", "body": "private body", "visibility": "private"}]
    }
  }$j$))->>'version',
  '2',
  'owner CHARACTER_BUILD_UPDATED bumps the character version'
);
reset role;
select is(
  (select jsonb_build_object('name', name, 'base', base_stats, 'sel', selections, 'data', system_data)
     from public.characters where id = 'char-legacy-a'),
  '{"name": "Rebuilt", "base": {"str": 12}, "sel": {"race": "r2", "choices": {}}, "data": {"level": 4}}'::jsonb,
  'build update rewrites build data (without inventory/currency)');
select is(
  (select jsonb_build_object('bag', bag, 'currency', currency) from public.character_inventory where character_id = 'char-legacy-a'),
  '{"bag": [{"slug": "bow", "quantity": 1}], "currency": {"gold": 99}}'::jsonb,
  'build update syncs inventory and currency');
select is(
  (select jsonb_object_agg(resource_ref, current_value) from public.character_resources where character_id = 'char-legacy-a'),
  '{"slots-1": 2}'::jsonb,
  'build update syncs resources and drops removed refs');
select is(
  public.t_state('char-legacy-a') - 'meta' - 'ds' - 'conc' - 'exh',
  '{"hp": 8, "temp": 1}'::jsonb,
  'build update syncs HP but preserves temp HP');
select is(public.t_state('char-legacy-a') -> 'exh', '3'::jsonb, 'build update preserves exhaustion');
select is(public.t_conds('char-legacy-a'), array['stunned'], 'build update preserves conditions');
select is(
  (select count(*)::integer from public.character_notes where character_id = 'char-legacy-a'),
  6, 'build update preserves notes');
select is(
  (select payload #> '{snapshot,notes}' from public.game_events where id = public.t_eid(160)),
  '[]'::jsonb,
  'stored build-update payload drops private snapshot notes');

-- Deletion + post-delete rejection (separate throwaway character).
set local role authenticated;
select public.t_as('a0000000-0000-0000-0000-000000000002');
select public.t_ev(170, 'CHARACTER_CREATED', 'char-legacy-del',
  '{"snapshot": {"name": "To Delete", "system": "testsys", "resources": {"hp": 3}}}');
select public.t_as('a0000000-0000-0000-0000-000000000001');
select throws_ok(
  $$select public.t_ev(171, 'CHARACTER_DELETED', 'char-legacy-del', '{"deletedAt": "2026-01-01T00:00:00Z"}'::jsonb)$$,
  '42501', null, 'GM cannot delete a character (owner only)');
select public.t_as('a0000000-0000-0000-0000-000000000002');
select is(
  (public.t_ev(172, 'CHARACTER_DELETED', 'char-legacy-del', '{"deletedAt": "2026-01-01T00:00:00Z", "reason": "user_delete"}'))->>'status',
  'applied', 'owner CHARACTER_DELETED applied');
select throws_ok(
  $$select public.t_ev(173, 'VITALITY_DAMAGE', 'char-legacy-del', '{"amount": 1}'::jsonb)$$,
  'P0002', null, 'events on a deleted character are rejected with P0002');
select throws_ok(
  $$select public.t_ev(174, 'CHARACTER_BUILD_UPDATED', 'char-legacy-del', '{"snapshot": {"name": "x"}}'::jsonb)$$,
  'P0002', null, 'build update on a deleted character is rejected with P0002');
select is(
  (public.t_ev(172, 'CHARACTER_DELETED', 'char-legacy-del', '{"deletedAt": "2026-01-01T00:00:00Z"}'))->>'status',
  'duplicate', 'replaying the delete event is still an idempotent duplicate');
reset role;
select is(
  (select jsonb_build_array(deleted_at is not null, version) from public.characters where id = 'char-legacy-del'),
  jsonb_build_array(true, 2),
  'CHARACTER_DELETED soft-deletes and bumps the version');

-- ===========================================================================
-- 12. Anon is completely blocked
-- ===========================================================================
set local role anon;
select throws_ok($$select count(*) from public.characters$$, '42501', null, 'anon cannot read characters');
select throws_ok($$select count(*) from public.character_inventory$$, '42501', null, 'anon cannot read inventory');
select throws_ok($$select count(*) from public.character_session_state$$, '42501', null, 'anon cannot read session state');
select throws_ok($$select count(*) from public.character_resources$$, '42501', null, 'anon cannot read resources');
select throws_ok($$select count(*) from public.character_conditions$$, '42501', null, 'anon cannot read conditions');
select throws_ok($$select count(*) from public.character_notes$$, '42501', null, 'anon cannot read notes');
select throws_ok($$select count(*) from public.game_events$$, '42501', null, 'anon cannot read game_events');
select throws_ok($$select count(*) from public.roll_log$$, '42501', null, 'anon cannot read roll_log');
select throws_ok(
  $$insert into public.roll_log (id, actor_id, roll_kind, client_created_at)
    values (public.t_eid(909), 'a0000000-0000-0000-0000-000000000002', 'check', now())$$,
  '42501', null, 'anon cannot insert into roll_log');
select throws_ok(
  $$select public.apply_game_event(public.t_eid(910), 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 1}')$$,
  '42501', null, 'anon cannot execute apply_game_event');
select throws_ok(
  $$select public.can_read_character('char-legacy-a')$$,
  '42501', null, 'anon cannot execute the RLS helpers');

reset role;
-- Without a JWT the RPC refuses to run even for the authenticated role.
set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);
select throws_ok(
  $$select public.apply_game_event(public.t_eid(911), 'VITALITY_DAMAGE', 'char-legacy-a', '{"amount": 1}')$$,
  '42501', null, 'authenticated role without a user id is rejected');

reset role;
select * from finish();
rollback;
