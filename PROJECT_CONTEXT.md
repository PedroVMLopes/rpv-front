# Project Context

## Overview

RPV is a platform for **creating and consuming tabletop-RPG content**. Users build characters from declarative content (classes, subclasses, races, items, …) authored as data. The engine is **system-agnostic**; D&D 5e (SRD/Open5e) is the first pluggable content set.

See [`AGENTS.md`](AGENTS.md) for non-negotiable design principles.

---

## Character build pipeline

```mermaid
flowchart TD
  formData --> readLevel[readLevelFromForm]
  readLevel --> sanitize[sanitizeSelections]
  sanitize --> collect[collectGrantSources]
  collect --> derive[deriveCharacterGrants]
  derive --> maxima[deriveResourceTotals]
  maxima --> mergeRes[mergeSessionResources]
  mergeRes --> stored[StoredCharacter]
```

1. **Form** — player create/edit pages collect race, class, subclass, level, grant picks.
2. **`readLevelFromForm`** — reads `systemData.level`, coerces, floors, clamps **1–20** (default 1).
3. **`sanitizeSelections`** — clears invalid subclass (wrong class or below `subclassLevel`), then prunes stale `grantPicks`.
4. **`collectGrantSources`** — gathers `Grant[]` blocks from race, subrace, class, subclass (when unlocked), background, **active item slugs** (`activeItemSlugs`: equipped single slots that either do not require attunement or are listed in `selections.inventory.attuned`).
5. **`deriveCharacterGrants`** — resolves grants + `grantPicks` into domain `CharacterGrant[]`.
6. **`deriveResourceTotals`** — sums `kind: "resource"` grants by `ref` into **maxima**.
7. **`mergeSessionResources`** — writes `stored.resources` as **current** values: for each derived ref except HP, `current = clamp(existing ?? max, 0, max)`. HP is synced separately via `syncResourceHpToResolvedMax`. Hit dice (`hit-dice`) are injected from `SystemRules.vitality` (level = max); rebuild preserves remaining and credits `newMax - oldMax` on level-up. Rebuild / load therefore **preserves** spent slots, rage, ki, and hit dice.
8. **`session`** — table-session currents (`concentratingOn`, `activeConditions`, `tempHp`, `deathSaves`, `metaPoints`) are **not** derived. Rebuild sanitizes and keeps them, same as notes. Short rest does **not** clear them. Long rest clears `tempHp` and `deathSaves` and recovers hit dice (half, min 1); **does not** clear `metaPoints` (e.g. Inspiration). Live stats (`getResolvedStats`) pass `ResolveContext { activeConditions }` so `duration.conditional` modifiers apply; roll riders (advantage, extra dice) are not StatKeys and stay in the dice assistant.

`getResourceMax` for class pools (ki, slots, rage) also reads `deriveResourceTotals(stored.grants)` so in-play `updateResource` clamps against the rebuilt maximum.

