---
name: RPV
description: Plataforma de conteúdo e fichas de RPG de mesa, tema escuro quente com vinho e serifa de título.
colors:
  background: "oklch(0.1927 0.0132 48.0173)"
  foreground: "oklch(0.9540 0.0380 75.1640)"
  card: "oklch(0.9850 0.0010 106.4230)"
  card-foreground: "oklch(0.3740 0.0100 67.5580)"
  primary: "oklch(0.3960 0.1410 25.7230)"
  primary-foreground: "oklch(0.9540 0.0380 75.1640)"
  secondary: "oklch(0.2580 0.0920 26.0420)"
  muted: "oklch(0.2680 0.0070 34.2980)"
  muted-foreground: "oklch(0.5530 0.0130 58.0710)"
  accent: "oklch(0.3003 0.0212 47.9941)"
  destructive: "oklch(0.5181 0.1747 25.7610)"
  input: "oklch(0.3204 0.0173 48.1575)"
typography:
  display:
    fontFamily: "Gabriela, ui-serif, serif"
    fontSize: "1.125rem"
    fontWeight: 400
  body:
    fontFamily: "Outfit, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
  label:
    fontFamily: "Outfit, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
rounded:
  md: "6px"
  lg: "0.75rem"
  xl: "calc(0.75rem + 4px)"
spacing:
  base: "0.25rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: "36px"
  selection-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.card-foreground}"
    rounded: "{rounded.xl}"
    padding: "12px"
---

# Design System: RPV

> Gerado por `scan` a partir de `apps/web/app/globals.css`, `components/ui/button.tsx` e do wizard renderizado. As seções qualitativas são **[inferidas]** e precisam de revisão humana.

## Overview

**[inferido]** Tema escuro por padrão, quente e sóbrio: fundo marrom quase preto, vinho/carmim como única cor de destaque, títulos em serifa. Os cards de seleção do wizard usam superfície **clara** sobre o fundo escuro, o que cria um contraste de polaridade forte e é a decisão visual mais marcante (e a mais discutível) da criação de personagem.

## Colors

Tokens shadcn/Tailwind 4 em `:root` e `.dark`. O tema escuro é o que aparece por padrão. `primary` e `secondary` são tons de vinho muito escuros: funcionam como fundo de botão, mas **não** como cor de texto sobre o fundo escuro (o link ativo "Characters" no header mede 1.8:1).

## Typography

Gabriela (serifa) para títulos, nomes em cards e título de etapa; Outfit para corpo e rótulos. Textos de apoio usam `text-xs` com `muted-foreground`.

## Layout

Wizard em três zonas: sidebar de etapas à esquerda (desktop), grade de cards no centro, painel de detalhe à direita; rodapé fixo com progresso e Back/Next. No celular a sidebar vira um drawer aberto pelo título da etapa.

## Elevation & Depth

Quase plano. Sombras leves e quentes (`--shadow-*`), cards separados por borda e superfície.

## Shapes

`--radius: 0.75rem`. Cards `rounded-xl`, botões `rounded-md`, chips e pills totalmente arredondados.

## Components

- **Selection card** (`PressableSelectionCard`): superfície clara, borda 3px `primary` quando selecionado, check à esquerda.
- **Choice chip / pill**: contorno arredondado, usado em escolhas de grants e atributos.
- **Detail panel** (`CatalogSelectionDetailPanel`): painel claro com grupos de chips escuros.
- **Wizard footer**: progresso, título da etapa, Back/Next.

## Do's and Don'ts

- Do usar tokens (`bg-card`, `text-muted-foreground`), nunca cor literal.
- Do manter a UI sem texto ou regra específica de um sistema (ver `AGENTS.md`).
- Don't usar `primary` como cor de texto sobre o fundo escuro.
- Don't mostrar slugs crus ao usuário.
