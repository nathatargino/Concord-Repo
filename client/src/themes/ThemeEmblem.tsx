import { useId } from 'react';
import type { ThemeEmblemKind } from './types';
import { useThemePreferences } from './useThemePreferences';
import styles from './ThemeEmblem.module.css';

/* ==========================================================================
   ARTE TEMÁTICA — VICE CITY
   Sol retrô listrado sobre céu de pôr do sol, linha do oceano em ciano e
   silhueta de palmeiras (Art Déco / horizonte de Ocean Drive).
   ========================================================================== */

interface ArtProps {
  className?: string;
  /** Exibe o monograma "VI" em estilo Art Déco. */
  monogram?: boolean;
  /** Arredondamento do fundo (em unidades do viewBox 64x64). */
  radius?: number;
}

export function ViceCityArt({ className, monogram = false, radius = 14 }: ArtProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const sky = `vc-sky-${uid}`;
  const sun = `vc-sun-${uid}`;
  const stripes = `vc-stripes-${uid}`;
  const mono = `vc-mono-${uid}`;

  return (
    <svg className={className} viewBox="0 0 64 64" role="img" aria-label="Vice City" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1c1238" />
          <stop offset="0.38" stopColor="#6a2170" />
          <stop offset="0.66" stopColor="#e84a8a" />
          <stop offset="0.86" stopColor="#f58a4b" />
          <stop offset="1" stopColor="#f7a45a" />
        </linearGradient>
        <linearGradient id={sun} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe1a1" />
          <stop offset="0.55" stopColor="#f7a45a" />
          <stop offset="1" stopColor="#f25c9a" />
        </linearGradient>
        <linearGradient id={mono} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff4e6" />
          <stop offset="1" stopColor="#ffd0e2" />
        </linearGradient>
        <mask id={stripes}>
          <rect width="64" height="64" fill="#fff" />
          <rect x="0" y="38" width="64" height="1.4" fill="#000" />
          <rect x="0" y="42" width="64" height="1.9" fill="#000" />
          <rect x="0" y="46" width="64" height="2.4" fill="#000" />
        </mask>
      </defs>

      <rect width="64" height="64" rx={radius} fill={`url(#${sky})`} />
      <circle cx="30" cy="44" r="15" fill={`url(#${sun})`} mask={`url(#${stripes})`} />

      {/* Oceano */}
      <rect x="0" y="50" width="64" height="14" fill="#140c2a" opacity="0.88" />
      <rect x="0" y="50" width="64" height="1" fill="#38bdf8" opacity="0.9" />
      <rect x="10" y="54" width="18" height="0.8" fill="#38bdf8" opacity="0.45" />
      <rect x="34" y="57" width="14" height="0.8" fill="#38bdf8" opacity="0.35" />

      {/* Palmeira principal */}
      <g fill="#120a22">
        <path d="M45 52 C44.2 42 43.2 33 42 23.5 L43.6 23.3 C45 33 46.2 42 47.4 52 Z" />
        <path d="M42.6 23.6 C38 18.6 31 18.4 25.6 22.4 C31.4 20.6 36.8 21.4 42.4 25 Z" />
        <path d="M42.6 23.6 C40 15.8 34.6 12.6 28.6 12.8 C34.4 15.6 38.6 19 42 25 Z" />
        <path d="M42.8 23.4 C45.8 15.8 51.4 13.6 57.2 15.6 C51.4 16.6 46.6 19.6 43.2 25 Z" />
        <path d="M43 23.6 C48.6 19.6 55.4 20.6 59.4 25.8 C53.6 22.8 48.6 22.8 43.2 25.4 Z" />
        <path d="M42.8 23.6 C43.6 17.6 42.6 12.6 39.6 8.8 C43.6 11.8 45 17.6 43.4 24.2 Z" />
      </g>

      {/* Palmeira secundária (menor, ao fundo) */}
      <g fill="#120a22" opacity="0.85">
        <path d="M14 52 C14.4 45 15.2 39 16.4 33 L17.6 33.2 C16.6 39 16 45 15.8 52 Z" />
        <path d="M16.9 33.1 C13.6 29.6 9 29.4 5.4 32 C9.4 31 13 31.4 16.8 34 Z" />
        <path d="M17 33 C18.8 28 22.6 26.4 26.6 27.6 C22.6 28.4 19.6 30.4 17.4 34 Z" />
        <path d="M16.9 33 C15.6 28.4 12.6 26 8.8 25.6 C12.6 27.6 15 30.2 16.6 34 Z" />
      </g>

      {monogram && (
        <text
          x="32"
          y="30"
          textAnchor="middle"
          fontFamily="'Space Grotesk', 'Inter', sans-serif"
          fontWeight="700"
          fontSize="19"
          letterSpacing="1"
          fill={`url(#${mono})`}
          opacity="0.96"
        >
          VI
        </text>
      )}
    </svg>
  );
}

