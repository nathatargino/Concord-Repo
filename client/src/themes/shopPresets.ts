import type { ThemePreset } from './types';
import cosmosTheme from './shopAssets/cosmos.json';
import oceanoTheme from './shopAssets/oceano.json';
import nekoSakuraTheme from './shopAssets/neko-sakura.json';
import winxTheme from './shopAssets/winx.json';
import valorantNeonTheme from './shopAssets/valorant-neon.json';
import viperValorantTheme from './shopAssets/viper-valorant.json';
import panteraNegraNeonTheme from './shopAssets/pantera-negra-neon.json';
import minecraftTheme from './shopAssets/minecraft.json';
import gtaTheme from './shopAssets/gta.json';

export type ShopProduct = {
  id: string;
  name: string;
  description: string;
  price: number;
  free: boolean;
  preview: string;
  colors: {
    background: string;
    surface: string;
    elevated: string;
    accent: string;
    accentAlt: string;
    highlight: string;
    text: string;
    muted: string;
  };
  wallpaper?: string;
  preset?: ThemePreset;
};

export const SHOP_PRODUCTS: ShopProduct[] = [
  { id: 'aurora-gratis', name: 'Aurora Boreal', description: 'Azuis noturnos, verde aurora e superfícies translúcidas.', price: 0, free: true, preview: 'linear-gradient(135deg,#101d2b,#127c73 58%,#b1f4d4)', wallpaper: 'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1920&q=85', colors: { background: '#10202a', surface: 'rgba(15, 31, 43, .46)', elevated: 'rgba(24, 48, 59, .72)', accent: '#36cbb2', accentAlt: '#b5f2d3', highlight: '#8be5e1', text: '#f1fff9', muted: '#a6c8c3' } },
  { id: 'lavanda-gratis', name: 'Lavanda', description: 'Uma paleta clara e tranquila em lilás e ameixa.', price: 0, free: true, preview: 'linear-gradient(135deg,#f7efff,#c2a9f3 58%,#7347a8)', wallpaper: 'https://images.unsplash.com/photo-1490750967868-88aa4486c946?auto=format&fit=crop&w=1920&q=85', colors: { background: '#f2eafb', surface: 'rgba(249, 244, 255, .52)', elevated: 'rgba(255, 251, 255, .8)', accent: '#8355c7', accentAlt: '#bd6ca9', highlight: '#417eaa', text: '#2d1c3b', muted: '#695876' } },
  { id: cosmosTheme.id, name: cosmosTheme.name, description: cosmosTheme.description, price: 0, free: true, preview: 'linear-gradient(135deg,#0c1029,#777bff 58%,#4de2df)', wallpaper: cosmosTheme.backgroundImage, colors: { ...cosmosTheme.preview.dark }, preset: cosmosTheme as ThemePreset },
  { id: oceanoTheme.id, name: oceanoTheme.name, description: oceanoTheme.description, price: 0, free: true, preview: 'linear-gradient(135deg,#081d2a,#21abc3 58%,#73e4d3)', wallpaper: oceanoTheme.backgroundImage, colors: { ...oceanoTheme.preview.dark }, preset: oceanoTheme as ThemePreset },
  { id: gtaTheme.id, name: gtaTheme.name, description: gtaTheme.description, price: 0, free: true, preview: 'linear-gradient(135deg,#180e28,#ec4899 52%,#f59e0b)', wallpaper: gtaTheme.backgroundImage, colors: { ...gtaTheme.preview.dark, elevated: 'rgba(30, 19, 46, .88)' }, preset: gtaTheme as ThemePreset },
  { id: nekoSakuraTheme.id, name: nekoSakuraTheme.name, description: nekoSakuraTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#1c1226,#9c3471 58%,#ff6bb5)', wallpaper: nekoSakuraTheme.backgroundImage, colors: { ...nekoSakuraTheme.preview.dark, elevated: 'rgba(46, 28, 64, .84)' }, preset: nekoSakuraTheme as ThemePreset },
  { id: winxTheme.id, name: winxTheme.name, description: winxTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#12102a,#6d28d9 58%,#ff5cc8)', wallpaper: winxTheme.backgroundImage, colors: { ...winxTheme.preview.dark, elevated: 'rgba(34, 24, 72, .84)' }, preset: winxTheme as ThemePreset },
  { id: valorantNeonTheme.id, name: valorantNeonTheme.name, description: valorantNeonTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#120e24,#7c3aed 58%,#ff2e93)', wallpaper: valorantNeonTheme.backgroundImage, colors: { ...valorantNeonTheme.preview.dark, elevated: 'rgba(28, 18, 52, .84)' }, preset: valorantNeonTheme as ThemePreset },
  { id: viperValorantTheme.id, name: viperValorantTheme.name, description: viperValorantTheme.description, price: 15, free: false, preview: 'linear-gradient(135deg,#07140d,#059669 58%,#34d399)', wallpaper: viperValorantTheme.backgroundImage, colors: { ...viperValorantTheme.preview.dark, elevated: 'rgba(12, 34, 22, .86)' }, preset: viperValorantTheme as ThemePreset },
  { id: panteraNegraNeonTheme.id, name: panteraNegraNeonTheme.name, description: panteraNegraNeonTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#0b0718,#6b21a8 58%,#d946ef)', wallpaper: panteraNegraNeonTheme.backgroundImage, colors: { ...panteraNegraNeonTheme.preview.dark, elevated: 'rgba(22, 14, 42, .86)' }, preset: panteraNegraNeonTheme as ThemePreset },
  { id: minecraftTheme.id, name: minecraftTheme.name, description: minecraftTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#141714,#1E221E 52%,#3C8527)', wallpaper: minecraftTheme.backgroundImage, colors: { ...minecraftTheme.preview.dark, elevated: '#2A2F2A' }, preset: minecraftTheme as ThemePreset },
];

export function themeForShopProduct(product: ShopProduct): ThemePreset {
  if (product.preset) return product.preset;
  const makeTokens = (light: boolean): Record<string, string> => {
    const c = product.colors;
    const appBackground = light ? '#f2eafb' : c.background;
    const surface = light ? 'rgba(250, 248, 255, .56)' : c.surface;
    const card = light ? 'rgba(255, 255, 255, .78)' : c.elevated;
    return {
      '--bg-app': appBackground, '--bg-base': appBackground, '--bg-surface': surface, '--bg-surface-subtle': surface,
      '--bg-sidebar': surface, '--bg-rail': surface, '--bg-elevated': card, '--bg-card': card, '--bg-card-hover': card,
      '--bg-elevated-hover': card, '--bg-input': card, '--bg-input-hover': card, '--bg-image': `url("${product.wallpaper}")`,
      '--wallpaper-tint': light ? 'rgba(245, 240, 250, .28)' : 'rgba(7, 12, 23, .24)',
      '--surface-hub': surface, '--surface-chat': surface, '--surface-card': card, '--surface-card-hover': card,
      '--surface-audio-panel': surface, '--surface-audio-card': surface, '--surface-audio-control': card, '--surface-audio-hover': card,
      '--surface-rail': surface, '--surface-rail-item': card, '--surface-sidebar': surface, '--surface-server-header': surface,
      '--surface-user-footer': surface, '--surface-user-controls': card, '--surface-channel-bar': surface,
      '--surface-composer-area': surface, '--surface-composer': card, '--surface-media-panel': surface, '--surface-media-tabs': surface,
      '--surface-media-input': card, '--surface-media-card': card, '--surface-media-button': card, '--surface-media-action': c.accent,
      '--surface-button': card, '--surface-input': card, '--surface-popover': card,
      '--border-subtle': light ? 'rgba(69, 51, 92, .18)' : 'rgba(214, 226, 255, .16)',
      '--border-default': light ? 'rgba(69, 51, 92, .25)' : 'rgba(214, 226, 255, .25)',
      '--border-strong': c.accent, '--border-card': light ? 'rgba(69, 51, 92, .2)' : 'rgba(214, 226, 255, .2)',
      '--accent-primary': c.accent, '--accent-hover': c.accent, '--accent-bright': c.accentAlt, '--accent-text': c.accentAlt,
      '--accent-active': c.accent, '--accent-soft': `${c.accent}33`, '--accent-soft-hover': `${c.accent}55`, '--accent-border': `${c.accent}88`,
      '--accent-ring': `${c.accent}66`, '--accent-contrast': '#ffffff', '--text-primary': light ? '#2d1c3b' : c.text,
      '--text-main': light ? '#443850' : c.text, '--text-secondary': light ? '#443850' : c.text, '--text-muted': light ? '#695876' : c.muted, '--text-faint': c.muted,
      '--bg-hover': 'rgba(255,255,255,.08)', '--bg-active': 'rgba(255,255,255,.13)', '--bg-overlay': 'rgba(0,0,0,.6)',
    };
  };
  const makePreview = (light: boolean) => ({
    background: light ? '#f2eafb' : product.colors.background,
    surface: light ? '#f9f4ff' : product.colors.surface,
    elevated: light ? '#fff' : product.colors.elevated,
    accent: product.colors.accent,
    accentAlt: product.colors.accentAlt,
    highlight: product.colors.highlight,
    text: light ? '#2d1c3b' : product.colors.text,
    muted: product.colors.muted,
  });
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    icon: 'fa-solid fa-palette',
    backgroundImage: product.wallpaper,
    preview: { dark: makePreview(false), light: makePreview(true) },
    tokens: { dark: makeTokens(false), light: makeTokens(true) },
  };
}

export function findShopThemePresetById(id: string): ThemePreset | null {
  const product = SHOP_PRODUCTS.find((p) => p.id === id);
  return product ? themeForShopProduct(product) : null;
}
