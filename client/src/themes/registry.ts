import type { ThemePreset } from './types';
import { classicTheme } from './presets/classic';
import { viceCityTheme } from './presets/viceCity';
import { findShopThemePresetById } from './shopPresets';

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

export const CUSTOM_THEMES_KEY = 'concord_custom_themes';
export const CUSTOM_THEMES_CHANGED_EVENT = 'concord:custom-themes-changed';

function persistCustomThemes(themes: ThemePreset[]): void {
  const serialized = JSON.stringify(themes);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_THEMES_KEY, serialized);
    }
  } catch {}
  try {
    if (typeof window !== 'undefined' && (window as any).electron?.savePreferences) {
      (window as any).electron.savePreferences({ [CUSTOM_THEMES_KEY]: serialized });
    }
  } catch {}
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CUSTOM_THEMES_CHANGED_EVENT));
    }
  } catch {}
}

const LEGACY_MODAL_OVERRIDES: Record<string, {
  dark: Record<string, [string, string]>;
  light: Record<string, [string, string]>;
}> = {
  'anime-neko-sakura': {
    dark: {
      '--bg-elevated': ['rgba(62, 39, 82, 0.34)', 'rgba(46, 28, 64, 0.84)'],
      '--bg-elevated-hover': ['rgba(76, 48, 98, 0.44)', 'rgba(68, 42, 92, 0.88)'],
      '--bg-overlay': ['rgba(14, 8, 22, 0.36)', 'rgba(14, 8, 22, 0.58)'],
    },
    light: {
      '--bg-elevated': ['rgba(255, 255, 255, 0.42)', 'rgba(255, 248, 252, 0.86)'],
      '--bg-elevated-hover': ['rgba(252, 231, 243, 0.56)', 'rgba(252, 231, 243, 0.90)'],
      '--bg-overlay': ['rgba(59, 23, 44, 0.30)', 'rgba(59, 23, 44, 0.45)'],
    },
  },
  'tema-winx': {
    dark: {
      '--bg-elevated': ['rgba(42, 30, 88, 0.34)', 'rgba(34, 24, 72, 0.84)'],
      '--bg-elevated-hover': ['rgba(58, 38, 110, 0.44)', 'rgba(48, 34, 98, 0.88)'],
      '--bg-overlay': ['rgba(10, 8, 26, 0.36)', 'rgba(10, 8, 26, 0.58)'],
    },
    light: {
      '--bg-elevated': ['rgba(255, 255, 255, 0.42)', 'rgba(250, 245, 255, 0.86)'],
      '--bg-elevated-hover': ['rgba(237, 233, 254, 0.56)', 'rgba(237, 233, 254, 0.90)'],
      '--bg-overlay': ['rgba(46, 16, 101, 0.30)', 'rgba(46, 16, 101, 0.45)'],
    },
  },
};

const LEGACY_WALLPAPER_OVERRIDES: Record<string, string> = {
  'anime-neko-sakura': '/theme-wallpapers/neko-sakura.jpg',
  'tema-winx': '/theme-wallpapers/winx-bloom.jpg',
};

const LEGACY_NAME_OVERRIDES: Record<string, [string, string]> = {
  'tema-winx': ['Tema Winx', 'Winx'],
  'valorant-neon': ['Valorant Neon', 'Valorant Hush'],
  'pantera-negra-neon': ['Pantera Negra Neon', 'Pantera Negra'],
};

