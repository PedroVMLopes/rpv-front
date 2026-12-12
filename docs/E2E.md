# E2E (Playwright)

Fluxos de duas pessoas na mesa ao vivo (convite, entrada, combate, rolagens,
encontros paralelos). Rodam contra o **Supabase local**, nunca contra o projeto
hospedado: o `playwright.config.ts` injeta a URL/chave locais no `next dev` e
recusa URLs que não sejam loopback.

## Rodar

```bash
npx supabase start            # na raiz do repositório (precisa de Docker)
cd apps/web
npx playwright install chromium   # uma vez
npm run test:e2e              # ou test:e2e:ui
```

- URL e chave vêm de `npx supabase status -o env`. Para outro stack local,
  defina `E2E_SUPABASE_URL` e `E2E_SUPABASE_KEY` (ver `apps/web/.env.e2e.example`).
- O app sobe em `127.0.0.1:3100` (`E2E_PORT` para mudar). Um servidor já aberto
  nessa porta é reaproveitado fora do CI.
- Os testes criam usuários novos (`e2e-*@example.test`) a cada execução; não
  precisam de limpeza. Confirmação de e-mail fica desligada no stack local
  (`supabase/config.jsonc`).

## Como os testes são montados

- `e2e/support/api.ts` cria usuários, personagens, campanha e vínculo pelo
  Supabase (rápido e determinístico). Só o que está sendo testado passa pela UI.
- `e2e/support/ui.ts` faz login real em `/user` e fixa o idioma em inglês
  (cookie `NEXT_LOCALE`).
- Seletores usam papéis/rótulos em inglês e `data-testid` onde o texto é
  ambíguo (`play-table`, `play-session-card`, `play-encounter-card`,
  `play-participant`, `play-combatant`, `play-add-combatant`,
  `play-feed-session`, `play-feed-encounter`, `invite-code`, `campaign-seat`).

## CI

`.github/workflows/e2e.yml` sobe o Supabase local e roda a suíte. Não é check
obrigatório por enquanto; quando estiver estável, marque-o como required.
