⚠️ DEGRADED: single-context (execução headless; avaliação A e B feitas no mesmo contexto)

# Critique: criação de personagem (wizard de jogador, D&D)

Alvo: `/characters/player/create` (desktop 1366x850 e celular 390x844). Etapas vistas: Raça, Escolhas raciais, Classe e nível, Antecedente, Atributos. Etapas de Equipamento e Revisão não foram avaliadas.

## Design Health Score

| # | Heurística | Nota | Ponto-chave |
|---|---|---|---|
| 1 | Visibilidade do status | 3 | Progresso, sidebar e "Pending" são bons; o resumo sob o rodapé é cortado e cheio de "—" (F5 -> 4) |
| 2 | Correspondência com o mundo real | 2 | Slugs crus como `smiths-tools` e título "Ability Choices" para proficiência de ferramenta (F1, F4 -> 3) |
| 3 | Controle e liberdade | 3 | Navegação livre e Back/Next claros |
| 4 | Consistência e padrões | 3 | Cards consistentes; tiles de atributo com alturas diferentes (F8 -> 4) |
| 5 | Prevenção de erros | 3 | Pendências sinalizadas sem bloquear |
| 6 | Reconhecimento em vez de memória | 3 | Painel de detalhe ajuda; ícone de expandir sem rótulo (F9) |
| 7 | Flexibilidade e eficiência | 3 | Métodos de atributo (manual, array, point buy, 4d6) e níveis rápidos |
| 8 | Estética e design minimalista | 2 | Lajes claras sobre fundo escuro, cards dentro de cards, textos de 10px (F6, F7, F10 -> 3) |
| 9 | Recuperação de erros | 2 | Pouca evidência de mensagens de erro úteis; não testado a fundo |
| 10 | Ajuda e documentação | 2 | Descrições vêm do catálogo, mas achatadas e sem explicar o que a escolha faz (F3 -> 3) |
| **Total** | | **26/40** | **Acceptable** |

## Design Specificity Verdict

- **Avaliação do LLM:** a identidade (vinho sobre marrom, serifa de título) é do produto e não parece template. A estrutura (sidebar, grade, painel, rodapé) é correta e familiar para um wizard. A inversão de polaridade (cards claros no tema escuro) é o que mais destoa.
- **Varredura determinística:** 4 achados de baixo contraste na página renderizada (desktop) e 3 no celular. A varredura do código-fonte (36 arquivos `.tsx`, só regex) não achou nada; as regras que precisam da página renderizada não rodam sobre arquivos. Nenhum falso positivo conhecido.
- **Overlays visuais:** não injetados (execução headless).

## Overall Impression

O wizard já é bem estruturado: etapas dinâmicas, painel de detalhe com o que cada escolha concede, progresso visível. O maior ganho está em **clareza do texto e contraste**, não em refazer o layout: nomes crus aparecendo para o usuário, descrições achatadas e texto de apoio ilegível.

## What's Working

1. **Painel de detalhe com chips agrupados** (Proficiências, Recursos): mostra o que a escolha concede antes de confirmar.
2. **Sidebar + rodapé de progresso**: o jogador sempre sabe onde está e o que falta.
3. **Alvos de toque do rodapé** (44px) e seleção por card com estado `aria-pressed`.

## Priority Issues

- **[F1 · P1] Slugs crus na UI.** A escolha racial de ferramenta mostra `smiths-tools`, `brewers-supplies`, `masons-tools`. Por que importa: quem não conhece o sistema não sabe o que está escolhendo. Fix: resolver o nome via catálogo/locale (com fallback legível, nunca o slug). Comando: `/impeccable clarify`.
- **[F2 · P1] Contraste insuficiente.** Link ativo "Characters" do header 1.8:1 (`#82181a` sobre `#1a130f`); metadados dos cards ("Medium · 25 ft") 3.2:1 sobre `#d6d3d1`; textos `text-xs` em `muted-foreground` 3.7:1 a 3.8:1. Fix: usar tokens de contraste AA para texto e não usar `primary` como cor de texto no escuro. Comando: `/impeccable colorize` (ajuste de tokens) e `/impeccable audit`.
- **[F3 · P1] Descrição achatada.** O painel mostra "Dwarf Traits Your dwarf character has an assortment of inborn abilities…" com título e corpo na mesma linha, sem hierarquia. Fix: preservar a estrutura do texto (título/parágrafos) ao renderizar `description` do catálogo. Comando: `/impeccable typeset`.
- **[F4 · P2] Título errado.** "Ability Choices" encabeça uma escolha de proficiência de ferramenta. Fix: título derivado do tipo do grant. Comando: `/impeccable clarify`.
- **[F5 · P2] Resumo do rodapé.** A linha "— Dwarf · Hill Dwarf · — · —" tem texto minúsculo, fica cortada na borda inferior e usa traços sem significado. Fix: mostrar só o que já foi escolhido, com tamanho legível, e rótulos nos pendentes. Comando: `/impeccable layout`.

