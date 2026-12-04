import type { ThemePreset } from '../types';

/**
 * Tema Clássico — identidade original do Concord.
 *
 * Não sobrescreve NENHUM token: os valores vêm integralmente de `index.css`
 * (`:root` / `[data-theme="dark"]` / `[data-theme="light"]`), garantindo
 * preservação 100% fiel do visual original em ambos os modos.
 */
export const classicTheme: ThemePreset = {
  id: 'classic',
  name: 'Clássico',
  description: 'Grafite neutro com azul ardósia sóbrio. A identidade original do Concord.',
  tagline: 'Original Concord',
  icon: 'fa-solid fa-layer-group',
  preview: {
    dark: {
      background: '#111214',
      surface: '#16181b',
      elevated: '#1c1f24',
      accent: '#46638a',
      accentAlt: '#d99b2e',
      highlight: '#8aa7cc',
      text: '#f2f3f5',
      muted: '#8b909a',
    },
    light: {
      background: '#e7e8eb',
      surface: '#f0f1f3',
      elevated: '#ffffff',
      accent: '#3b5578',
      accentAlt: '#b45309',
      highlight: '#334b6b',
      text: '#111214',
      muted: '#5b606b',
    },
  },
  tokens: {
    dark: {},
    light: {},
  },
};
