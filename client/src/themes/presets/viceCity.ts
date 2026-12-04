import type { ThemePreset } from '../types';

/**
 * Tema Vice City — inspirado na estética de GTA VI / Vice City.
 *
 * Dark: anoitecer tropical (azul-noite + roxo-crepuscular) com acentos
 *       magenta pôr do sol, coral/dourado do entardecer e toques de ciano oceano.
 * Light: luz solar de Ocean Drive (areia / pêssego / off-white pastel) com
 *        magenta tropical, coral e turquesa calibrados para contraste AA.
 *
 * Notas de contraste:
 * - No modo escuro o preenchimento base dos botões usa #D13A78 (≈4.6:1 com texto
 *   branco, WCAG AA). Os tons #E84A8A / #F25C9A da paleta oficial aparecem em
 *   hover, destaques, textos de acento e gradientes.
 * - "Perigo" usa vermelho alaranjado (hue ≈ 3°) para nunca ser confundido com o
 *   magenta do acento (hue ≈ 335°). "Sucesso"/voz ativa permanece verde.
 *
 * Tokens extras exclusivos de presets temáticos (não existem no Clássico):
 *   --theme-gradient          Gradiente pôr do sol horizontal (magenta → coral → dourado)
 *   --theme-gradient-vertical Mesmo gradiente na vertical (barras/indicadores)
 *   --theme-gradient-text     Gradiente legível para textos de destaque
 *   --theme-glow              Brilho crepuscular muito sutil para superfícies
 *   --theme-highlight(-soft)  Ciano/turquesa oceano para indicadores secundários
 */
