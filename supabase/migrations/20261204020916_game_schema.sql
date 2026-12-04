-- ============================================================================
-- P0 Etapa 1 / Migration 1: game schema (characters, session state,
-- inventory, resources, conditions, notes, game_events, roll_log)
--
-- Design notes (system-agnostic, per AGENTS.md):
--   * No RPG rules live here: no class/race/spell/item catalogs, no
--     system constants (max exhaustion, inspiration caps, ...). `system_key`
--     and every slug (`resource_ref`, `condition_slug`, ...) are opaque.
--   * Derived data (modifiers, grants, resource maxima) is NEVER stored.
--     Only authored build data (`base_stats`, `selections`, `system_data`)
--     and live play state (hp, resources, conditions, ...) are persisted.
--   * `characters.id` / `character_notes.id` are `text`: legacy
--     localStorage ids may be arbitrary non-UUID strings. `game_events.id`
--     and `roll_log.id` are client-generated UUIDs (idempotency keys).
--   * `game_events` / `roll_log` carry a global `seq` identity used as the
--     sync watermark (`seq` is `unique`, which already creates its index).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- characters: authored build data. Inventory and currency live in
-- `character_inventory` (they are stripped from `selections`).
-- ---------------------------------------------------------------------------
create table public.characters (
  id             text primary key default gen_random_uuid()::text,
  owner_id       uuid not null references public.profiles (id) on delete cascade,
  campaign_id    uuid references public.campaigns (id) on delete set null,
  schema_version integer not null default 1,
  character_type text not null default 'player',
  system_key     text not null,
  language       text not null default 'en',
  name           text not null,
  base_stats     jsonb not null default '{}'::jsonb,
  selections     jsonb not null default '{}'::jsonb,
  system_data    jsonb not null default '{}'::jsonb,
  version        integer not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  constraint characters_id_valid
    check (char_length(trim(id)) > 0 and char_length(id) <= 128),
  constraint characters_schema_version_valid check (schema_version >= 1),
  constraint characters_type_valid
    check (character_type in ('player', 'enemy', 'npc')),
  constraint characters_system_key_not_blank
    check (char_length(trim(system_key)) > 0),
  constraint characters_language_not_blank
    check (char_length(trim(language)) > 0),
  constraint characters_name_not_blank check (char_length(trim(name)) > 0),
  constraint characters_base_stats_object
    check (jsonb_typeof(base_stats) = 'object'),
  constraint characters_selections_object
    check (jsonb_typeof(selections) = 'object'),
  constraint characters_system_data_object
    check (jsonb_typeof(system_data) = 'object'),
  constraint characters_version_valid check (version >= 1)
);

comment on table public.characters is
  'Authored character build (base_stats, selections without inventory/currency, system_data). Derived modifiers/grants/maxima are never stored.';

create index characters_owner_idx on public.characters (owner_id);
create index characters_campaign_idx on public.characters (campaign_id);
create index characters_owner_active_idx
  on public.characters (owner_id, updated_at desc)
  where deleted_at is null;

create trigger characters_set_updated_at
  before update on public.characters
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- session_members.character_id (deferred from the initial migration).
-- ---------------------------------------------------------------------------
alter table public.session_members
  add column character_id text references public.characters (id) on delete set null;

create index session_members_character_idx
  on public.session_members (character_id);

-- ---------------------------------------------------------------------------
-- character_inventory: 1:1 with characters.
-- `currency` null = unseeded wallet (client `undefined`); '{}' = empty wallet.
-- ---------------------------------------------------------------------------
create table public.character_inventory (
  character_id   text primary key references public.characters (id) on delete cascade,
  bag            jsonb not null default '[]'::jsonb,
  equipped       jsonb not null default '{}'::jsonb,
  equipped_multi jsonb not null default '{}'::jsonb,
  attuned        jsonb not null default '[]'::jsonb,
  currency       jsonb,
  version        integer not null default 1,
  updated_at     timestamptz not null default now(),
  constraint character_inventory_bag_array check (jsonb_typeof(bag) = 'array'),
  constraint character_inventory_equipped_object
    check (jsonb_typeof(equipped) = 'object'),
  constraint character_inventory_equipped_multi_object
    check (jsonb_typeof(equipped_multi) = 'object'),
  constraint character_inventory_attuned_array
    check (jsonb_typeof(attuned) = 'array'),
  constraint character_inventory_currency_object
    check (currency is null or jsonb_typeof(currency) = 'object'),
  constraint character_inventory_version_valid check (version >= 1)
);

