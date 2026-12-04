import React from 'react';
import {
  THEME_PRESETS,
  applyThemePreferences,
  useThemePreferences,
  type ThemeMode,
  type ThemePreferences,
  type ThemePreset,
} from '../themes';
import { ThemeEmblem, ViceCityArt } from '../themes/ThemeEmblem';
import { saveUserSettingsToCloud } from '../lib/supabase';
import styles from './ThemeSettingsPanel.module.css';

const MODE_OPTIONS: { id: ThemeMode; label: string; icon: string; hint: string }[] = [
  { id: 'dark', label: 'Escuro', icon: 'fa-solid fa-moon', hint: 'Superfícies profundas' },
  { id: 'light', label: 'Claro', icon: 'fa-solid fa-sun', hint: 'Superfícies iluminadas' },
];

function persistPreferences(next: ThemePreferences) {
  saveUserSettingsToCloud({ theme: next.mode, themePreset: next.preset }).catch(() => {});
}

interface PresetCardProps {
  preset: ThemePreset;
  mode: ThemeMode;
  active: boolean;
  onSelect: () => void;
}

function PresetCard({ preset, mode, active, onSelect }: PresetCardProps) {
  const p = preset.preview[mode];
  const gradient = preset.previewGradient?.[mode];
  const cardVars = {
    '--pv-bg': p.background,
    '--pv-surface': p.surface,
    '--pv-elevated': p.elevated,
    '--pv-accent': p.accent,
    '--pv-accent-alt': p.accentAlt,
    '--pv-highlight': p.highlight,
    '--pv-text': p.text,
    '--pv-muted': p.muted,
    '--pv-ring': gradient ? `linear-gradient(135deg, ${p.accent}, ${p.accentAlt}, ${p.highlight})` : p.accent,
  } as React.CSSProperties;

  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      className={`${styles.presetCard} ${active ? styles.presetCardActive : ''} ${gradient ? styles.presetCardGradient : ''}`}
      style={cardVars}
      onClick={onSelect}
      title={`${preset.name} — ${preset.description}`}
    >
      {/* Miniatura da interface com a paleta do tema no modo atual */}
      <div className={styles.preview} aria-hidden="true">
        <div className={styles.pvRail}>
          <span className={styles.pvRailDot} />
          <span className={styles.pvRailDotAccent} />
          <span className={styles.pvRailDot} />
        </div>
        <div className={styles.pvSidebar}>
          <span className={styles.pvLineStrong} />
          <span className={styles.pvChannelActive} />
          <span className={styles.pvLine} />
          <span className={styles.pvLine} />
        </div>
        <div className={styles.pvMain}>
          <div className={styles.pvHeader} style={gradient ? { background: gradient } : undefined}>
            {preset.emblem === 'vice-city' && <ViceCityArt className={styles.pvArt} radius={0} />}
          </div>
          <div className={styles.pvMessages}>
            <span className={styles.pvMsg}>
              <i className={styles.pvAvatar} />
              <i className={styles.pvMsgLine} />
            </span>
            <span className={styles.pvMsg}>
              <i className={styles.pvAvatarAlt} />
              <i className={styles.pvMsgLineShort} />
            </span>
          </div>
          <div className={styles.pvComposer}>
            <i className={styles.pvVoiceDot} />
            <i className={styles.pvButton} />
          </div>
        </div>
      </div>

      <div className={styles.cardBody}>
        <div className={styles.cardTitleRow}>
          <span className={styles.cardIcon}>
            <i className={preset.icon} />
          </span>
          <span className={styles.cardTitle}>{preset.name}</span>
          {active && <i className={`fa-solid fa-circle-check ${styles.cardCheck}`} />}
        </div>
        <span className={styles.cardDesc}>{preset.description}</span>
        <div className={styles.cardFooter}>
          <div className={styles.swatches}>
            <i style={{ background: p.accent }} />
            <i style={{ background: p.accentAlt }} />
            <i style={{ background: p.highlight }} />
            <i style={{ background: p.elevated }} />
          </div>
          {preset.tagline && (
            <span className={`${styles.tagline} ${gradient ? styles.taglineGradient : ''}`}>{preset.tagline}</span>
          )}
        </div>
      </div>
    </button>
  );
}

/**
 * Seletor de Aparência: Preset de Tema (Clássico, Vice City, ...) e
 * Modo (Escuro / Claro) como eixos independentes, aplicados em tempo real
 * e persistidos localmente, no Electron e na conta.
 */
export function ThemeSettingsPanel() {
  const { preset, mode, presetDef } = useThemePreferences();

  const select = (prefs: Partial<ThemePreferences>) => {
    const next = applyThemePreferences(prefs);
    persistPreferences(next);
  };

  return (
    <div className={styles.root}>
      <div className={styles.headerRow}>
        <label className={styles.label}>Tema do Aplicativo</label>
        <ThemeEmblem variant="pill" />
      </div>

      <div className={styles.presetGrid} role="radiogroup" aria-label="Preset de tema">
        {THEME_PRESETS.map((p) => (
          <PresetCard
            key={p.id}
            preset={p}
            mode={mode}
            active={p.id === preset}
            onSelect={() => select({ preset: p.id })}
          />
        ))}
      </div>

      <label className={styles.label}>Aparência</label>
      <div className={styles.modeSwitch} role="radiogroup" aria-label="Modo de cor">
        {MODE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={mode === opt.id}
            className={`${styles.modeBtn} ${mode === opt.id ? styles.modeBtnActive : ''}`}
            onClick={() => select({ mode: opt.id })}
          >
            <i className={opt.icon} />
            <span className={styles.modeLabel}>{opt.label}</span>
            <span className={styles.modeHint}>{opt.hint}</span>
          </button>
        ))}
      </div>
      <span className={styles.footnote}>
        {presetDef.name} · {mode === 'dark' ? 'Modo Escuro' : 'Modo Claro'} — aplicado instantaneamente e salvo neste dispositivo e na sua conta.
      </span>
    </div>
  );
}