Starting loot from class/background grants is materialized on every build via `mergeStartingGrants` (see [Starting equipment](#starting-equipment) below).

---

## Where data lives

| Field | Location | Notes |
|-------|----------|-------|
| `level` | `systemData.level` | Not in `CharacterSelections`; always read via `readLevelFromForm` |
| Inventário (possuídos) | `selections.inventory.bag` | `{ slug, quantity }[]`; sanitizado no load/build |
| Equipamento | `selections.inventory.equipped` | `slotId → slug`; só equipado gera grants/modifiers |
| Sintonia | `selections.inventory.attuned` | `string[]` opcional (por slug, ordem de sintonia); itens com `requiresAttunement` só aplicam grants quando sintonizados; limite em `SystemRules.attunement` (D&D = 3) |
| Moeda (bolsa) | `selections.currency` | `Record<ref, amount>`; semeada uma vez na criação; a ficha edita aqui |
| Moeda concedida (preview) | `selections.grantedCurrency` | Starting wealth dos grants; rematerializada no wizard; **não** é o saldo da ficha |
| Race, class, subclass, background | `selections` | Slugs; normalized on load |
| Grant pick answers | `selections.choices.grantPicks` | Keys include feature level segment (see below) |
| Resolved abilities, spells, proficiencies | `grants[]` | Traceable via `source` |
| Aggregated totals (spell slots, rage, ki, hit dice) | `resources` | **Current** remaining; class-pool maxima come from grants. Hit-dice max = level via `vitality`. Rebuild preserves current (clamped); hit dice gain unused dice on level-up. HP is form-driven + `syncResourceHpToResolvedMax`. |
| Table session (concentration, conditions, temp HP, death saves, meta-points) | `session` | Optional. Rebuild preserves like notes. `metaPoints` holds table-awarded tokens (D&D: Inspiration 0/1). Long rest clears temp HP and death saves but **not** `metaPoints`. `schemaVersion` stays **1**. |
| Ability scores, AC, free text | `systemData` / `baseStats` | Preset-specific |

Item definitions (Open5e catalog + RPV overlays) live in `@rpv/content`; inventory **state** lives in `selections.inventory`. Item `slug` values are Open5e keys (`srd_*`) or `rpv_*`.

### Inventory contract

Full model, item behaviors, equip policy, and implementation roadmap:
[`docs/INVENTORY.md`](docs/INVENTORY.md).

Summary:

- **Possess ≠ equip ≠ use.** `bag` is ownership (weight, visibility). Only **`equipped`
  single** slots feed `collectGrantSources`, armor AC, and inventory weapon attacks.
  `equippedMulti` (e.g. `cosmetic`) is roleplay-only and does not alter stats.
- **Carried gear** (adventuring gear, tools, waterskin, …) stays in the bag — not
  equippable. **Cosmetic** items (clothes, robes) may use `equippedMulti.cosmetic`
  without mechanical effect. **Consumables** (scrolls, potions) are **used from
  the bag** via `activation` + `useEffect` (scroll MVP implemented; potions later)
  — see INVENTORY.md.
- **Equip rules** are moving to data-driven `ItemEquipPolicy` + `canEquipItem` in
  `@rpv/content` (replacing the permissive pilot rule “any item in any slot”).
- `schemaVersion` on the `StoredCharacter` root enables future migrations.
- No `startingItem`, `items[]`, or numeric `inventory` in the persisted contract — use `selections.inventory` only.

Future HTTP contract: [`docs/API_INVENTORY.md`](docs/API_INVENTORY.md) (deferred; backend out of scope for the current frontend pilot).

---

## Level progression

Classes define optional **`featuresByLevel`** in [`*.dnd.ts`](packages/content/src/curation/classGrants.dnd.ts). [`resolveLevelFeatures`](packages/content/src/grant/levelFeatures.ts) accumulates all blocks where `feature.level <= characterLevel`.

### Creation UX

**Current implementation:** dynamic wizard via [`resolveCreationSteps`](apps/web/lib/character/creationSteps/resolveCreationSteps.ts) — selection cards (race/subrace/class/subclass/background), per-level progression, spell grids, abilities before finalize, and rich starting equipment (`ItemChoiceGrid` + exclusive branch cards). Spec and residual work: [`docs/CHARACTER_CREATION.md`](docs/CHARACTER_CREATION.md).

- Free step navigation; save allowed with incomplete picks (invalid picks still block save).
- Pending decisions deep-link with `?step=` and optional `?focus=` (grant pick key) for scroll/highlight.
- On the **Class** step, level is set via **`CharacterLevelSelector`**: **Lv 1**, **Lv 2**, **Lv 3**, or **Custom** (numeric 1–20). Only `level` is persisted.
- Class grants and pickers use `getClassGrantSourcesForLevel(class, level)` for the selected level.
- **Ability scores:** L1 defaults to **Standard Array**; Lv > 1 defaults to **Manual** with a migration hint (valid score = **Total**). Distributable racial ASI (+2/+1) is picked on the abilities step.
- Creating at **level N** walks dedicated sub-steps for L1–N (within the creation progression cap); remaining higher-level picks can be completed later via **level-up** (`?mode=level-up&from=N` → `resolveLevelUpSteps`).

### Grant pick keys

Format: `{sourceType}:{sourceId}:{levelSegment}:{grantType}:{grantIndex}:{slot}`

- `levelSegment` is `"base"` for class/race base grants, or the feature level (e.g. `"3"`) for level-gated blocks.
- Example: `class:fighter:base:skill_proficiency:3:0`, `class:fighter:3:skill_proficiency:0:0`.

Stale keys are dropped automatically when race, class, subclass, or level changes.

Exclusive starting-wealth branches use:
`{sourceType}:{sourceId}:{levelSegment}:exclusive:{exclusiveGroup}` → branch id.

---

## Subclass rules

- **`subclassLevel`** on `ClassEntry` (default **3** for pilot classes) — minimum level for subclass grants to apply.
- **Below unlock:** subclass ignored in pipeline, select disabled in UI, value cleared when level drops.
- **At or above unlock:** subclass **required** for save validation when a class is selected.

Subclasses use **namespaced slugs** (`fighter-champion`, `wizard-evocation`) and live in [`subclassGrants.dnd.ts`](packages/content/src/curation/subclassGrants.dnd.ts).

---

## Resources

Resources (spell slots, rage uses, ki points) are **declarative deltas** per level:

```ts
{ grantType: "resource", choose: 0, ref: "spell-slots-1", amount: 2 }
```

Multiple grants with the same `ref` are **summed** at build time. Convention: kebab-case refs (`spell-slots-1`, `rage-uses`, `ki-points`, `pact-slots`).

Optional resource metadata on the grant (copied to `CharacterGrant.resource`):

- `recoverOn` — `"short_rest"` | `"long_rest"` (sheet rest actions restore matching pools; omitted refs are left alone)
- `display` — `"slots"` | `"counter"` (pact and similar pools use `slots` without the `spell-slots-N` prefix)
- `slotLevel` — slot level for pact-style pools (may rise independently of `amount`)

`spell-slots-N` still means wizard-style slots in the UI. Warlock uses `ref: "pact-slots"` with `display: "slots"`.

### UI

- **`deriveResourcesFromForm`** — live preview from form data (no persist).
- **`ClassResourcesField`** — create/edit form preview.
- **`DerivedResourcesDisplay`** — spell slots + class resources on the form and character card.
- **Labels** — `classResources.refs.{ref}` in [`apps/web/messages/*.json`](apps/web/messages/en.json); unknown refs fall back to a humanized slug.

HP is class formula + resolved Constitution (race/item/class ability grants, equipped only) plus equipped `hitPoints` `stat_modifier`s. Bag items do not change HP. During play, current uses live in `stored.resources` and survive rebuilds via `mergeSessionResources`. Short/long rest (`applyRest`) restores pools by `recoverOn` and sets HP to resolved max on a long rest.

### Spellcasting modes

`ClassEntry.spellcastingMode` plus optional `preparedQuota` (`level-plus-mod` default when `spellcastingAbility` is set; `half-level-plus-mod` for half-casters):

| Mode | Prepare pool | Castable on the sheet |
|------|----------------|------------------------|
| `known` / `pact` / omitted | — | all spell grants |
| `spellbook` | known leveled grants | cantrips + `preparedSpells` |
| `prepared-list` | class list up to current max slot + fixed (`choose: 0`) spells | cantrips + prepared + domain/fixed grants |

Cleric is the prepared-list pilot. Warlock is the pact pilot (`pact-slots`, L1–3). Fighter ASI is an `ability_score` `choose` grant at class levels 4/8/12/16/19 (creation wizard still caps at level 3).

### Unarmored AC

`grantType: "armor_class_formula"` (`amount` base + `options` of `{ optionType: "stat", ref }`) is **not** a `CharacterGrant`. `computeEquippedArmorClass` uses it when no body armor is worn; shields still add. Barbarian L1: `10 + DEX + CON`; monk L1: `10 + DEX + WIS`. Equipped armor without the matching `armor_proficiency` keeps the AC number and shows a warning.

---

## Starting equipment

Class and background grants can declare starting gear and currency via `inventory_item`, `inventory_bundle`, and `currency` grant types. Resolution helpers live in `@rpv/content`; the web pipeline materializes them on every `buildStoredCharacter` / `rebuildStoredCharacter` pass.

| Grant type | Role |
|------------|------|
| `inventory_item` | Fixed or chosen items → `selections.inventory.bag` |
| `inventory_bundle` | Labeled multi-item option within a choice grant |
| `currency` | Starting wealth → `grantedCurrency` (preview) and, on first create, seed of `selections.currency` |
| `exclusiveGroup` / `exclusiveBranch` | Mutually exclusive branches (e.g. equipment vs gold) |

Grants in an `exclusiveGroup` materialize only when the player picks a branch. Background grants without `exclusiveGroup` always apply.

**Provenance:** granted bag stacks may carry `ItemStack.provenance` =
`grant:{sourceType}:{sourceId}:{grantIndex}`.

**Creation UI:** `StartingEquipmentField` — exclusive branch cards, `ItemChoiceGrid` for inventory/bundles, currency `<select>` when needed, bag/currency preview. Validated via `choiceValidation` and `startingEquipmentValidation`.

**Web helpers:** [`materializeInventoryGrants.ts`](apps/web/lib/character/materializeInventoryGrants.ts), [`materializeCurrencyGrants.ts`](apps/web/lib/character/materializeCurrencyGrants.ts), [`exclusiveGroups.ts`](packages/content/src/grant/exclusiveGroups.ts).

SRD starting gear uses **multiple separate `choose: 1` grants** (armor, weapons, pack), not one multi-pick grant.

**Limitation:** if a granted item is equipped and the background changes, the equipped slot is **not** auto-cleared (equipped has no provenance).

---

## Content authoring

Detailed checklists for new classes, subclasses, items, and grant patterns live in:

- [`packages/content/AGENTS.md`](packages/content/AGENTS.md) — item authoring, starting equipment grants, pilot patterns
- [`packages/domain/AGENTS.md`](packages/domain/AGENTS.md) — engine boundaries

When adding content, run `npm run test:packages` and `npm test -w rpv-front`.

---

## Pilot content (L1–L5)

Phase A table set (creation wizard walks features through
`CREATION_PROGRESSION_CAP = 5`):

| Class | Resources | Subclass |
|-------|-----------|----------|
| Rogue | Sneak Attack; 1/3 caster slots via AT | `rogue-arcane-trickster` |
| Cleric | Spell slots L1–5; `prepared-list` | `cleric-trickery` (also `cleric-life`) |
| Paladin | Half-caster slots; `lay-on-hands`; channel | `paladin-oath-of-vengeance` |
| Wizard | Spell slots + spellbook | `wizard-illusion` (also `wizard-evocation`) |
| Druid | Full caster slots; `wild-shape` | `druid-circle-of-the-moon` |
| Monk | `ki-points` | `monk-open-hand` |

Also kept for regression: Fighter (`fighter-champion`), Barbarian (`barbarian-berserker`), Warlock (`warlock-fiend`).

**Races:** `dwarf`, `elf`, `half-elf`, `human`, `tiefling`, `halfling` (Open5e fixtures + `raceGrants.dnd.ts` overlays).

**Spells:** SRD Open5e lists for wizard/cleric/paladin/druid through slot level 3
(`npm run refresh:spells -w @rpv/content` → `build:catalog`).

**Items (D&D):** Open5e v2 SRD 2014 catalog in `catalog.json` plus RPV overlays in
[`itemOverlays.dnd.ts`](packages/content/src/curation/itemOverlays.dnd.ts)
(`rpv_*` magic/fixtures). Refresh with `npm run refresh:items -w @rpv/content`.

Full SRD class/background/item catalogs are future work (Supabase-backed content).

---

## Known limitations

- **Catalog spells:** SRD lists for wizard/cleric/paladin/druid through 3rd level, plus forced includes (`hellish-rebuke`, `hunters-mark`, `branding-smite`).
- **Multiclass:** out of scope.
- **Feat catalog:** `listFeats` / `getFeat` exist on the repository but return empty until SRD feats are authored.
- **Variant Human** (feat vs ASI): not implemented (standard Human only).
- **Legacy characters:** `normalizeStoredCharacter` coerces slugs, clears invalid subclass, backfills `schemaVersion` and `selections.inventory`, and strips legacy inventory keys from `systemData`.

### ContentRepository

Read-only content access is abstracted in `@rpv/content` (`ContentRepository`,
`StaticContentRepository`, `getContentRepository`). The web app uses
`apps/web/lib/content/contentRepository.ts` (`contentRepo(system)`). Lookups
(slots, natural weapons, system combat grants, packs, race `levelGrants`,
classes, items, conditions) go through the repository — not raw `dnd*` maps. The API is
**synchronous**; remote I/O is still deferred (P3). A future
`SupabaseContentRepository` will store the same `ClassEntry` / `ItemEntry` /
catalog JSON shapes; grant resolution stays in `@rpv/content` grant helpers.

---

## Offline-First Persistence & Cloud Sync (P0)

The web app is **local-first**: the device is the source of truth for play, and
the cloud is an optional sync target. Everything below is system-agnostic (slugs
and refs are opaque); D&D only appears as curated content.

**Local store (Dexie / IndexedDB, `apps/web/lib/localDb`)**

- One database per namespace: `rpv-local-v1:guest` for anonymous use and
  `rpv-local-v1:<userId>` once signed in. Signing out never deletes the user DB.
- Normalized tables: `characters`, `inventories`, `sessionStates`, `resources`,
  `conditions`, `notes` (authored build data + live play state only — derived
  `modifiers` / `grants` / maxima are recomputed on hydration through
  `loadStoredCharacter`), plus `localEvents`, `rollLogs`, `outbox` and `syncMeta`
  (device id, pull watermarks, default campaign/session, `legacyMigratedAt`).
- `dehydrateStoredCharacter` / `hydrateStoredCharacter` map `StoredCharacter` ⇄
  rows losslessly (language, 0 HP, unseeded currency).
- `requestPersistentBrowserStorage()` asks once per session for persistent
  storage (called on `addCharacter`, `updateCharacter` and after a legacy import).

**Events (`apps/web/lib/sync/events`)**

- Every mutation is a `GameEvent` (20 types: vitality, resources, rests,
  conditions, inventory, currency, notes, lifecycle, `UNDO_APPLIED`).
  `projectGameEvent` is the pure reducer; `commitLocalGameEvent` writes the state
  tables + event log + outbox in **one** Dexie transaction (the outbox is skipped
  in `guest`).
- `rebasePendingEvents` replays unsynced events over a fresher server snapshot.
- **Undo**: `buildUndoEvent` / `findNextUndoableEvent` revert the last undoable
  event via its `inversePatch`; lifecycle events (`CHARACTER_CREATED`,
  `CHARACTER_BUILD_UPDATED`, `CHARACTER_DELETED`) are barriers. The player-sheet
  header exposes an Undo button and `describeUndoEvent` produces the localized
  toast (names resolved through `contentRepo(system)` / `formatResourceRefLabel`).
- `RollLogEntry`: immutable roll facts, stored locally (last 50) and pushed to
  `roll_log`; never replayed into character state.

**Sync (`apps/web/lib/sync/engine`, `apps/web/lib/supabase`)**

- `SyncEngine`: single-flight push (strict FIFO outbox, backoff, conflict copies
  for notes) and pull with watermarks, plus rebase. All I/O goes through
  `SyncRemoteTransport`; `createSupabaseSyncTransport` is the Supabase adapter.
- Supabase: Auth (e-mail/password) → `useAuthStore` switches runtime between the
  guest and `<userId>` namespaces; RLS on every table; `apply_game_event` RPC
  (server-side projection, idempotent on event id); `bootstrap_solo_workspace`
  RPC creates the solo campaign/session; Realtime (`postgres_changes` + presence)
  only emits "pull now" hints. Setup and verification: `docs/SUPABASE_SETUP.md`.
- `useSyncStatusStore` feeds `SyncStatusBadge` (navbar + player sheet): guest,
  offline, error/retry, syncing, synced and an amber conflict dialog comparing the
  local note draft with the server version (the draft is kept as a private copy).

**Legacy migration & guest adoption (`apps/web/lib/sync/migration`)**

- `migrateLegacyLocalStorage(db)` imports the pre-Dexie `character-storage`
  payload (Zustand envelope, `{ characters }` or raw array) into the guest DB in
  one transaction. Guarded by `syncMeta.legacyMigratedAt` (+ a `localStorage`
  marker); tolerant of corrupt JSON and invalid entries; it **never deletes or
  overwrites `character-storage`** (rollback safety).
- `adoptGuestCharactersOnSignIn(...)` runs the legacy migration first, then
  re-creates each guest character in the user DB (`CHARACTER_CREATED` +
  outbox, then guest roll logs) in a user-DB transaction, and only afterwards
  clears the adopted rows from the guest DB (`guestDb.syncMeta` is kept so the
  legacy import never runs twice). Wired by default through
  `useAuthStore` (`authHooks.ts`); adoption waits for a solo workspace (cached or
  fresh) so queued events always carry a campaign/session.

---

## Testing

```bash
npm test              # packages (domain + content) + web
npm run test:packages # packages only
npm run test:web      # apps/web only
```

Web tests are the primary integration coverage for the character pipeline.

---

## Next steps

- **Inventory** — equip policy, Posses / Equipamento / Cosmético, add-item picker,
  consumable **Use** (scroll, heal potions, antitoxin/flasks), slot **swap**, and
  charged pilots (`rpv_wand-of-magic-missiles`, `rpv_staff-of-healing`) and
  **attunement** (slug-level, grants-only gate, limit via `SystemRules`) are in place.
  Remaining: per-instance attunement, more charged items.
  Roadmap: [docs/INVENTORY.md](docs/INVENTORY.md).
- **Session UX (Phase B)** — SRD conditions + exhaustion tracker, display-only
  resistances/immunities. Exhaustion has no auto rules yet.
- Extend class progression beyond L5 toward L20; expand feats / Variant Human.
- Optional creation polish: rich currency choices; rich UI for skills/languages (see CHARACTER_CREATION residual).
- **Offline-first + Supabase (P0)** — Etapas 0–6 are implemented (local Dexie store,
  events/undo, `SyncEngine`, Auth/RLS/RPC/Realtime, legacy backfill + guest adoption,
  minimal sync badge/Undo UI). Hosted schema for roster + play table + arcs/shelf
  has been pushed (`npx supabase db push --remote`). Remaining: richer conflict
  resolution beyond note copies, and moving community content into Supabase
  (`SupabaseContentRepository`).
- **Playable campaign roster + play table** — a non-solo campaign is a stable
  roster: the owner creates it, players join with one character of their own
  through a revocable invite (`/join/<code>`), and the opened sheet is owner,
  guide (hit points and conditions only), or read-only. The solo workspace
  stays. Linking a character does not change `characters.campaign_id`. Play
  sittings, encounters, combatants, turn order, and a roll feed are in place
  on the live table (Realtime). Co-GM: the owner may promote seats to `gm`;
  owner or any `gm` seat may run the play table. Combat encounters default to
  hidden combatant HP/notes for non-guides; the guide types initiative and can
  apply turn order from it. A sitting may have **multiple open encounters**
  (party split); the table UI focuses one at a time. A character may sit in
  **at most one open encounter**; guides move seats between opens via
  `move_encounter_participant`.
  Content prep (shipped): private **encounter_defs** / **arc_defs** (personal
  **Library** at `/encounters`, with fork onto a campaign shelf), campaign
  **shelf** UI, and a **session queue** (plan items + “run” / “create and run”)
  on the open sitting; closing a bridged scene appends the member-visible
  **run log**. Shelf/plan remain guide-only; community publish/explore UI is
  not wired yet (`visibility` / `origin` reserved). Guides can apply party
  rest from the table, see seat presence / connection status, refresh the
  snapshot, confirm destructive actions, restore soft-removed combatants, and
  reopen a closed sitting (without auto-reopening scenes) or a closed scene on
  an open sitting. See `docs/SUPABASE_SETUP.md` for migration inventory.