comment on table public.character_inventory is
  'Inventory state (bag/equipped/attuned) and wallet. currency NULL = never seeded; {} = empty wallet.';

create trigger character_inventory_set_updated_at
  before update on public.character_inventory
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- character_session_state: live play state, 1:1 with characters.
-- `last_seq` is the highest game_events.seq applied to this character.
-- ---------------------------------------------------------------------------
create table public.character_session_state (
  character_id     text primary key references public.characters (id) on delete cascade,
  session_id       uuid references public.sessions (id) on delete set null,
  hp               integer not null default 0,
  temp_hp          integer not null default 0,
  exhaustion       integer not null default 0,
  concentrating_on jsonb,
  death_saves      jsonb,
  meta_points      jsonb not null default '{}'::jsonb,
  version          integer not null default 1,
  last_seq         bigint not null default 0,
  updated_at       timestamptz not null default now(),
  constraint character_session_state_hp_valid check (hp >= 0),
  constraint character_session_state_temp_hp_valid check (temp_hp >= 0),
  constraint character_session_state_exhaustion_valid check (exhaustion >= 0),
  constraint character_session_state_concentrating_object
    check (concentrating_on is null or jsonb_typeof(concentrating_on) = 'object'),
  constraint character_session_state_death_saves_object
    check (death_saves is null or jsonb_typeof(death_saves) = 'object'),
  constraint character_session_state_meta_points_object
    check (jsonb_typeof(meta_points) = 'object'),
  constraint character_session_state_version_valid check (version >= 1),
  constraint character_session_state_last_seq_valid check (last_seq >= 0)
);

comment on table public.character_session_state is
  'Live play currents (hp, temp hp, exhaustion, concentration, death saves, meta points). Maxima are derived client-side and never stored.';

create index character_session_state_session_idx
  on public.character_session_state (session_id);

create trigger character_session_state_set_updated_at
  before update on public.character_session_state
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- character_resources: current value of each opaque resource pool
-- (HP lives in character_session_state.hp, hence resource_ref <> 'hp').
-- ---------------------------------------------------------------------------
create table public.character_resources (
  character_id  text not null references public.characters (id) on delete cascade,
  resource_ref  text not null,
  current_value integer not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (character_id, resource_ref),
  constraint character_resources_ref_valid
    check (char_length(trim(resource_ref)) > 0 and resource_ref <> 'hp'),
  constraint character_resources_value_valid check (current_value >= 0)
);

comment on table public.character_resources is
  'Current value per opaque resource ref (non-HP). Maxima are derived from grants client-side.';

create trigger character_resources_set_updated_at
  before update on public.character_resources
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- character_conditions: active condition slugs (opaque).
-- ---------------------------------------------------------------------------
create table public.character_conditions (
  character_id   text not null references public.characters (id) on delete cascade,
  condition_slug text not null,
  applied_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  primary key (character_id, condition_slug),
  constraint character_conditions_slug_not_blank
    check (char_length(trim(condition_slug)) > 0)
);

create index character_conditions_applied_by_idx
  on public.character_conditions (applied_by);

-- ---------------------------------------------------------------------------
-- character_notes: table notes with visibility (private / party / gm).
-- `version` powers optimistic concurrency in apply_game_event.
-- ---------------------------------------------------------------------------
create table public.character_notes (
  character_id text not null references public.characters (id) on delete cascade,
  id           text not null default gen_random_uuid()::text,
  author_id    uuid not null references public.profiles (id) on delete cascade,
  body         text not null,
  visibility   text not null default 'private',
  color        text,
  version      integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  primary key (character_id, id),
  constraint character_notes_id_valid
    check (char_length(trim(id)) > 0 and char_length(id) <= 128),
  constraint character_notes_body_not_blank check (char_length(trim(body)) > 0),
  constraint character_notes_visibility_valid
    check (visibility in ('private', 'party', 'gm')),
  constraint character_notes_color_valid
    check (color is null or char_length(trim(color)) > 0),
  constraint character_notes_version_valid check (version >= 1)
);

