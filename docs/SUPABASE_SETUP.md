# Supabase — Setup (P0: Etapas -1 a 6 + play table)

Este documento acompanha o backend Supabase do RPV: schema, RLS, RPCs, Realtime,
testes pgTAP, cliente no app (`apps/web/lib/supabase/`) e exemplos de env. O app
é **offline-first**: tudo funciona sem Supabase (modo convidado); o backend é só
o alvo de sincronização quando o usuário entra numa conta
(ver *Offline-First Persistence & Cloud Sync* em `PROJECT_CONTEXT.md`).

**O que já está pronto (gerado pelo agente):**

- `supabase/config.jsonc` — gerado por `supabase init` (CLI v3.5.0, pinado em `apps/web`)
- `supabase/seed.sql` — intencionalmente vazio (sem PII no git)
- `apps/web/lib/supabase/{env,client,database.types,syncTransport,bootstrapSoloWorkspace,realtimeSession}.ts` — cliente browser com anon key + adaptador de sync
- `apps/web/.env.example` — modelo de variáveis

### Migrations (`supabase/migrations/`, aplicadas em ordem)

| # | Arquivo | O que faz |
|---|---------|-----------|
| 1 | `20261203042041_initial_schema.sql` | `profiles`, `campaigns`, `sessions`, `session_members`, índices e triggers `updated_at` |
| 2 | `20261203042042_rls_policies.sql` | RLS em todas as tabelas, grants mínimos, helpers `is_campaign_owner` / `is_campaign_member` / `is_session_member` |
| 3 | `20261204020916_game_schema.sql` | `characters`, `character_inventory`, `character_session_state`, `character_resources`, `character_conditions`, `character_notes`, `game_events`, `roll_log` |
| 4 | `20261204020918_game_rls_and_rpc.sql` | RLS de jogo, guarda de notas, RPC `apply_game_event` |
| 5 | `20261204032322_realtime_publication_and_solo_bootstrap.sql` | Realtime + `bootstrap_solo_workspace` |
| 6 | `20261205120000_campaign_roster_and_invites.sql` | Convites, RPCs de roster, limite de escrita do mestre a vitais/condições |
| 7 | `20261208120000_play_sessions.sql` | Sittings (`play_sessions`) + gate `play_require_owner` (depois virando guide) |
| 8 | `20261208120100_play_encounters.sql` | Encontros + participantes |
| 9 | `20261208120200_play_combatants.sql` | Inimigos efêmeros do encontro |
| 10 | `20261208120300_play_turns.sql` | Ordem de turnos |
| 11 | `20261208120400_play_roll_feed.sql` | Carimbo de `roll_log` na sitting/encontro |
| 12 | `20261208130000_session_members_character_consent.sql` | Consentimento: owner não senta ficha alheia via DML |
| 13 | `20261209120000_play_guide_role.sql` | `play_require_guide` + `set_campaign_member_role` (co-GM) |
| 14 | `20261209130000_play_secrets_initiative.sql` | Segredo de HP/notas + iniciativa + `list_play_encounter_combatants` + bump `play_encounters.table_rev` (Realtime sem SELECT em combatants) |
| 15 | `20261209200000_play_parallel_encounters.sql` | N encontros abertos na mesma sitting (partido); snapshot só de fichas livres; `move_encounter_participant` |
| 16 | `20261210090000_campaign_arcs_shelf.sql` | Biblioteca (`encounter_defs` / `arc_defs`), estante da campanha, fila da sessão, run log, ponte em `play_encounters` |
| 17 | `20261210120000_campaign_shelf_update_rpcs.sql` | RPCs guide para renomear/editar encontros e arcos da estante |
| 18 | `20261210140000_open_encounter_shelf_bridge.sql` | `open_play_encounter` aceita ponte opcional para estante (arco/encontro) |
| 19 | `20261210160000_library_def_update_rpcs.sql` | RPCs owner para editar/soft-delete de `encounter_defs` / `arc_defs` |
| 20 | `20261211090000_play_reopen_restore.sql` | Reabrir sessão/encontro + restaurar combatente (M3 mesa) |