function migrateLegacyCustomThemes(themes: ThemePreset[]): ThemePreset[] {
  let changed = false;
  const updated = themes.map((theme) => {
    const spec = LEGACY_MODAL_OVERRIDES[theme.id];
    const localWallpaper = LEGACY_WALLPAPER_OVERRIDES[theme.id];
    const nameOverride = LEGACY_NAME_OVERRIDES[theme.id];
    if (!spec && !localWallpaper && !nameOverride) return theme;
    const dark = (theme.tokens?.dark || {}) as Record<string, string | undefined>;
    const light = (theme.tokens?.light || {}) as Record<string, string | undefined>;
    let themeChanged = false;
    let nextBackgroundImage = theme.backgroundImage;
    let nextName = theme.name;
    const nextDark: Record<string, string | undefined> = { ...dark };
    const nextLight: Record<string, string | undefined> = { ...light };

    if (nameOverride && theme.name === nameOverride[0]) {
      nextName = nameOverride[1];
      themeChanged = true;
    }

    if (localWallpaper && theme.backgroundImage !== localWallpaper) {
      nextBackgroundImage = localWallpaper;
      const cssUrl = `url(${JSON.stringify(localWallpaper)})`;
      nextDark['--bg-image'] = cssUrl;
      nextLight['--bg-image'] = cssUrl;
      themeChanged = true;
    }

    if (spec) {
      for (const [token, [legacyVal, nextVal]] of Object.entries(spec.dark)) {
        if (dark[token] === legacyVal) {
          nextDark[token] = nextVal;
          themeChanged = true;
        }
      }
      for (const [token, [legacyVal, nextVal]] of Object.entries(spec.light)) {
        if (light[token] === legacyVal) {
          nextLight[token] = nextVal;
          themeChanged = true;
        }
      }
    }

    if (!themeChanged) return theme;
    changed = true;
    return {
      ...theme,
      name: nextName,
      backgroundImage: nextBackgroundImage,
      tokens: {
        dark: nextDark,
        light: nextLight,
      },
    };
  });
  if (changed) {
    persistCustomThemes(updated);
  }
  return updated;
}

const LEGACY_MODAL_OVERRIDES: Record<string, {
  dark: Record<string, [string, string]>;
  light: Record<string, [string, string]>;
}> = {
  'anime-neko-sakura': {
    dark: {
      '--bg-elevated': ['rgba(62, 39, 82, 0.34)', 'rgba(46, 28, 64, 0.84)'],
      '--bg-elevated-hover': ['rgba(76, 48, 98, 0.44)', 'rgba(68, 42, 92, 0.88)'],
      '--bg-overlay': ['rgba(14, 8, 22, 0.36)', 'rgba(14, 8, 22, 0.58)'],
    },
    light: {
      '--bg-elevated': ['rgba(255, 255, 255, 0.42)', 'rgba(255, 248, 252, 0.86)'],
      '--bg-elevated-hover': ['rgba(252, 231, 243, 0.56)', 'rgba(252, 231, 243, 0.90)'],
      '--bg-overlay': ['rgba(59, 23, 44, 0.30)', 'rgba(59, 23, 44, 0.45)'],
    },
  },
  'tema-winx': {
    dark: {
      '--bg-elevated': ['rgba(42, 30, 88, 0.34)', 'rgba(34, 24, 72, 0.84)'],
      '--bg-elevated-hover': ['rgba(58, 38, 110, 0.44)', 'rgba(48, 34, 98, 0.88)'],
      '--bg-overlay': ['rgba(10, 8, 26, 0.36)', 'rgba(10, 8, 26, 0.58)'],
    },
    light: {
      '--bg-elevated': ['rgba(255, 255, 255, 0.42)', 'rgba(250, 245, 255, 0.86)'],
      '--bg-elevated-hover': ['rgba(237, 233, 254, 0.56)', 'rgba(237, 233, 254, 0.90)'],
      '--bg-overlay': ['rgba(46, 16, 101, 0.30)', 'rgba(46, 16, 101, 0.45)'],
    },
  },
};

const LEGACY_WALLPAPER_OVERRIDES: Record<string, string> = {
  'anime-neko-sakura': '/theme-wallpapers/neko-sakura.jpg',
  'tema-winx': '/theme-wallpapers/winx-bloom.jpg',
};

const LEGACY_NAME_OVERRIDES: Record<string, [string, string]> = {
  'tema-winx': ['Tema Winx', 'Winx'],
  'valorant-neon': ['Valorant Neon', 'Valorant Hush'],
  'pantera-negra-neon': ['Pantera Negra Neon', 'Pantera Negra'],
};

