import React, { useEffect, useRef, useState } from 'react';
import {
  CUSTOM_THEMES_CHANGED_EVENT,
  getAllThemePresets,
  importThemePreset,
  isCustomThemePreset,
  removeThemePreset,
  applyThemePreferences,
  useThemePreferences,
  type ThemeMode,
  type ThemePreferences,
  type ThemePreset,
} from '../themes';
import { ThemeEmblem, ViceCityArt } from '../themes/ThemeEmblem';
import { saveUserSettingsToCloud } from '../lib/supabase';
import styles from './ThemeSettingsPanel.module.css';
import toast from 'react-hot-toast';

function downloadThemeTemplate() {
  const link = document.createElement('a');
  link.href = `${import.meta.env.BASE_URL}concord-theme-example.json`;
  link.download = 'concord-theme-example.json';
  link.click();
}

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
  onDelete?: () => void;
}

function PresetCard({ preset, mode, active, onSelect, onDelete }: PresetCardProps) {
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
    <div className={styles.presetCardWrap}>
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
    {onDelete && <button type="button" className={styles.deleteThemeButton} onClick={onDelete} title={`Excluir tema ${preset.name}`} aria-label={`Excluir tema ${preset.name}`}><i className="fa-solid fa-trash" /></button>}
    </div>
  );
}

/**
 * Seletor de Aparência: Preset de Tema (Clássico, Vice City, ...) e
 * Modo (Escuro / Claro) como eixos independentes, aplicados em tempo real
 * e persistidos localmente, no Electron e na conta.
 */
export function ThemeSettingsPanel() {
  const { preset, mode, presetDef } = useThemePreferences();
  const fileInput = useRef<HTMLInputElement>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const syncCustomThemes = () => setRefresh((value) => value + 1);
    window.addEventListener(CUSTOM_THEMES_CHANGED_EVENT, syncCustomThemes);
    return () => window.removeEventListener(CUSTOM_THEMES_CHANGED_EVENT, syncCustomThemes);
  }, []);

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

      <div className={styles.importActions}>
        <button type="button" className={styles.actionButton} onClick={() => fileInput.current?.click()}><i className="fa-solid fa-file-import" /> Importar tema</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={async (event) => {
          const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
          try { const parsed: unknown = JSON.parse(await file.text()); const imported = importThemePreset(parsed); setRefresh((value) => value + 1); select({ preset: imported.id }); toast.success(`Tema “${imported.name}” importado.`); }
          catch (error) { toast.error(error instanceof Error ? error.message : 'Não foi possível importar o tema.'); }
        }} />
        <button type="button" className={styles.helpButton} onClick={() => setShowGuide(!showGuide)}><i className="fa-regular fa-circle-question" /> Como criar um tema</button>
      </div>
      {showGuide && <div className={styles.guide}>
        <strong>Como criar um tema</strong>
        <ol><li>Baixe o JSON de exemplo e edite nome, descrição, identificador e cores.</li><li>Use um identificador único em letras minúsculas, números e hífens.</li><li>Preencha as paletas <code>preview.dark/light</code> e tokens CSS em <code>tokens.dark/light</code>.</li><li>Opcionalmente, informe em <code>backgroundImage</code> um link direto HTTP ou HTTPS para uma imagem. O endereço deve ser público e acessível ao app.</li><li>Salve como JSON e importe pelo botão acima. O tema fica salvo neste dispositivo; temas importados também podem ser excluídos pelo ícone de lixeira.</li></ol>
        <p>Você também pode pedir ao seu agente: “Crie um tema Concord em JSON seguindo o arquivo de exemplo. Defina id único, nome, descrição, paleta de preview para dark e light, e tokens CSS dark e light. Retorne somente JSON válido, sem blocos markdown.”</p>
        <p>Mantenha as mesmas chaves em <code>tokens.dark</code> e <code>tokens.light</code>. Use valores <code>rgba()</code> nos tokens de superficie para revelar a imagem; substitua a URL de exemplo em <code>backgroundImage</code> e <code>--bg-image</code>. <code>--wallpaper-tint</code> ajusta a camada de contraste da imagem.</p>
        <p>Tambem ajuste bordas com <code>--border-subtle/default/strong/card</code>, estados com <code>--bg-hover</code> e <code>--bg-active</code>, e cores de status com <code>--success-*</code>, <code>--danger-*</code> e <code>--warning-*</code>. O importador exige JSON valido e as mesmas chaves nos modos dark/light.</p>
        <details className={styles.tokenMap}><summary>Onde os tokens de superficie sao aplicados</summary><ul><li><code>--surface-rail</code> e <code>--surface-rail-item</code>: barra lateral esquerda e botoes de icone, em <code>ServerRail.module.css</code>.</li><li><code>--surface-sidebar</code>, <code>--surface-server-header</code>, <code>--surface-user-footer</code>, <code>--surface-user-controls</code>: painel lateral, cabecalho do servidor e rodape/botoes do usuario, em <code>Sidebar.module.css</code>.</li><li><code>--surface-channel-bar</code>, <code>--surface-chat</code>, <code>--surface-composer-area</code>, <code>--surface-composer</code>, <code>--surface-button</code>: cabecalho do canal, area de mensagens e campo/botoes de digitacao, em <code>ChatPanel.module.css</code>.</li><li><code>--surface-media-panel</code>, <code>--surface-media-tabs</code>, <code>--surface-media-input</code>, <code>--surface-media-card</code>, <code>--surface-media-button</code>, <code>--surface-media-action</code>: painel, seletores YouTube/Netflix/Prime/Crunchyroll, busca, fila e botoes, em <code>MusicPanel.module.css</code>.</li><li><code>--surface-hub</code> e <code>--surface-card</code>: fundo principal do Hub, cards de atalhos, amizades, salas e controles embutidos em <code>App.module.css</code> e <code>HomeHub.module.css</code>.</li><li><code>--surface-audio-panel</code>, <code>--surface-audio-card</code>, <code>--surface-audio-control</code> e <code>--surface-audio-hover</code>: painel Controle de Áudio, cartão de supressão de ruído e controles em <code>AudioControls.module.css</code>.</li><li><code>--surface-card</code>, <code>--surface-input</code>, <code>--surface-popover</code>: modais, campos e menus globais, em <code>index.css</code> e <code>Sidebar.module.css</code>.</li><li><code>--bg-image</code> e <code>--wallpaper-tint</code>: imagem de fundo e camada de contraste em <code>App.module.css</code>; use um valor rgba() com alpha baixo para o wallpaper ficar visível.</li></ul></details>
        <button type="button" className={styles.actionButton} onClick={downloadThemeTemplate}><i className="fa-solid fa-download" /> Baixar arquivo de exemplo</button>
      </div>}
      <div className={styles.presetGrid} role="radiogroup" aria-label="Preset de tema" key={refresh}>
        {getAllThemePresets().map((p) => (
          <PresetCard
            key={p.id}
            preset={p}
            mode={mode}
            active={p.id === preset}
            onSelect={() => select({ preset: p.id })}
            onDelete={isCustomThemePreset(p.id) ? () => {
              if (!window.confirm(`Excluir o tema “${p.name}”?`)) return;
              removeThemePreset(p.id);
              setRefresh((value) => value + 1);
              select({ preset: preset === p.id ? 'classic' : preset });
              toast.success(`Tema “${p.name}” excluído.`);
            } : undefined}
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