export const viceCityTheme: ThemePreset = {
  id: 'vice-city',
  name: 'Vice City',
  description: 'Pôr do sol tropical, neon magenta e oceano. Inspirado em GTA VI.',
  tagline: 'Bem-vindo a Leonida',
  icon: 'fa-solid fa-umbrella-beach',
  emblem: 'vice-city',
  preview: {
    dark: {
      background: '#0d0b14',
      surface: '#141122',
      elevated: '#1c1730',
      accent: '#e84a8a',
      accentAlt: '#f58a4b',
      highlight: '#38bdf8',
      text: '#f7f1f8',
      muted: '#a398b5',
    },
    light: {
      background: '#f2e4de',
      surface: '#f9efea',
      elevated: '#fff8f5',
      accent: '#c92a6d',
      accentAlt: '#d9652b',
      highlight: '#0e7490',
      text: '#2a1220',
      muted: '#6e5462',
    },
  },
  previewGradient: {
    dark: 'linear-gradient(180deg, #1c1238 0%, #5a1f63 34%, #e84a8a 64%, #f58a4b 84%, #f7a45a 100%)',
    light: 'linear-gradient(180deg, #ffd9c7 0%, #f7a45a 30%, #f25c9a 66%, #c92a6d 100%)',
  },
  tokens: {
    /* ───────────────────────── VICE CITY — DARK ───────────────────────── */
    dark: {
      /* Superfícies — anoitecer tropical */
      '--bg-app': '#0d0b14',
      '--bg-base': '#0d0b14',
      '--dark-base': '#0d0b14',
      '--bg-rail': '#0f0c19',
      '--bg-sidebar': '#141122',
      '--bg-surface': '#181428',
      '--bg-surface-subtle': '#120f1e',
      '--bg-elevated': '#1c1730',
      '--bg-elevated-hover': '#251e3d',
      '--bg-card': '#1c1730',
      '--bg-card-hover': '#231c3a',
      '--bg-input': '#110e1c',
      '--bg-input-hover': '#161224',
      '--bg-hover': 'rgba(255, 214, 235, 0.06)',
      '--bg-active': 'rgba(255, 214, 235, 0.11)',
      '--bg-overlay': 'rgba(6, 4, 12, 0.78)',
      '--bg-popover': '#1c1730',
      '--bg-media-stage': '#07060b',

      /* Bordas */
      '--border-subtle': '#241d38',
      '--border-default': '#2e2545',
      '--border-strong': '#463a63',
      '--border-card': '#2a2240',

      /* Acento principal — magenta pôr do sol */
      '--accent-primary': '#d13a78',
      '--accent-hover': '#e84a8a',
      '--accent-active': '#b82f68',
      '--accent-bright': '#f25c9a',
      '--accent-text': '#f7a1c4',
      '--accent-soft': 'rgba(232, 74, 138, 0.16)',
      '--accent-soft-hover': 'rgba(232, 74, 138, 0.26)',
      '--accent-border': 'rgba(242, 92, 154, 0.42)',
      '--accent-ring': 'rgba(232, 74, 138, 0.38)',
      '--accent-contrast': '#ffffff',
      '--neon-color': '#f25c9a',

      /* Acento quente — coral / dourado do entardecer */
      '--warm-accent': '#f58a4b',
      '--warm-accent-hover': '#f7a45a',
      '--warm-accent-text': '#f7a45a',
      '--warm-accent-soft': 'rgba(245, 138, 75, 0.13)',
      '--warm-accent-border': 'rgba(245, 138, 75, 0.34)',

      /* Semânticas — voz ativa (verde) e destrutivas (vermelho-alaranjado) */
      '--success-color': '#22c55e',
      '--success-hover': '#16a34a',
      '--success-text': '#4ade80',
      '--success-soft': 'rgba(34, 197, 94, 0.13)',
      '--success-border': 'rgba(34, 197, 94, 0.32)',

      '--danger-color': '#f2433a',
      '--danger-neon': '#f2433a',
      '--danger-hover': '#d9342b',
      '--danger-text': '#ff7a70',
      '--danger-soft': 'rgba(242, 67, 58, 0.13)',
      '--danger-border': 'rgba(242, 67, 58, 0.34)',

      '--warning-color': '#f59e0b',
      '--warning-text': '#fbbf5a',
      '--warning-soft': 'rgba(245, 158, 11, 0.12)',
      '--warning-border': 'rgba(245, 158, 11, 0.30)',

      /* Tipografia */
      '--text-primary': '#f7f1f8',
      '--text-main': '#d9cfe3',
      '--text-secondary': '#d9cfe3',
      '--text-muted': '#a398b5',
      '--text-faint': '#75698a',

      /* Scrollbars */
      '--scrollbar-track': 'transparent',
      '--scrollbar-thumb': 'rgba(242, 92, 154, 0.22)',
      '--scrollbar-thumb-hover': 'rgba(242, 92, 154, 0.40)',

      /* Sombras */
      '--shadow-sm': '0 1px 2px rgba(4, 2, 10, 0.34)',
      '--shadow-md': '0 6px 20px rgba(4, 2, 10, 0.46)',
      '--shadow-lg': '0 16px 40px rgba(4, 2, 10, 0.60)',

      /* Tokens temáticos exclusivos */
      '--theme-gradient': 'linear-gradient(90deg, #e84a8a 0%, #f58a4b 55%, #f7a45a 100%)',
      '--theme-gradient-vertical': 'linear-gradient(180deg, #f25c9a 0%, #f58a4b 60%, #f7a45a 100%)',
      '--theme-gradient-text': 'linear-gradient(90deg, #f25c9a 0%, #f7a45a 100%)',
      '--theme-glow': 'rgba(232, 74, 138, 0.10)',
      '--theme-highlight': '#38bdf8',
      '--theme-highlight-soft': 'rgba(56, 189, 248, 0.14)',
    },

    /* ───────────────────────── VICE CITY — LIGHT ──────────────────────── */
    light: {
      /* Superfícies — areia / pêssego / off-white pastel (Ocean Drive) */
      '--bg-app': '#f2e4de',
      '--bg-base': '#f2e4de',
      '--dark-base': '#f2e4de',
      '--bg-rail': '#ecdcd5',
      '--bg-sidebar': '#f9efea',
      '--bg-surface': '#fff8f5',
      '--bg-surface-subtle': '#f6eae4',
      '--bg-elevated': '#fffcfa',
      '--bg-elevated-hover': '#fbf1ec',
      '--bg-card': '#fffcfa',
      '--bg-card-hover': '#fcf3ef',
      '--bg-input': '#fffcfa',
      '--bg-input-hover': '#fff8f5',
      '--bg-hover': 'rgba(74, 22, 48, 0.055)',
      '--bg-active': 'rgba(74, 22, 48, 0.09)',
      '--bg-overlay': 'rgba(36, 14, 28, 0.46)',
      '--bg-popover': '#fffcfa',
      '--bg-media-stage': '#0d0b14',

      /* Bordas */
      '--border-subtle': '#ebd7cf',
      '--border-default': '#dec4ba',
      '--border-strong': '#b8968c',
      '--border-card': '#e8d2c9',

      /* Acento principal — magenta tropical (≈5.2:1 com branco) */
      '--accent-primary': '#c92a6d',
      '--accent-hover': '#b0225e',
      '--accent-active': '#961c50',
      '--accent-bright': '#b8255f',
      '--accent-text': '#a31f55',
      '--accent-soft': 'rgba(201, 42, 109, 0.10)',
      '--accent-soft-hover': 'rgba(201, 42, 109, 0.16)',
      '--accent-border': 'rgba(201, 42, 109, 0.32)',
      '--accent-ring': 'rgba(214, 51, 119, 0.24)',
      '--accent-contrast': '#ffffff',
      '--neon-color': '#d63377',

      /* Acento quente — coral pôr do sol */
      '--warm-accent': '#d9652b',
      '--warm-accent-hover': '#b9531f',
      '--warm-accent-text': '#a84a1a',
      '--warm-accent-soft': 'rgba(217, 101, 43, 0.11)',
      '--warm-accent-border': 'rgba(217, 101, 43, 0.30)',

      /* Semânticas */
      '--success-color': '#16a34a',
      '--success-hover': '#15803d',
      '--success-text': '#15803d',
      '--success-soft': 'rgba(22, 163, 74, 0.10)',
      '--success-border': 'rgba(22, 163, 74, 0.28)',

      '--danger-color': '#d92d20',
      '--danger-neon': '#d92d20',
      '--danger-hover': '#b42318',
      '--danger-text': '#b42318',
      '--danger-soft': 'rgba(217, 45, 32, 0.09)',
      '--danger-border': 'rgba(217, 45, 32, 0.28)',

      '--warning-color': '#d97706',
      '--warning-text': '#b45309',
      '--warning-soft': 'rgba(217, 119, 6, 0.10)',
      '--warning-border': 'rgba(217, 119, 6, 0.28)',

      /* Tipografia — ameixa profunda (AA/AAA sobre areia) */
      '--text-primary': '#2a1220',
      '--text-main': '#4a2f3d',
      '--text-secondary': '#4a2f3d',
      '--text-muted': '#6e5462',
      '--text-faint': '#85697a',

      /* Scrollbars */
      '--scrollbar-track': 'transparent',
      '--scrollbar-thumb': '#dec4ba',
      '--scrollbar-thumb-hover': '#b8968c',

      /* Sombras */
      '--shadow-sm': '0 1px 2px rgba(74, 22, 48, 0.07)',
      '--shadow-md': '0 6px 20px rgba(74, 22, 48, 0.10)',
      '--shadow-lg': '0 16px 40px rgba(74, 22, 48, 0.17)',

      /* Tokens temáticos exclusivos */
      '--theme-gradient': 'linear-gradient(90deg, #c92a6d 0%, #d9652b 60%, #e39a3b 100%)',
      '--theme-gradient-vertical': 'linear-gradient(180deg, #d63377 0%, #d9652b 65%, #e39a3b 100%)',
      '--theme-gradient-text': 'linear-gradient(90deg, #c92a6d 0%, #c2531c 100%)',
      '--theme-glow': 'rgba(247, 164, 90, 0.16)',
      '--theme-highlight': '#0e7490',
      '--theme-highlight-soft': 'rgba(14, 116, 144, 0.10)',
    },
  },
};