function migrateLegacyCustomThemes(themes: ThemePreset[]): ThemePreset[] {
  let changed = false;
  const updated = themes.map((theme) => {
    const spec = LEGACY_MODAL_OVERRIDES[theme.id];
    const localWallpaper = LEGACY_WALLPAPER_OVERRIDES[theme.id];
    const nameOverride = LEGACY_NAME_OVERRIDES[theme.id];
    if (!spec && !localWallpaper && !nameOverride) return theme;
    const dark = (theme.tokens?.dark || {}) as Record<string, string | undefined>;
    const light = (theme.tokens?.light || {}) as Record<string, string | undefined>;
    let themeChanged = false;
    let nextBackgroundImage = theme.backgroundImage;
    let nextName = theme.name;
    const nextDark: Record<string, string | undefined> = { ...dark };
    const nextLight: Record<string, string | undefined> = { ...light };

    if (nameOverride && theme.name === nameOverride[0]) {
      nextName = nameOverride[1];
      themeChanged = true;
    }

    if (localWallpaper && theme.backgroundImage !== localWallpaper) {
      nextBackgroundImage = localWallpaper;
      const cssUrl = `url(${JSON.stringify(localWallpaper)})`;
      nextDark['--bg-image'] = cssUrl;
      nextLight['--bg-image'] = cssUrl;
      themeChanged = true;
    }

    if (spec) {
      for (const [token, [legacyVal, nextVal]] of Object.entries(spec.dark)) {
        if (dark[token] === legacyVal) {
          nextDark[token] = nextVal;
          themeChanged = true;
        }
      }
      for (const [token, [legacyVal, nextVal]] of Object.entries(spec.light)) {
        if (light[token] === legacyVal) {
          nextLight[token] = nextVal;
          themeChanged = true;
        }
      }
    }

    if (!themeChanged) return theme;
    changed = true;
    return {
      ...theme,
      name: nextName,
      backgroundImage: nextBackgroundImage,
      tokens: {
        dark: nextDark,
        light: nextLight,
      },
    };
  });
  if (changed) {
    try {
      localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(updated));
    } catch {}
  }
  return updated;
}

function readCustomThemes(): ThemePreset[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CUSTOM_THEMES_KEY) || '[]');
    return Array.isArray(parsed) ? migrateLegacyCustomThemes(parsed.filter(isValidThemePreset)) : [];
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
    (p.backgroundImage === undefined || isBackgroundImageUrl(p.backgroundImage));
}

function haveEqualTokenKeys(tokens: ThemePreset['tokens']): boolean {
  return haveEqualKeys(tokens.dark, tokens.light);
}

function haveEqualKeys(dark: object, light: object): boolean {
  const darkKeys = Object.keys(dark).sort();
  const lightKeys = Object.keys(light).sort();
  return darkKeys.length === lightKeys.length && darkKeys.every((key, index) => key === lightKeys[index]);
}

const SAFE_LOCAL_WALLPAPER_REGEX = /^\/theme-wallpapers\/[a-z0-9._-]+\.(?:png|jpe?g|webp)$/i;

function isBackgroundImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (SAFE_LOCAL_WALLPAPER_REGEX.test(value)) return true;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); }
  catch { return false; }
}

function resolveBackgroundImageHref(value: string): string {
  return SAFE_LOCAL_WALLPAPER_REGEX.test(value) ? value : new URL(value).href;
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
  const wallpaperToken = input.backgroundImage ? `url(${JSON.stringify(resolveBackgroundImageHref(input.backgroundImage))})` : undefined;
  const safe = {
    ...input,
    icon: 'fa-solid fa-palette',
    ...(wallpaperToken ? { tokens: {
      dark: { ...input.tokens.dark, '--bg-image': wallpaperToken },
      light: { ...input.tokens.light, '--bg-image': wallpaperToken },
    } } : {}),
  };
  persistCustomThemes([...themes, safe]);
  return safe;
}

export function getCustomThemeIds(): string[] {
  return readCustomThemes().map((p) => p.id);
}

export function mergeStoredCustomThemes(serialized: string): void {
  try {
    const incoming: unknown = JSON.parse(serialized);
    if (!Array.isArray(incoming)) return;
    const validIncoming = incoming.filter(isValidThemePreset);
    if (validIncoming.length === 0) return;
    const current = readCustomThemes();
    const existingIds = new Set(current.map((p) => p.id));
    const missing = validIncoming.filter((p) => !existingIds.has(p.id));
    if (missing.length > 0) {
      persistCustomThemes([...current, ...missing]);
    }
  } catch {}
}

export function ensureKnownThemePreset(id: unknown): boolean {
  if (typeof id !== 'string' || !id) return false;
  if (isThemePresetId(id)) return true;
  const shopPreset = findShopThemePresetById(id);
  if (!shopPreset) return false;
  try {
    importThemePreset(shopPreset);
    return true;
  } catch {
    return isThemePresetId(id);
  }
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
  persistCustomThemes(remaining);
  return true;
}

export function getThemePreset(id: string | null | undefined): ThemePreset {
  return (id && getAllThemePresets().find((p) => p.id === id)) || classicTheme;
}
