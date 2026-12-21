import type { ThemeMode, ThemePreferences, ThemeTokens } from './types';
import {
  CUSTOM_THEMES_CHANGED_EVENT,
  DEFAULT_THEME_PRESET_ID,
  RETIRED_THEME_IDS,
  getAllThemePresets,
  getThemePreset,
  isThemePresetId,
} from './registry';

/* ==========================================================================
   THEME ENGINE
   - Persiste os dois eixos (preset + modo) no localStorage.
   - Aplica `data-theme` (modo) e `data-theme-preset` (preset) em <html>/<body>.
   - Injeta UMA folha de estilo gerada a partir do registro com os tokens de
     cada preset/modo. Trocar de tema = trocar atributos (instantâneo, sem
     re-render pesado).
   - Emite `concord:theme-changed` para sincronizar o estado global do app.
   ========================================================================== */

export const THEME_MODE_KEY = 'concord_theme';
export const THEME_PRESET_KEY = 'concord_theme_preset';
export const THEME_CHANGED_EVENT = 'concord:theme-changed';

const STYLE_ELEMENT_ID = 'concord-theme-presets';

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function normalizeMode(value: unknown): ThemeMode {
  return value === 'light' ? 'light' : 'dark';
}

export function normalizePreset(value: unknown): string {
  return isThemePresetId(value) ? value : DEFAULT_THEME_PRESET_ID;
}

export function getStoredTheme(): ThemeMode {
  return normalizeMode(readStorage(THEME_MODE_KEY));
}

export function getStoredThemePreset(): string {
  return normalizePreset(readStorage(THEME_PRESET_KEY));
}

/* ── Snapshot estável para useSyncExternalStore ── */
let currentPrefs: ThemePreferences = { preset: DEFAULT_THEME_PRESET_ID, mode: 'dark' };
let snapshotInitialized = false;

export function getThemePreferences(): ThemePreferences {
  if (!snapshotInitialized) {
    snapshotInitialized = true;
    currentPrefs = { preset: getStoredThemePreset(), mode: getStoredTheme() };
  }
  return currentPrefs;
}

/* ── Geração da folha de estilos dos presets ── */
function serializeTokens(tokens: ThemeTokens): string {
  return Object.entries(tokens)
    .filter(([, v]) => typeof v === 'string' && v.length > 0)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');
}

export function buildPresetStylesheet(): string {
  const blocks: string[] = [];
  for (const preset of getAllThemePresets()) {
    for (const mode of ['dark', 'light'] as const) {
      const body = serializeTokens(preset.tokens[mode]);
      if (!body && !preset.backgroundImage) continue; // Presets sem overrides (ex.: Clássico) usam o index.css puro
      const sel = `[data-theme-preset="${preset.id}"][data-theme="${mode}"]`;
      const wallpaperHref = preset.backgroundImage
        ? (preset.backgroundImage.startsWith('/') ? preset.backgroundImage : new URL(preset.backgroundImage).href)
        : '';
      const wallpaper = wallpaperHref ? `\n  --theme-wallpaper: url(${JSON.stringify(wallpaperHref)});` : '';
      blocks.push(`html${sel},\nbody${sel} {\n  color-scheme: ${mode};\n${body}${wallpaper}\n}`);
    }
  }
  return blocks.join('\n\n');
}

function ensurePresetStylesheet() {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = STYLE_ELEMENT_ID;
    el.setAttribute('data-concord', 'theme-presets');
    document.head.appendChild(el);
  }
  const css = buildPresetStylesheet();
  if (el.textContent !== css) el.textContent = css;
}

/* ── Aplicação ── */
export function applyThemePreferences(prefs: Partial<ThemePreferences>, persist = true): ThemePreferences {
  const base = getThemePreferences();
  const next: ThemePreferences = {
    preset: normalizePreset(prefs.preset ?? base.preset),
    mode: normalizeMode(prefs.mode ?? base.mode),
  };

  try {
    if (persist) {
      writeStorage(THEME_MODE_KEY, next.mode);
      writeStorage(THEME_PRESET_KEY, next.preset);
      if (typeof window !== 'undefined' && (window as any).electron?.savePreferences) {
        (window as any).electron.savePreferences({
          [THEME_MODE_KEY]: next.mode,
          [THEME_PRESET_KEY]: next.preset,
        });
      }
    }
    ensurePresetStylesheet();

    const root = document.documentElement;
    root.setAttribute('data-theme', next.mode);
    root.setAttribute('data-theme-preset', next.preset);
    root.style.colorScheme = next.mode;
    if (document.body) {
      document.body.setAttribute('data-theme', next.mode);
      document.body.setAttribute('data-theme-preset', next.preset);
    }
  } catch (err) {
    console.warn('Error applying theme:', err);
  }

  if (next.preset !== currentPrefs.preset || next.mode !== currentPrefs.mode) {
    currentPrefs = next;
  }

  try {
    window.dispatchEvent(
      new CustomEvent(THEME_CHANGED_EVENT, {
        detail: { theme: next.mode, mode: next.mode, preset: next.preset },
      }),
    );
  } catch {}

  return currentPrefs;
}

/** Compatível com a API anterior: altera apenas o modo, preservando o preset. */
export function applyTheme(mode: ThemeMode, persist = true) {
  applyThemePreferences({ mode }, persist);
}

/** Altera apenas o preset, preservando o modo. */
export function applyThemePreset(preset: string, persist = true) {
  applyThemePreferences({ preset }, persist);
}

export function toggleTheme(): ThemeMode {
  const next: ThemeMode = getThemePreferences().mode === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}

let storageListenerRegistered = false;

export function initTheme(): ThemeMode {
  snapshotInitialized = false;
  const rawStoredPreset = readStorage(THEME_PRESET_KEY);
  const needsFallbackPersist = Boolean(rawStoredPreset && (RETIRED_THEME_IDS.has(rawStoredPreset) || !isThemePresetId(rawStoredPreset)));
  const prefs = getThemePreferences();
  applyThemePreferences(prefs, needsFallbackPersist);
  if (!storageListenerRegistered && typeof window !== 'undefined') {
    storageListenerRegistered = true;
    window.addEventListener('storage', (e: StorageEvent) => {
      if (e.key === THEME_MODE_KEY && (e.newValue === 'light' || e.newValue === 'dark')) {
        applyThemePreferences({ mode: e.newValue }, false);
      } else if (e.key === THEME_PRESET_KEY && isThemePresetId(e.newValue)) {
        applyThemePreferences({ preset: e.newValue }, false);
      }
    });
    window.addEventListener(CUSTOM_THEMES_CHANGED_EVENT, () => {
      ensurePresetStylesheet();
    });
  }
  return prefs.mode;
}

export function subscribeTheme(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(THEME_CHANGED_EVENT, callback);
  return () => window.removeEventListener(THEME_CHANGED_EVENT, callback);
}

export { getThemePreset };
