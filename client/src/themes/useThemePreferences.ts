import { useSyncExternalStore } from 'react';
import type { ThemePreferences, ThemePreset } from './types';
import { getThemePreferences, subscribeTheme } from './engine';
import { getThemePreset } from './registry';

/**
 * Estado global reativo das preferências de tema (preset + modo).
 * Qualquer componente que use este hook re-renderiza ao trocar de tema,
 * inclusive quando a troca vem de outra janela (evento `storage`) ou da nuvem.
 */
export function useThemePreferences(): ThemePreferences & { presetDef: ThemePreset } {
  const prefs = useSyncExternalStore(subscribeTheme, getThemePreferences, getThemePreferences);
  return { ...prefs, presetDef: getThemePreset(prefs.preset) };
}
