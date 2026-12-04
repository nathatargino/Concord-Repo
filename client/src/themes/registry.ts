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

let previewThemePreset: ThemePreset | null = null;
export function setPreviewThemePreset(preset: ThemePreset | null): void {
  previewThemePreset = preset;
}

const CUSTOM_THEMES_KEY = 'concord_custom_themes';

function readCustomThemes(): ThemePreset[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CUSTOM_THEMES_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(isValidThemePreset) : [];
  } catch { return []; }
}

function isValidThemePreset(value: unknown): value is ThemePreset {
  if (!value || typeof value !== 'object') return false;
  const p = value as ThemePreset;
  return typeof p.id === 'string' && /^[a-z0-9][a-z0-9-]{1,39}$/.test(p.id) &&
    typeof p.name === 'string' && p.name.length > 0 && p.name.length <= 40 &&
    typeof p.description === 'string' && typeof p.icon === 'string' &&
    !!p.preview?.dark && !!p.preview?.light && haveEqualKeys(p.preview.dark, p.preview.light) &&
    !!p.tokens?.dark && !!p.tokens?.light && haveEqualTokenKeys(p.tokens) &&
    (p.backgroundImage === undefined || isHttpUrl(p.backgroundImage));
}

function haveEqualTokenKeys(tokens: ThemePreset['tokens']): boolean {
  return haveEqualKeys(tokens.dark, tokens.light);
}

function haveEqualKeys(dark: object, light: object): boolean {
  const darkKeys = Object.keys(dark).sort();
  const lightKeys = Object.keys(light).sort();
  return darkKeys.length === lightKeys.length && darkKeys.every((key, index) => key === lightKeys[index]);
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); }
  catch { return false; }
}

export const THEME_PRESETS: readonly ThemePreset[] = [classicTheme, viceCityTheme];
export function getAllThemePresets(): ThemePreset[] {
  const themes = [...THEME_PRESETS, ...readCustomThemes()];
  return previewThemePreset && !themes.some((theme) => theme.id === previewThemePreset?.id)
    ? [...themes, previewThemePreset]
    : themes;
}
export function importThemePreset(input: unknown): ThemePreset {
  if (!isValidThemePreset(input)) throw new Error('Arquivo de tema inválido. Confira o modelo de exemplo.');
  if (THEME_PRESETS.some((p) => p.id === input.id)) throw new Error('Esse identificador já pertence a um tema do Concord.');
  const themes = readCustomThemes();
  if (themes.some((p) => p.id === input.id)) throw new Error('Já existe um tema importado com esse identificador.');
  // Permite apenas variáveis CSS e valores simples, impedindo fechamento de bloco CSS.
  for (const mode of ['dark', 'light'] as const) {
    for (const [key, value] of Object.entries(input.tokens[mode] || {})) {
      if (!/^--[a-zA-Z0-9-]+$/.test(key) || typeof value !== 'string' || /[{};]/.test(value))
        throw new Error('O tema contém tokens CSS inválidos.');
    }
  }
  const wallpaperToken = input.backgroundImage ? `url(${JSON.stringify(new URL(input.backgroundImage).href)})` : undefined;
  const safe = {
    ...input,
    icon: 'fa-solid fa-palette',
    ...(wallpaperToken ? { tokens: {
      dark: { ...input.tokens.dark, '--bg-image': wallpaperToken },
      light: { ...input.tokens.light, '--bg-image': wallpaperToken },
    } } : {}),
  };
  localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify([...themes, safe]));
  return safe;
}

export function isThemePresetId(value: unknown): value is string {
  return typeof value === 'string' && getAllThemePresets().some((p) => p.id === value);
}

export function isCustomThemePreset(id: string): boolean {
  return readCustomThemes().some((p) => p.id === id);
}

export function removeThemePreset(id: string): boolean {
  const themes = readCustomThemes();
  const remaining = themes.filter((p) => p.id !== id);
  if (remaining.length === themes.length) return false;
  localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(remaining));
  return true;
}

export function getThemePreset(id: string | null | undefined): ThemePreset {
  return (id && getAllThemePresets().find((p) => p.id === id)) || classicTheme;
}