## Persona Red Flags

- **Jogador novo:** não entende `smiths-tools` nem "Ability Choices"; descrições sem hierarquia não ajudam a decidir.
- **Jogador veterano:** nas telas de atributo, o mesmo número aparece 3 vezes (grande, campo, "Total") e "Base/Total" está em 10px, o que atrasa a conferência.
- **Usuário no celular:** título do header truncado ("Create a new …"), seletor de sistema ocupando espaço do título, método "Roll (4d6)" não visível na primeira tela (provável corte horizontal, a verificar).

## Minor Observations

- Painel de detalhe é um card com cards dentro, com chips escuros dentro dos cards internos.
- Cards "Lv 1 / Lv 3 / Custom" sem explicação do que muda.
- O badge do Next.js (só em dev) cobre o botão Back; não é problema de produção.

## Questions to Consider

- Os cards precisam ser claros? Um card escuro com realce vinho manteria a identidade e eliminaria a inversão.
- O resumo do personagem poderia virar um painel lateral permanente em vez de uma linha no rodapé?

## All Findings

| ID | P | H | Onde | O quê | Fix |
|---|---|---|---|---|---|
| F1 | P1 | 2 | Escolhas raciais | Slugs crus (`smiths-tools`) | Resolver nome no catálogo/locale |
| F2 | P1 | 8 | Header, cards, textos `text-xs` | Contraste 1.8:1 a 3.8:1 | Tokens AA para texto |
| F3 | P1 | 10 | Painel de detalhe | Título e corpo da descrição colapsados | Renderizar estrutura do texto |
| F4 | P2 | 2 | Escolhas raciais | "Ability Choices" para proficiência de ferramenta | Título por tipo de grant |
| F5 | P2 | 1 | Rodapé | Resumo cortado, minúsculo, com "—" | Resumo legível, só com escolhas feitas |
| F6 | P2 | 8 | Cards e painel | Lajes claras sobre fundo escuro; cards dentro de cards | Unificar polaridade e achatar o painel |
| F7 | P2 | 6 | Header mobile | Título truncado, seletor de sistema domina | Mover seletor ou encurtar título |
| F8 | P2 | 4 | Atributos | Tiles com alturas diferentes (Constituição/Sabedoria), valor repetido 3 vezes | Grid alinhado, uma fonte do valor |
| F9 | P3 | 6 | Cards | Ícone de expandir sem rótulo visível | `aria-label`/tooltip e área maior |
| F10 | P3 | 8 | Atributos | "Base/Total/Racial" em ~10px | Mínimo 12px |

## Resolução (branch `cursor/impeccable-refine-character-creation-4015`)

| ID | Estado | O que mudou |
|---|---|---|
| F1 | Resolvido | Rótulos de opções de grant passam por `humanizeProficiencyRef` (`smiths-tools` vira "Smiths Tools") |
| F2 | Parcial | Novos tokens `--primary-text` e `--card-muted-foreground`; navbar, sidebar, rodapé e cards do wizard passam no AA. Resta o badge de sync do header (3.8:1), fora do wizard |
| F3 | Resolvido | `splitDescriptionBlocks` preserva título e parágrafos na descrição do painel de detalhe |
| F4 | Resolvido | Título genérico "Ability Choices" trocado por "Other choices" e escondido quando há um único grupo |
| F5 | Resolvido | Resumo do rodapé mostra só o que já foi escolhido ("Unnamed character" no lugar de "—"); altura do wizard corrigida para o rodapé não ficar abaixo da dobra |
| F6 | Em aberto | Cards claros sobre fundo escuro e cards aninhados no painel de detalhe |
| F7 | Em aberto | Header mobile (título truncado, seletor de sistema) |
| F8 | Resolvido | Resumo Base/Racial/Total em uma linha só, para os tiles ficarem com o mesmo formato |
| F9 | Em aberto | Rótulo visível no ícone de expandir (já tem `aria-label`) |
| F10 | Resolvido | Textos de 11px dos tiles de atributo passam a 12px; método "Roll (4d6)" não fica mais cortado no celular (quebra de linha em vez de rolagem horizontal) |
