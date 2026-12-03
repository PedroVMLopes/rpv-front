# Supabase — Setup (Etapa -1)

Este documento acompanha o scaffold criado pelo agente: schema inicial
(`profiles`, `campaigns`, `sessions`, `session_members`), políticas RLS,
testes pgTAP, cliente no app (`apps/web/lib/supabase/`) e exemplos de env.

**O que já está pronto (gerado pelo agente):**

- `supabase/config.jsonc` — gerado por `supabase init` (CLI v3.5.0, pinado em `apps/web`)
- `supabase/migrations/*_initial_schema.sql` — tabelas + índices + triggers `updated_at`
- `supabase/migrations/*_rls_policies.sql` — RLS em todas as tabelas, grants mínimos, helpers `is_*`
- `supabase/tests/initial_schema_rls_test.sql` — 17 asserções pgTAP (owner/membro/outsider/anon)
- `supabase/seed.sql` — intencionalmente vazio (sem PII no git)
- `apps/web/lib/supabase/{env,client,database.types}.ts` — cliente browser com anon key
- `apps/web/.env.example` — modelo de variáveis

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
npx supabase db reset        # aplica TODAS as migrations do zero + seed
npx supabase test db         # roda os testes pgTAP — esperado: Result: PASS
npx supabase status          # mostra URLs/chaves locais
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

## F. Publicar no projeto hospedado (quando quiser)

Com o CLI v3, comandos de banco são **locais por padrão**; alcançar o projeto
hospedado exige `--remote`, e mudanças hospedadas pedem confirmação (`--yes` em CI):

```bash
npx supabase link --project-ref <seu-ref>          # pede a senha do banco
npx supabase db push --remote --yes                # aplica as migrations no hospedado
npx supabase migration list --remote               # confere o histórico aplicado
```

> Não rode `db push` sem ter validado `db reset` + `test db` localmente.

---

## Notas de design (decisões já tomadas)

- **Profile criado pelo app no primeiro login** (upsert), não por trigger `SECURITY DEFINER` em `auth.users` — evita bypass de RLS.
- **`profiles` é legível por qualquer usuário autenticado** (diretório de exibição, sem PII além de `display_name`) para que o app resolva listas de membros.
- **UPDATE de campanhas/sessões é do dono** nesta etapa; edição por papel GM chega com o multiplayer real (P0 Etapa 5+).
- **Helpers `is_*` são `SECURITY DEFINER` com `EXECUTE` revogado de `PUBLIC`** — necessário para quebrar o ciclo de consultas entre políticas RLS. Ver comentários na migration.
- Tabelas de personagem/eventos (`characters`, `character_session_state`, `game_events`, `roll_log`) **não** existem ainda — são a Etapa 1 do P0.
