# Product

<!-- impeccable:product-schema 1 -->

> Rascunho gerado sem entrevista (execução headless). Cada fato marcado **[inferido]** vem do repositório
> (`AGENTS.md`, `PROJECT_CONTEXT.md`, `docs/CHARACTER_CREATION.md`) e precisa de confirmação humana.

## Platform

web

## Users

- **[inferido]** Jogadores de RPG de mesa que criam e consomem conteúdo (personagens, itens, raças, classes, magias) e mestres que montam campanhas.
- **[inferido]** Dois perfis na criação de personagem: jogador novo (precisa de orientação e descrições) e jogador veterano (quer rapidez e controle de números).
- **[inferido]** Uso alternado entre desktop (preparação) e celular (mesa de jogo, ajustes rápidos).

## Product Purpose

Plataforma para **criar e consumir conteúdo de RPG de mesa**. Autores da comunidade escrevem conteúdo como dado declarativo (`Grant`, `Modifier`, catálogo) e outros usuários o consomem em fichas, campanhas e mesas. D&D 5e (SRD/Open5e) é o primeiro sistema, não "as regras".

## Positioning

**[inferido]** Motor agnóstico de sistema: conteúdo de autores diferentes combina e interage por primitivas compartilhadas, algo que um gerador de fichas de um único sistema não oferece.

## Operating Context

- Criação de personagem é um **wizard dinâmico** (`resolveCreationSteps`): raça, sub-raça, escolhas raciais, classe e nível, progressão nível a nível, subclasse, antecedente, atributos, equipamento e revisão.
- Navegação livre entre etapas; salvar é permitido com pendências (exceto escolhas inválidas).
- Dados locais primeiro (Dexie) com conta Supabase opcional.
- Locales: textos do catálogo têm idioma padrão e overlays parciais; nunca assumir que um campo está traduzido.

## Capabilities and Constraints

- **A UI não pode conter regras, textos ou lógica de um sistema específico** (nada de `if (race === 'half-elf')`). Tudo vem de `Grant`, catálogo e curation por sistema.
- UI rica por tipo de grant (cards + modal de detalhe), não por sistema.
- Stack: Next.js 15, React 19, Tailwind 4, shadcn/Radix, next-intl, react-hook-form + zod.
- Não alterar o contrato `Grant` → `grantPicks` → `deriveCharacterGrants` → `StoredCharacter`: melhorias de criação são de orquestração e apresentação.

## Brand Commitments

**[inferido]** Nome "RPV". Tema escuro por padrão, vinho/carmim sobre marrom quente e tipografia serifada de título. Ver `DESIGN.md`.

## Evidence on Hand

- Docs de especificação em `docs/CHARACTER_CREATION.md` e testes web em `apps/web/__tests__`.
- Sem dados de pesquisa com usuários nem métricas de funil. Não inventar.

## Product Principles

1. **[inferido]** Cada decisão do wizard deve ser compreensível sem conhecer o sistema de regras.
2. **[inferido]** O estado do personagem fica sempre visível: o que já escolhi, o que falta e o que isso me dá.
3. **[inferido]** Nunca bloquear o usuário: navegação livre, pendências sinalizadas, não impeditivas.
4. **[inferido]** Mesma UI para qualquer sistema: apresentação dirigida por dados.

## Accessibility & Inclusion

- **[inferido, a confirmar]** Alvo WCAG AA. Uso em celular; i18n pt-BR e en.
