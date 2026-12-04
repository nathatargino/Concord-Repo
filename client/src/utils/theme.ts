/**
 * Camada de compatibilidade: a lógica de temas vive em `src/themes/`.
 * Mantida para não quebrar imports existentes (`../utils/theme`).
 */
export type { ThemeMode } from '../themes/types';
export {
  applyTheme,
  applyThemePreset,
  applyThemePreferences,
  getStoredTheme,
  getStoredThemePreset,
  initTheme,
  toggleTheme,
} from '../themes/engine';
