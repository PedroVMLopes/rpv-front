# Supabase — Setup (P0: Etapas -1 a 6)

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

### As 5 migrations (`supabase/migrations/`, aplicadas em ordem)

| # | Arquivo | O que faz |
|---|---------|-----------|
| 1 | `20261203042041_initial_schema.sql` | `profiles`, `campaigns`, `sessions`, `session_members`, índices e triggers `updated_at` |
| 2 | `20261203042042_rls_policies.sql` | RLS em todas as tabelas, grants mínimos, helpers `is_campaign_owner` / `is_campaign_member` / `is_session_member` |
| 3 | `20261204020916_game_schema.sql` | `characters`, `character_inventory`, `character_session_state`, `character_resources`, `character_conditions`, `character_notes`, `game_events`, `roll_log` (colunas opacas, sem regras de sistema) |
| 4 | `20261204020918_game_rls_and_rpc.sql` | RLS de jogo (`can_read_character`, `can_mutate_character_session`, helpers GM/dono), guarda de identidade das notas e a RPC idempotente `apply_game_event` (projeção server-side + `inversePatch`) |
| 5 | `20261204032322_realtime_publication_and_solo_bootstrap.sql` | Publicação Realtime das tabelas de jogo e a RPC `bootstrap_solo_workspace` (campanha/sessão solo sem corrida) |
| 6 | `20261205120000_campaign_roster_and_invites.sql` | Convite revogável (`campaign_invites`), RPCs de criar/entrar/trocar/sair/expulsar, publicação de `session_members` e limite de escrita do mestre a vitais e condições |

### As 4 suítes pgTAP (`supabase/tests/`) — 296 asserções

| Arquivo | Asserções |
|---------|-----------|
| `initial_schema_rls_test.sql` | 17 |
| `game_schema_rls_test.sql` | 206 |
| `realtime_and_solo_bootstrap_test.sql` | 36 |
| `campaign_roster_test.sql` | 37 |

**O que falta (ações manuais — só você pode fazer):**

---

## A. Criar o projeto hospedado (5 min)

1. Acesse [supabase.com](https://supabase.com) e crie uma conta.
2. Crie um projeto: nome (ex.: `rpv`), região (escolha a mais próxima de você), senha do banco (**guarde bem — ela é pedida no `link`/`push`**).
3. Anote o **Project ref** (aparece na URL do dashboard: `supabase.com/dashboard/project/<ref>`).

## B. Subir o Docker (pré-requisito do stack local)

O stack local (`supabase start`) roda em containers. Verifique:

```bash
docker info   # precisa funcionar sem erro
```

Se falhar (caso atual: daemon parado, sem `/var/run/docker.sock`):

```bash
sudo systemctl start docker        # Linux com systemd
# ou abra o Docker Desktop e aguarde o status "running"
```

## C. Autenticar o CLI e o MCP

```bash
# na raiz do repo (o CLI está pinado em apps/web)
cd /home/pv/rpv-front
npx supabase login        # abre o navegador; cole o token gerado
```

- No Cursor, autentique também o MCP do Supabase (ele está em `needsAuth`): use o fluxo de auth do plugin e recarregue a sessão.
- Alternativa para CI/scripts: crie um **personal access token com escopo limitado** (não o token clássico de conta inteira) e exporte `SUPABASE_ACCESS_TOKEN`.

## D. Levantar o stack local e validar

```bash
cd /home/pv/rpv-front
npx supabase start           # primeira subida baixa as imagens (alguns minutos)
npx supabase db reset        # aplica as 5 migrations do zero + seed
npx supabase test db         # roda as 4 suítes pgTAP — esperado: Files=4, Tests=296, Result: PASS
npx supabase status          # mostra URLs/chaves locais
```

Verificação local completa (é o que deve passar antes de qualquer publicação):

```bash
npx supabase db reset && npx supabase test db
npm run test:packages && npm test -w rpv-front   # testes dos pacotes + app (Dexie, SyncEngine, UI)
```

- Studio local: http://127.0.0.1:54323 (explore tabelas, crie um usuário de teste em Auth)
- Se `db reset` falhar, cole a saída no chat — o agente corrige a migration.

## E. Configurar o app

```bash
cp apps/web/.env.example apps/web/.env.local
# edite apps/web/.env.local com:
#   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
#   NEXT_PUBLIC_SUPABASE_ANON_KEY=<chave anon/publishable do `supabase status`>
npm run dev -w rpv-front   # reinicie o dev server após mudar env
```

> Nunca use `service_role` / secret key no frontend. Só a anon/publishable com prefixo `NEXT_PUBLIC_`.

## F. Publicar no projeto hospedado (manual, quando você decidir)

O agente **nunca** executa `db push --remote`: publicar no projeto hospedado
`RPV` é uma decisão sua. Com o CLI v3, comandos de banco são **locais por
padrão**; alcançar o hospedado exige `--remote`, e mudanças hospedadas pedem
confirmação (`--yes` em CI):

```bash
npx supabase link --project-ref <seu-ref>          # pede a senha do banco
npx supabase migration list --remote               # veja o que ainda não foi aplicado
npx supabase db push --remote                      # aplica as 5 migrations no hospedado
npx supabase migration list --remote               # confere o histórico aplicado
```

> Só rode `db push --remote` depois de `npx supabase db reset && npx supabase test db`
> passarem localmente (296 asserções). Depois do push, ative **Realtime** para
> as tabelas de jogo (já incluídas pela migration 5) e confira que a confirmação
> de e-mail do Auth está configurada como você espera (o app trata o caso
> "confirme seu e-mail").

---

---

## Notas de design (decisões já tomadas)

- **Profile criado pelo app no primeiro login** (upsert), não por trigger `SECURITY DEFINER` em `auth.users` — evita bypass de RLS.
- **`profiles` é legível por qualquer usuário autenticado** (diretório de exibição, sem PII além de `display_name`) para que o app resolva listas de membros.
- **UPDATE de campanhas/sessões é do dono** nesta etapa; edição por papel GM chega com o multiplayer real (P0 Etapa 5+).
- **Helpers `is_*` são `SECURITY DEFINER` com `EXECUTE` revogado de `PUBLIC`** — necessário para quebrar o ciclo de consultas entre políticas RLS. Ver comentários na migration.
- **Tabelas de jogo agora existem** (migrations 3–5): `characters`, `character_inventory`, `character_session_state`, `character_resources`, `character_conditions`, `character_notes`, `game_events`, `roll_log`. Todas as chaves/slugs são strings opacas — nenhum conhecimento de sistema (D&D etc.) mora no schema.
- **Mutações de jogo passam por `apply_game_event`** (idempotente pelo id do evento, valida RLS do chamador e devolve `seq`/`version`); eventos de sessão (dano, recursos, condições, inventário, notas…) nunca escrevem direto nas tabelas de estado.
- **Realtime só emite dicas** (`postgres_changes` filtrado por RLS + presença): o app responde com um *pull* incremental do `SyncEngine`, nunca aplica o payload do broadcast diretamente.
- **Workspace solo**: `bootstrap_solo_workspace` (SECURITY INVOKER, lock consultivo por usuário) cria/reaproveita a campanha solo e a sessão; o app guarda os ids em `syncMeta` para funcionar offline.
- **Migração local → conta**: ao entrar, os personagens do modo convidado (e o legado `character-storage`) são adotados na conta e enfileirados no outbox; o `character-storage` original nunca é apagado.
