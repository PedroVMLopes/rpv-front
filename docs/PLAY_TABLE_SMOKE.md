# Mesa ao vivo — roteiro de smoke multiusuário

Checklist manual para validar campanha, convites, mesa de jogo (play table),
estante/fila e biblioteca **no Supabase hospedado**, com três pessoas ao mesmo
tempo. Complementa os testes automatizados (jest, pgTAP e Playwright, este
último rodando só contra o stack local — ver
[`SUPABASE_SETUP.md`](SUPABASE_SETUP.md)).

Os nomes de botões abaixo seguem `apps/web/messages/pt-BR.json` (chaves
`campaigns.*`, `play.*`, `shelf.*`, `library.*`). Se a interface estiver em
inglês, use `en.json`.

---

## 0. Preparação

### 0.1 Banco e app

1. Migrations: `npx supabase migration list --remote` deve mostrar as 20
   migrations nas duas colunas (ver *Seção C* do `SUPABASE_SETUP.md`).
2. `apps/web/.env.local` com `NEXT_PUBLIC_SUPABASE_URL` e
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` do projeto hospedado (nunca a `service_role`).
3. `npm run dev -w rpv-front` (ou o deploy que for testar). Reinicie depois de
   mexer no `.env.local`.

### 0.2 Confirmação de e-mail (só durante o teste)

O cadastro por senha exige e-mail confirmado quando a confirmação está ligada,
o que atrapalha criar contas de teste em sequência.

1. Supabase Dashboard → **Authentication** → **Providers** → **Email**.
2. Desligue **Confirm email** e salve.
3. **Ao terminar os testes, religue.** Contas reais não devem ser criadas sem
   confirmação.

### 0.3 Três contas e três navegadores

| Papel | Perfil de navegador | E-mail sugerido |
|-------|---------------------|-----------------|
| Dono (guia) | Perfil A (ou janela normal) | `dono+rpv@seu-dominio` |
| Jogador A | Perfil B (ou janela anônima) | `jogadora+rpv@seu-dominio` |
| Jogador B | Perfil C (outro navegador) | `jogador2+rpv@seu-dominio` |

Use perfis/navegadores **diferentes** (cookies, localStorage e IndexedDB são
por perfil). Criação de conta: página `/user` → aba de cadastro (nome, e-mail,
senha com o mínimo exigido).

### 0.4 Dados iniciais

- Cada pessoa cria **pelo menos um personagem jogador** (`/characters/player`)
  no mesmo sistema da campanha. O jogador B pode criar dois, para testar troca
  de ficha.
- O dono também precisa de **um personagem jogador** para a campanha. Os
  inimigos são efêmeros do encontro (**Acrescentar inimigo**) e não precisam
  de ficha.
- Confirme que o selo de sincronização de cada perfil chega a **Sincronizado**
  antes de começar.

---

## 1. Como registrar o resultado

Em cada linha, anote `OK`, `FALHOU` ou `N/A` e, se falhou, o que apareceu
(texto do toast, console do navegador, passo exato). Ao final, copie as falhas
para a seção **Resultados** no fim deste arquivo (uma linha por bug).

Colunas: **D** = dono, **A** = jogador A, **B** = jogador B.

---

## 2. Campanha, convite e roster

| # | Quem | Passo | Esperado | Resultado |
|---|------|-------|----------|-----------|
| 2.1 | D | `/campaigns` → nome → **Criar campanha** | Campanha aparece na lista com papel **Mestre** | |
| 2.2 | D | Abrir a campanha → **Convite** | Código, **Copiar link**, **Copiar código** e QR visíveis | |
| 2.3 | A | Abrir o link `/join/<código>` já logado | Tela **Entrar na campanha** com a lista de fichas de A | |
| 2.4 | A | Escolher ficha → **Ocupar este assento** | A aparece no roster com a ficha vinculada | |
| 2.5 | B | Abrir o link **deslogado** | Pede login; depois do login volta e permite entrar (código lembrado) | |
| 2.6 | B | Entrar com ficha | B aparece no roster | |
| 2.7 | D | Abrir a ficha de A | Ficha abre com o banner de guia (só PV e condições editáveis) | |
| 2.8 | D | Tentar editar outro campo da ficha de A (nome, atributos) | Bloqueado (não deve gravar) | |
| 2.9 | A | Abrir a ficha de B pelo roster | Somente leitura | |
| 2.10 | D | **Tornar mestre** em A | A passa a **Mestre**; vê estante e controles da mesa | |
| 2.11 | D | **Tornar jogador** em A | A volta a **Jogador**; perde estante e controles | |
| 2.12 | A | **Trocar ficha** | Troca sem duplicar assento | |
| 2.13 | D | **Novo código** | Código antigo deixa de funcionar | |
| 2.14 | B | Abrir link com código antigo (aba nova) | Mensagem de convite inválido, sem entrar | |
| 2.15 | D | **Expulsar** B | B some do roster; a campanha some da lista de B | |
| 2.16 | B | Entrar de novo com o novo código | Volta ao roster | |

Consentimento: o dono **não** consegue sentar uma ficha de outro usuário (o
teste de banco cobre; aqui só confirme que a UI não oferece isso).

---

## 3. Sessão e encontro

| # | Quem | Passo | Esperado | Resultado |
|---|------|-------|----------|-----------|
| 3.1 | D | Mesa da campanha → nome e dia → **Abrir sessão** | Sessão aberta; A e B veem a sessão sem recarregar | |
| 3.2 | A | Tentar abrir outra sessão (se o botão existir) | Erro "Já existe uma sessão aberta" | |
| 3.3 | D | **Abrir encontro** (tipo Combate) | Encontro aparece para todos; assentos de A e B entram | |
| 3.4 | D, A, B | Observar a presença | **Presente** / **Ausente** acompanham quem está com a aba aberta | |
| 3.5 | D, A | Fechar a aba de A por alguns segundos e reabrir | Presença de A cai para **Ausente** e volta | |
| 3.6 | A | Ver o indicador de conexão | **Mesa ao vivo conectada** | |
| 3.7 | A | Botão **Atualizar mesa** | Estado recarrega sem erro | |

---

## 4. Combate

| # | Quem | Passo | Esperado | Resultado |
|---|------|-------|----------|-----------|
| 4.1 | D | **Acrescentar inimigo** (nome, PV, nota) com "Ocultar PV e notas" ligado | Inimigo aparece para D com PV e nota | |
| 4.2 | A, B | Ver o mesmo inimigo | Nome visível; PV e nota **ocultos** (**Oculto**) | |
| 4.3 | D | Desligar a ocultação | A e B passam a ver PV e nota | |
| 4.4 | D | Definir **Iniciativa** para todos → **Salvar iniciativa** | Valores salvos | |
| 4.5 | D | **Aplicar ordem por iniciativa** → **Começar a ordem** | Ordem aparece igual para os três | |
| 4.6 | D | **Passar a vez** / **Voltar a vez** | Indicador **Agora** muda nos três sem recarregar | |
| 4.7 | A | Fazer uma rolagem pela ficha com a mesa aberta | Entrada em **Rolagens da sessão/encontro** nos três perfis | |
| 4.8 | A | Rolagem privada (se disponível) | Só A (e o guia, se for **Mestre**) a vê | |
| 4.9 | D | **Derrotar** inimigo (confirmar) | Inimigo marcado **Derrotado** nos três | |
| 4.10 | D | **Remover** outro inimigo (confirmar) | Some da lista; aparece em **Inimigos removidos** | |
| 4.11 | D | **Restaurar** o inimigo removido | Volta ao encontro | |
| 4.12 | D | **Tirar do encontro** A → **Devolver ao encontro** | A sai e volta; ordem de turnos coerente | |

---

## 5. Encontros paralelos

| # | Quem | Passo | Esperado | Resultado |
|---|------|-------|----------|-----------|
| 5.1 | D | **Abrir outro encontro** (nome diferente) | Dois encontros abertos; seletor mostra os dois | |
| 5.2 | D | **Mover** B para o segundo encontro (confirmar) | B sai do primeiro e entra no segundo | |
| 5.3 | D | Tentar mover A para um encontro onde A já está | Sem duplicar | |
| 5.4 | B | Ver a mesa | Foco no encontro de B; **Você não está neste encontro** no outro | |
| 5.5 | D | **Fechar encontro** (confirmar) um dos dois | Encerra só aquele; o outro segue aberto | |
| 5.6 | D | **Reabrir encontro** no encerrado | Volta a aparecer; personagens que já estão em outro aberto **não** entram duas vezes | |

---

## 6. Estante, fila e run log

| # | Quem | Passo | Esperado | Resultado |
|---|------|-------|----------|-----------|
| 6.1 | D | Estante da campanha: **Novo arco** e **Novo encontro** | Aparecem na estante | |
| 6.2 | D | Renomear, reordenar (**Subir/Descer**), **Marcar feito/pendente** | Mudanças persistem após recarregar | |
| 6.3 | A (Jogador) | Abrir a campanha | **Não** vê a estante nem a fila | |
| 6.4 | D | Fila da sessão: **Colocar na fila** um encontro da estante | Item entra na fila | |
| 6.5 | D | **Rodar** o item da fila | Abre encontro ligado à estante | |
| 6.6 | D | **Criar e rodar** (nome novo) | Cria na estante e abre a cena | |
| 6.7 | D | Fechar o encontro ligado | **Jogados nesta noite** ganha uma linha, visível para A e B | |
| 6.8 | D | `/encounters` → criar encontro e arco na biblioteca | Itens privados do dono | |
| 6.9 | D | Fork para a estante da campanha | Cópia aparece na estante | |
| 6.10 | A | `/encounters` | Biblioteca de A está vazia (não vê a do dono) | |

---

## 7. Operação da mesa

| # | Quem | Passo | Esperado | Resultado |
|---|------|-------|----------|-----------|
| 7.1 | D | **Descanso do grupo** → selecionar fichas → **Descanso curto** | Aplica nas fichas selecionadas; recursos/PV refletem para A e B | |
| 7.2 | D | **Descanso longo** | Idem, com recarga de longo prazo | |
| 7.3 | A | Ver **Descanso do grupo** | Não aparece para jogador | |
| 7.4 | D | **Fechar sessão** com encontros abertos | Confirmação lista os encontros; **Fechar mesmo assim** encerra tudo | |
| 7.5 | D | **Reabrir sessão** | Sessão volta; encontros fechados **não** reabrem sozinhos | |
| 7.6 | D | **Reabrir encontro** numa sessão reaberta | Volta com os assentos | |

---

## 8. Casos de borda

| # | Quem | Passo | Esperado | Resultado |
|---|------|-------|----------|-----------|
| 8.1 | A | Desligar a rede por ~30 s com a mesa aberta e religar | Indicador mostra erro/fechado; **Atualizar mesa** (ou reconexão automática) recupera o estado | |
| 8.2 | A | Ficar offline, rolar, voltar online | Rolagem não se perde (ou fica claramente pendente) | |
| 8.3 | A | Rolar logo depois de D fechar a sessão | Rolagem continua guardada (carimbo na sessão fechada) | |
| 8.4 | B | **Sair da campanha** | Assento liberado; link lembrado é apagado do aparelho | |
| 8.5 | B | Sair da conta (`/user`) | Convites lembrados são limpos; a ficha local continua | |
| 8.6 | D, A (**Mestre**) | Dois guias clicam **Abrir encontro** / **Passar a vez** ao mesmo tempo | Sem estado inconsistente; um dos dois recebe erro legível | |
| 8.7 | D | Recarregar a página no meio do combate | Mesa volta no mesmo estado | |
| 8.8 | A | Mudar o idioma (pt-BR / en) | Nenhum texto fica sem tradução na mesa | |
| 8.9 | A | Celular (largura estreita) | Fila da sessão e mesa utilizáveis sem rolagem horizontal | |

---

## 9. Encerramento

1. Religue **Confirm email** (seção 0.2).
2. Apague as contas de teste (Dashboard → Authentication → Users) e as
   campanhas criadas, se não quiser manter os dados.
3. Anote em **Resultados** o que falhou e abra uma issue ou PR por bug, com um
   teste de regressão (jest, pgTAP ou Playwright, conforme a camada).

---

## Resultados

Preencha após cada rodada.

| Data | Rodada | Executor | Falhas (número do passo → descrição) | Issue / PR |
|------|--------|----------|--------------------------------------|------------|
| | | | | |