create index character_notes_author_idx on public.character_notes (author_id);

create trigger character_notes_set_updated_at
  before update on public.character_notes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- game_events: append-only event log. `id` is the client UUID
-- (idempotency key); `seq` is the server watermark. Writes only happen
-- through public.apply_game_event (see the RLS/RPC migration).
-- ---------------------------------------------------------------------------
create table public.game_events (
  seq               bigint generated always as identity not null unique,
  id                uuid primary key,
  campaign_id       uuid references public.campaigns (id) on delete set null,
  session_id        uuid references public.sessions (id) on delete set null,
  character_id      text not null references public.characters (id) on delete cascade,
  actor_id          uuid not null references public.profiles (id) on delete cascade,
  device_id         text not null,
  event_type        text not null,
  payload           jsonb not null default '{}'::jsonb,
  inverse_patch     jsonb,
  base_version      integer not null default 0,
  client_created_at timestamptz not null,
  server_created_at timestamptz not null default now(),
  constraint game_events_device_id_not_blank
    check (char_length(trim(device_id)) > 0),
  constraint game_events_event_type_valid
    check (event_type in (
      'VITALITY_DAMAGE',
      'VITALITY_HEAL',
      'TEMP_HP_SET',
      'DEATH_SAVE_SET',
      'HIT_DIE_SPENT',
      'RESOURCE_DELTA',
      'REST_APPLIED',
      'CONDITION_ADDED',
      'CONDITION_REMOVED',
      'EXHAUSTION_SET',
      'CONCENTRATION_SET',
      'META_POINT_SET',
      'INVENTORY_UPDATED',
      'CURRENCY_SET',
      'NOTE_UPSERTED',
      'NOTE_DELETED',
      'CHARACTER_CREATED',
      'CHARACTER_BUILD_UPDATED',
      'CHARACTER_DELETED',
      'UNDO_APPLIED'
    )),
  constraint game_events_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint game_events_inverse_patch_object
    check (inverse_patch is null or jsonb_typeof(inverse_patch) = 'object'),
  constraint game_events_base_version_valid check (base_version >= 0)
);

comment on table public.game_events is
  'Append-only game event log. Writes only via apply_game_event; seq is the sync watermark.';

create index game_events_campaign_seq_idx on public.game_events (campaign_id, seq);
create index game_events_session_seq_idx on public.game_events (session_id, seq);
create index game_events_character_seq_idx on public.game_events (character_id, seq);
create index game_events_actor_idx on public.game_events (actor_id);

-- ---------------------------------------------------------------------------
-- roll_log: immutable facts ("someone rolled X"); never replayed into
-- character state.
-- ---------------------------------------------------------------------------
create table public.roll_log (
  seq               bigint generated always as identity not null unique,
  id                uuid primary key,
  campaign_id       uuid references public.campaigns (id) on delete set null,
  session_id        uuid references public.sessions (id) on delete set null,
  character_id      text references public.characters (id) on delete set null,
  actor_id          uuid not null references public.profiles (id) on delete cascade,
  device_id         text not null default '',
  roll_kind         text not null,
  label             text not null default '',
  payload           jsonb not null default '{}'::jsonb,
  rolled_offline    boolean not null default false,
  visibility        text not null default 'party',
  client_created_at timestamptz not null,
  server_created_at timestamptz not null default now(),
  constraint roll_log_roll_kind_valid
    check (roll_kind in (
      'check', 'save', 'attack', 'damage', 'heal',
      'initiative', 'death_save', 'hit_die', 'custom'
    )),
  constraint roll_log_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint roll_log_visibility_valid
    check (visibility in ('private', 'party', 'gm'))
);

comment on table public.roll_log is
  'Immutable roll history with visibility (private / party / gm). Direct INSERT by the actor; no update/delete.';

create index roll_log_campaign_seq_idx on public.roll_log (campaign_id, seq);
create index roll_log_session_seq_idx on public.roll_log (session_id, seq);
create index roll_log_character_seq_idx on public.roll_log (character_id, seq);
create index roll_log_actor_idx on public.roll_log (actor_id);
