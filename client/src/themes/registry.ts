import type { ThemePreset } from './types';
import { classicTheme } from './presets/classic';
import { viceCityTheme } from './presets/viceCity';

/* ==========================================================================
   REGISTRO CENTRAL DE PRESETS DE TEMA
   --------------------------------------------------------------------------
   Para adicionar um novo tema:
     1. Crie `presets/meuTema.ts` exportando um `ThemePreset` (tokens dark/light,
        metadados e paleta de preview).
     2. Adicione-o ao array `THEME_PRESETS` abaixo.
     3. (Opcional) Detalhes visuais exclusivos: crie `decorations/meuTema.css`
        com seletores escopados em `html[data-theme-preset="meu-tema"]` e importe
        em `decorations/index.ts`.
   Nenhum componente precisa ser reescrito: o seletor das Configurações, a
   persistência e a injeção de tokens leem este registro automaticamente.
   ========================================================================== */

export const DEFAULT_THEME_PRESET_ID = classicTheme.id;

export const THEME_PRESETS: readonly ThemePreset[] = [classicTheme, viceCityTheme];

const PRESETS_BY_ID = new Map<string, ThemePreset>(THEME_PRESETS.map((p) => [p.id, p]));

export function isThemePresetId(value: unknown): value is string {
  return typeof value === 'string' && PRESETS_BY_ID.has(value);
}

export function getThemePreset(id: string | null | undefined): ThemePreset {
  return (id && PRESETS_BY_ID.get(id)) || classicTheme;
}
