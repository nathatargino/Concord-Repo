/* ==========================================================================
   CONCORD THEME SYSTEM — TIPOS
   Dois eixos independentes e persistidos:
     1. Preset de Tema (identidade visual): 'classic', 'vice-city', ...
     2. Modo / Polaridade (aparência): 'dark' | 'light'
   ========================================================================== */

export type ThemeMode = 'dark' | 'light';

/** Mapa de variáveis CSS (`--token`) → valor. Sobrescreve os tokens base do index.css. */
export type ThemeTokens = Partial<Record<`--${string}`, string>>;

/** Cores usadas para desenhar a miniatura de pré-visualização do tema nas Configurações. */
export interface ThemePreviewPalette {
  /** Fundo do app (rail / base) */
  background: string;
  /** Sidebar / superfícies secundárias */
  surface: string;
  /** Cards / área de chat */
  elevated: string;
  /** Acento principal */
  accent: string;
  /** Acento secundário (quente) */
  accentAlt: string;
  /** Destaque pontual (ex.: ciano oceano) */
  highlight: string;
  /** Texto principal */
  text: string;
  /** Texto secundário */
  muted: string;
}

/** Arte temática opcional exibida apenas quando o preset está ativo. */
export type ThemeEmblemKind = 'vice-city' | 'minecraft';

export interface ThemePreset {
  /** Identificador estável persistido (localStorage / Electron / Supabase). */
  id: string;
  /** Nome exibido ao usuário. */
  name: string;
  /** Descrição curta exibida no card de seleção. */
  description: string;
  /** Subtítulo/assinatura temática opcional (microdetalhe tipográfico). */
  tagline?: string;
  /** Ícone Font Awesome (ex.: 'fa-solid fa-palette'). */
  icon: string;
  /** Paleta para a miniatura de pré-visualização, por modo. */
  preview: Record<ThemeMode, ThemePreviewPalette>;
  /** Gradiente CSS opcional usado no banner do card de pré-visualização. */
  previewGradient?: Record<ThemeMode, string>;
  /**
   * Tokens que sobrescrevem o design system base para cada modo.
   * Um objeto vazio significa "usar exatamente os tokens base do index.css".
   */
  tokens: Record<ThemeMode, ThemeTokens>;
  /** Emblema/arte temática opcional (renderizado por <ThemeEmblem />). */
  emblem?: ThemeEmblemKind;
  /** Optional HTTP(S) image URL used as the app background. */
  backgroundImage?: string;
}

export interface ThemePreferences {
  preset: string;
  mode: ThemeMode;
}