export function MinecraftArt({ className, radius = 0 }: ArtProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Minecraft"
      xmlns="http://www.w3.org/2000/svg"
      shapeRendering="crispEdges"
    >
      {/* Fundo bloco de terra */}
      <rect width="64" height="64" rx={radius} fill="#6b4628" />
      {/* Textura pixelada da terra */}
      <rect x="8" y="24" width="8" height="8" fill="#59381f" />
      <rect x="24" y="32" width="8" height="8" fill="#59381f" />
      <rect x="48" y="24" width="8" height="8" fill="#59381f" />
      <rect x="16" y="48" width="8" height="8" fill="#59381f" />
      <rect x="40" y="48" width="8" height="8" fill="#59381f" />
      <rect x="32" y="24" width="8" height="8" fill="#7c5332" />
      <rect x="8" y="40" width="8" height="8" fill="#7c5332" />
      <rect x="48" y="40" width="8" height="8" fill="#7c5332" />
      <rect x="32" y="56" width="8" height="8" fill="#4b2f19" />
      <rect x="56" y="56" width="8" height="8" fill="#4b2f19" />
      <rect x="0" y="56" width="8" height="8" fill="#4b2f19" />
      {/* Camada superior de grama pixelada */}
      <rect x="0" y="0" width="64" height="16" fill="#5ea832" />
      <rect x="0" y="0" width="16" height="8" fill="#70c73c" />
      <rect x="24" y="0" width="16" height="8" fill="#70c73c" />
      <rect x="48" y="0" width="8" height="8" fill="#80ff20" />
      <rect x="8" y="8" width="8" height="8" fill="#4d8f27" />
      <rect x="32" y="8" width="8" height="8" fill="#4d8f27" />
      {/* Borda dentada da grama sobre a terra */}
      <rect x="0" y="16" width="8" height="8" fill="#5ea832" />
      <rect x="16" y="16" width="8" height="12" fill="#4d8f27" />
      <rect x="24" y="16" width="8" height="8" fill="#5ea832" />
      <rect x="40" y="16" width="8" height="12" fill="#4d8f27" />
      <rect x="56" y="16" width="8" height="8" fill="#5ea832" />
      {/* Brilho sutil de minério de diamante no canto inferior */}
      <rect x="24" y="44" width="6" height="6" fill="#38e2d8" />
      <rect x="30" y="40" width="4" height="4" fill="#7ef7ef" />
      {/* Bevel pixelado */}
      <rect x="0" y="0" width="64" height="3" fill="rgba(255,255,255,0.28)" />
      <rect x="0" y="61" width="64" height="3" fill="rgba(0,0,0,0.38)" />
    </svg>
  );
}

const ART_BY_KIND: Record<ThemeEmblemKind, { label: string; Art: typeof ViceCityArt }> = {
  'vice-city': { label: 'Vice City', Art: ViceCityArt },
  minecraft: { label: 'Minecraft', Art: MinecraftArt },
};

interface ThemeEmblemProps {
  /** 'badge' = ícone quadrado compacto; 'pill' = ícone + nome do tema. */
  variant?: 'badge' | 'pill';
  className?: string;
}

/**
 * Emblema temático discreto. Renderiza `null` quando o preset ativo não
 * possui emblema (ex.: Clássico), garantindo zero alteração no DOM original.
 */
export function ThemeEmblem({ variant = 'badge', className }: ThemeEmblemProps) {
  const { presetDef } = useThemePreferences();
  if (!presetDef.emblem) return null;
  const entry = ART_BY_KIND[presetDef.emblem];
  if (!entry) return null;
  const { Art, label } = entry;

  if (variant === 'pill') {
    return (
      <span className={`${styles.pill} ${className || ''}`} title={`Tema ${label}`}>
        <Art className={styles.pillArt} radius={32} />
        <span className={styles.pillLabel}>{label}</span>
      </span>
    );
  }

  return (
    <span className={`${styles.badge} ${className || ''}`} title={`Tema ${label}`} aria-label={`Tema ${label}`}>
      <Art className={styles.badgeArt} radius={12} monogram />
    </span>
  );
}