### Suítes pgTAP (`supabase/tests/`)

Rodam no CI (`.github/workflows/db.yml`) em todo PR: o job sobe o stack local
(aplicando as 20 migrations do zero), roda `npx supabase test db`, confere que
`apps/web/lib/supabase/database.types.ts` não está desatualizado em relação ao
schema e executa a suíte de sync contra Auth + Postgres + RLS reais. Se o job de
tipos falhar depois de uma migration nova, regenere com
`npx supabase gen types typescript --local > apps/web/lib/supabase/database.types.ts`
(stack local rodando) e faça commit.

| Arquivo | Asserções (aprox.) |
|---------|-------------------|
| `initial_schema_rls_test.sql` | 17 |
| `game_schema_rls_test.sql` | 206 |
| `realtime_and_solo_bootstrap_test.sql` | 36 |
| `campaign_roster_test.sql` | 37 |
| `play_table_test.sql` | 52 |
| `campaign_arcs_shelf_test.sql` | 21 |
| `campaign_shelf_update_test.sql` | 6 |
| `session_plan_run_bridge_test.sql` | 5 |
| `library_def_update_test.sql` | 5 |
| `play_reopen_restore_test.sql` | 7 |

**Estado do hospedado:** as 20 migrations acima estão aplicadas no projeto
hospedado (a nº 20, `play_reopen_restore`, incluída). Confirme a qualquer
momento com `npx supabase migration list --remote`: as duas colunas devem
listar as mesmas 20 versões. Se aparecer versão só em *Remote*, não faça push
sem antes entender de onde ela veio.

**Validação ponta a ponta:** o roteiro de smoke com 2 a 3 contas fica em
[`PLAY_TABLE_SMOKE.md`](PLAY_TABLE_SMOKE.md), com o resultado de cada rodada
registrado ao final daquele arquivo.

**Referência de configuração inicial (ações manuais — só você pode fazer):**

---

## A. Criar o projeto hospedado (5 min)

1. Acesse [supabase.com](https://supabase.com) e crie uma conta.
2. Crie um projeto: nome (ex.: `rpv`), região (escolha a mais próxima de você), senha do banco (**guarde bem — ela é pedida no `link`/`push`**).
3. Anote o **Project ref** (aparece na URL do dashboard: `supabase.com/dashboard/project/<ref>`).

## B. Subir o Docker (pré-requisito do stack local)

O stack local (`supabase start`) roda em containers. Verifique:

```bash
docker info
```

## C. Link + push remoto (etapa 1 da mesa jogável)

Quando puder no computador:

```bash
npx supabase login
npx supabase link --project-ref <ref>
npx supabase db push --remote
npx supabase migration list --remote
```

Isso aplica **todas** as migrations acima (roster + play + co-GM + secrets + arcs/shelf F1–F5). O push hospedado dessas migrations já foi feito; novos deploys só precisam de `db push` se aparecer migration nova (polish F6 não adiciona SQL).

Smoke rápido após push: criar campanha → convite → abrir sitting → encontro; na estante criar/renomear arco/encontro; na sessão aberta enfileirar da estante / “create and run”; na biblioteca (`/encounters`) criar def e forkar para a estante.

## D. Env no app

O arquivo `apps/web/.env.local` é ignorado pelo git; crie-o a partir do modelo:
`cp apps/web/.env.example apps/web/.env.local`.

```bash
# apps/web/.env.local
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
```

> Nunca use `service_role` / secret key no frontend. Só a anon/publishable com prefixo `NEXT_PUBLIC_`.

## E. Contas de teste no hospedado

Para criar várias contas seguidas no smoke, desligue temporariamente
**Authentication → Providers → Email → Confirm email** e **religue ao
terminar**. Passo a passo em [`PLAY_TABLE_SMOKE.md`](PLAY_TABLE_SMOKE.md#0-preparação).
