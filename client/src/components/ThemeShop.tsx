import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SERVER_URL } from '../config';
import { supabase } from '../lib/supabase';
import { applyThemePreferences, getThemePreferences, THEME_CHANGED_EVENT } from '../themes/engine';
import { importThemePreset, isCustomThemePreset, setPreviewThemePreset } from '../themes/registry';
import type { ThemePreset } from '../themes/types';
import cosmosTheme from '../themes/shopAssets/cosmos.json';
import oceanoTheme from '../themes/shopAssets/oceano.json';
import nekoSakuraTheme from '../themes/shopAssets/neko-sakura.json';
import winxTheme from '../themes/shopAssets/winx.json';
import valorantNeonTheme from '../themes/shopAssets/valorant-neon.json';
import viperValorantTheme from '../themes/shopAssets/viper-valorant.json';
import panteraNegraNeonTheme from '../themes/shopAssets/pantera-negra-neon.json';
import toast from 'react-hot-toast';
import styles from './ThemeShop.module.css';

type ShopProduct = {
  id: string; name: string; description: string; price: number; free: boolean;
  preview: string; colors: { background: string; surface: string; elevated: string; accent: string; accentAlt: string; highlight: string; text: string; muted: string };
  wallpaper?: string;
  preset?: ThemePreset;
};
type Checkout = { orderId: string; qrCode?: string; qrCodeBase64?: string };
type PixModalState =
  | { stage: 'generating'; product: ShopProduct }
  | { stage: 'qr'; product: ShopProduct; checkout: Checkout; status: string }
  | { stage: 'approved'; product: ShopProduct; checkout: Checkout };

const products: ShopProduct[] = [
  { id: 'aurora-gratis', name: 'Aurora Boreal', description: 'Azuis noturnos, verde aurora e superfícies translúcidas.', price: 0, free: true, preview: 'linear-gradient(135deg,#101d2b,#127c73 58%,#b1f4d4)', wallpaper: 'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1920&q=85', colors: { background: '#10202a', surface: 'rgba(15, 31, 43, .46)', elevated: 'rgba(24, 48, 59, .72)', accent: '#36cbb2', accentAlt: '#b5f2d3', highlight: '#8be5e1', text: '#f1fff9', muted: '#a6c8c3' } },
  { id: 'lavanda-gratis', name: 'Lavanda', description: 'Uma paleta clara e tranquila em lilás e ameixa.', price: 0, free: true, preview: 'linear-gradient(135deg,#f7efff,#c2a9f3 58%,#7347a8)', wallpaper: 'https://images.unsplash.com/photo-1490750967868-88aa4486c946?auto=format&fit=crop&w=1920&q=85', colors: { background: '#f2eafb', surface: 'rgba(249, 244, 255, .52)', elevated: 'rgba(255, 251, 255, .8)', accent: '#8355c7', accentAlt: '#bd6ca9', highlight: '#417eaa', text: '#2d1c3b', muted: '#695876' } },
  { id: cosmosTheme.id, name: cosmosTheme.name, description: cosmosTheme.description, price: 0, free: true, preview: 'linear-gradient(135deg,#0c1029,#777bff 58%,#4de2df)', wallpaper: cosmosTheme.backgroundImage, colors: { ...cosmosTheme.preview.dark }, preset: cosmosTheme as ThemePreset },
  { id: oceanoTheme.id, name: oceanoTheme.name, description: oceanoTheme.description, price: 0, free: true, preview: 'linear-gradient(135deg,#081d2a,#21abc3 58%,#73e4d3)', wallpaper: oceanoTheme.backgroundImage, colors: { ...oceanoTheme.preview.dark }, preset: oceanoTheme as ThemePreset },
  { id: nekoSakuraTheme.id, name: nekoSakuraTheme.name, description: nekoSakuraTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#1c1226,#9c3471 58%,#ff6bb5)', wallpaper: nekoSakuraTheme.backgroundImage, colors: { ...nekoSakuraTheme.preview.dark, elevated: 'rgba(46, 28, 64, .84)' }, preset: nekoSakuraTheme as ThemePreset },
  { id: winxTheme.id, name: winxTheme.name, description: winxTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#12102a,#6d28d9 58%,#ff5cc8)', wallpaper: winxTheme.backgroundImage, colors: { ...winxTheme.preview.dark, elevated: 'rgba(34, 24, 72, .84)' }, preset: winxTheme as ThemePreset },
  { id: valorantNeonTheme.id, name: valorantNeonTheme.name, description: valorantNeonTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#120e24,#7c3aed 58%,#ff2e93)', wallpaper: valorantNeonTheme.backgroundImage, colors: { ...valorantNeonTheme.preview.dark, elevated: 'rgba(28, 18, 52, .84)' }, preset: valorantNeonTheme as ThemePreset },
  { id: viperValorantTheme.id, name: viperValorantTheme.name, description: viperValorantTheme.description, price: 15, free: false, preview: 'linear-gradient(135deg,#07140d,#059669 58%,#34d399)', wallpaper: viperValorantTheme.backgroundImage, colors: { ...viperValorantTheme.preview.dark, elevated: 'rgba(12, 34, 22, .86)' }, preset: viperValorantTheme as ThemePreset },
  { id: panteraNegraNeonTheme.id, name: panteraNegraNeonTheme.name, description: panteraNegraNeonTheme.description, price: 20, free: false, preview: 'linear-gradient(135deg,#0b0718,#6b21a8 58%,#d946ef)', wallpaper: panteraNegraNeonTheme.backgroundImage, colors: { ...panteraNegraNeonTheme.preview.dark, elevated: 'rgba(22, 14, 42, .86)' }, preset: panteraNegraNeonTheme as ThemePreset },
];

const themeFor = (product: ShopProduct): ThemePreset => {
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
  const makePreview = (light: boolean) => ({ background: light ? '#f2eafb' : product.colors.background, surface: light ? '#f9f4ff' : product.colors.surface, elevated: light ? '#fff' : product.colors.elevated, accent: product.colors.accent, accentAlt: product.colors.accentAlt, highlight: product.colors.highlight, text: light ? '#2d1c3b' : product.colors.text, muted: product.colors.muted });
  return { id: product.id, name: product.name, description: product.description, icon: 'fa-solid fa-palette', backgroundImage: product.wallpaper, preview: { dark: makePreview(false), light: makePreview(true) }, tokens: { dark: makeTokens(false), light: makeTokens(true) } };
};

const money = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value / 100);

// A prévia deve sobreviver ao unmount da página da loja durante a navegação.
const PREVIEW_EVENT = 'concord:theme-preview';
let activePreviewId: string | null = null;
let previousThemePreferences = getThemePreferences();
let previewDeadline = 0;
let previewTimer: ReturnType<typeof setInterval> | null = null;

const notifyPreview = () => window.dispatchEvent(new CustomEvent(PREVIEW_EVENT, { detail: { id: activePreviewId, deadline: previewDeadline } }));
const stopThemePreview = () => {
  if (previewTimer) clearInterval(previewTimer);
  previewTimer = null;
  if (!activePreviewId) return;
  activePreviewId = null;
  previewDeadline = 0;
  setPreviewThemePreset(null);
  applyThemePreferences(previousThemePreferences);
  notifyPreview();
};
const abandonThemePreviewForSelection = () => {
  if (!activePreviewId) return;
  if (previewTimer) clearInterval(previewTimer);
  previewTimer = null;
  activePreviewId = null;
  previewDeadline = 0;
  setPreviewThemePreset(null);
  // A nova preferência já foi aplicada por Configurações; não restaure a anterior.
  notifyPreview();
};
const beginThemePreview = (product: ShopProduct) => {
  if (activePreviewId) stopThemePreview();
  previousThemePreferences = getThemePreferences();
  setPreviewThemePreset(themeFor(product));
  activePreviewId = product.id;
  previewDeadline = Date.now() + 5 * 60 * 1000;
  applyThemePreferences({ preset: product.id }, false);
  notifyPreview();
  previewTimer = setInterval(() => {
    if (Date.now() >= previewDeadline) stopThemePreview();
    else notifyPreview();
  }, 1000);
};

// Sincronizações de perfil podem emitir outra preferência enquanto a prévia está ativa.
if (typeof window !== 'undefined') {
  window.addEventListener(THEME_CHANGED_EVENT, () => {
    if (!activePreviewId || getThemePreferences().preset === activePreviewId) return;
    abandonThemePreviewForSelection();
  });
}

export const ThemeShop: React.FC = () => {
  const [filter, setFilter] = useState<'all' | 'free' | 'paid'>('all');
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [pixModal, setPixModal] = useState<PixModalState | null>(null);
  const [purchased, setPurchased] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const checkoutAbortRef = useRef<AbortController | null>(null);
  const loadPurchases = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    try {
      const response = await fetch(`${SERVER_URL}/api/theme-shop/purchases`, { headers: { Authorization: `Bearer ${session.access_token}` } });
      if (response.ok) setPurchased((await response.json() as Array<{ product_id: string }>).map((item) => item.product_id));
    } catch { /* Loja continua visível sem backend; compras aparecem ao reconectar. */ }
  };

  const clearPreview = useCallback(() => stopThemePreview(), []);
  useEffect(() => {
    const syncPreview = () => {
      setPreviewing(activePreviewId);
      setSecondsLeft(activePreviewId ? Math.max(0, Math.ceil((previewDeadline - Date.now()) / 1000)) : 0);
    };
    syncPreview();
    window.addEventListener(PREVIEW_EVENT, syncPreview);
    return () => window.removeEventListener(PREVIEW_EVENT, syncPreview);
  }, []);

  const activeOrderId = pixModal?.stage === 'qr' ? pixModal.checkout.orderId : null;
  useEffect(() => {
    if (!activeOrderId) return;
    let alive = true;
    const poll = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      try {
        const response = await fetch(`${SERVER_URL}/api/theme-shop/orders/${activeOrderId}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
        const order = await response.json() as { status?: string };
        if (!alive) return;
        if (order.status === 'approved') {
          setPixModal((current) => (current?.stage === 'qr' && current.checkout.orderId === activeOrderId
            ? { ...current, stage: 'approved' }
            : current));
          void loadPurchases();
        } else if (order.status && order.status !== 'pending') {
          setPixModal((current) => (current?.stage === 'qr' && current.checkout.orderId === activeOrderId
            ? { ...current, status: `Status do pagamento: ${order.status}` }
            : current));
        }
      } catch { /* webhook e próxima tentativa atualizam o status */ }
    };
    void poll();
    const interval = setInterval(poll, 5000);
    return () => { alive = false; clearInterval(interval); };
  }, [activeOrderId]);

  useEffect(() => () => {
    checkoutAbortRef.current?.abort();
  }, []);

  useEffect(() => { void loadPurchases(); }, []);

  const owned = useMemo(() => new Set(purchased), [purchased]);
  const visibleProducts = useMemo(() => products.filter((product) => filter === 'all' || product.free === (filter === 'free')), [filter]);
  const startPreview = (product: ShopProduct) => {
    beginThemePreview(product);
  };

  const addToLibrary = async (product: ShopProduct) => {
    setBusy(product.id);
    try {
      let theme: ThemePreset;
      if (product.free) theme = themeFor(product);
      else {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error('Entre na sua conta Concord para baixar os temas comprados.');
        try {
          const response = await fetch(`${SERVER_URL}/api/theme-shop/download/${product.id}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
          const payload = await response.json() as { url?: string; theme?: ThemePreset; error?: string };
          if (!response.ok || (!payload.url && !payload.theme)) {
            if (owned.has(product.id) && response.status >= 500) theme = product.preset || (nekoSakuraTheme as ThemePreset);
            else throw new Error(payload.error || 'O arquivo do tema ainda não está disponível.');
          } else if (payload.theme) theme = payload.theme;
          else {
            const fileResponse = await fetch(payload.url!);
            if (!fileResponse.ok) {
              if (owned.has(product.id)) theme = product.preset || (nekoSakuraTheme as ThemePreset);
              else throw new Error('Não foi possível baixar o tema.');
            } else theme = await fileResponse.json() as ThemePreset;
          }
        } catch (error) {
          if (owned.has(product.id)) theme = product.preset || (nekoSakuraTheme as ThemePreset);
          else throw error;
        }
      }
      if (isCustomThemePreset(theme.id)) throw new Error('Este tema já está na sua biblioteca.');
      importThemePreset(theme);
      if (activePreviewId === product.id) {
        if (previewTimer) clearInterval(previewTimer);
        previewTimer = null;
        activePreviewId = null;
        previewDeadline = 0;
        setPreviewThemePreset(null);
        applyThemePreferences({ preset: theme.id });
        setPreviewing(null);
        setSecondsLeft(0);
        notifyPreview();
      }
      toast.success(`“${product.name}” adicionado à biblioteca.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Não foi possível adicionar o tema.'); }
    finally { setBusy(null); }
  };

  const closePixModal = () => {
    checkoutAbortRef.current?.abort();
    checkoutAbortRef.current = null;
    setPixModal(null);
    setBusy(null);
  };

  const buyProduct = async (product: ShopProduct) => {
    checkoutAbortRef.current?.abort();
    const controller = new AbortController();
    checkoutAbortRef.current = controller;

    setBusy(product.id);
    setPixModal({ stage: 'generating', product });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (controller.signal.aborted) return;
      if (!session) throw new Error('Entre na sua conta Concord para comprar temas.');
      const response = await fetch(`${SERVER_URL}/api/theme-shop/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ productIds: [product.id] }),
        signal: controller.signal,
      });
      const payload = await response.json() as Checkout & { error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(payload.error || 'Não foi possível iniciar o Pix.');
      setPixModal({ stage: 'qr', product, checkout: payload, status: 'Aguardando confirmação do Pix…' });
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
      setPixModal(null);
      toast.error(error instanceof Error ? error.message : 'Falha ao criar pagamento Pix.');
    } finally {
      if (checkoutAbortRef.current === controller) {
        checkoutAbortRef.current = null;
        setBusy(null);
      }
    }
  };

  const copyPix = async () => {
    if (pixModal?.stage !== 'qr' || !pixModal.checkout.qrCode) return;
    await navigator.clipboard.writeText(pixModal.checkout.qrCode);
    toast.success('Código Pix copiado.');
  };

  return <section className={styles.shop}>
    <header className={styles.hero}>
      <div><span className={styles.eyebrow}>CONCORD • PERSONALIZAÇÃO</span><h1><i className="fa-solid fa-store" /> Lojinha de Temas</h1><p>Explore temas, teste por até cinco minutos e escolha os que ficam na sua biblioteca.</p></div>
      {previewing && <div className={styles.previewClock}><span>Testando {products.find((p) => p.id === previewing)?.name}</span><strong>{String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:{String(secondsLeft % 60).padStart(2, '0')}</strong><button onClick={clearPreview}>Encerrar teste</button></div>}
    </header>
    <div className={styles.notice}><i className="fa-solid fa-circle-info" /><span>O teste dura no máximo 5 minutos. No fim, o tema anterior volta automaticamente. Temas grátis podem ser adicionados à biblioteca; temas pagos são liberados após a confirmação do Pix.</span></div>
    <div className={styles.filters} role="group" aria-label="Filtrar temas">
      <span>Mostrar:</span>
      {([['all', 'Todos'], ['free', 'Grátis'], ['paid', 'Pagos']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? styles.filterActive : ''} onClick={() => setFilter(value)}>{label}</button>)}
    </div>
    <div className={styles.grid}>{visibleProducts.map((product) => {
      const inLibrary = isCustomThemePreset(product.id);
      const owns = owned.has(product.id);
      return <article key={product.id} className={styles.product}>
        <div className={styles.art} style={{ background: product.preview }}><div className={styles.mockWindow}><span /><span /><span /><div style={{ background: product.colors.surface }}><b style={{ background: product.colors.accent }} /><i style={{ background: product.colors.elevated }} /><i style={{ background: product.colors.elevated }} /></div></div><span className={styles.badge}>{product.free ? 'GRÁTIS' : money(product.price)}</span></div>
        <div className={styles.productBody}><h2>{product.name}</h2><p>{product.description}</p><div className={styles.swatches}>{[product.colors.accent, product.colors.accentAlt, product.colors.highlight].map((color) => <span key={color} style={{ background: color }} />)}</div><div className={styles.actions}>
          <button className={styles.previewButton} onClick={() => startPreview(product)}><i className="fa-regular fa-eye" /> Testar 5 min</button>
          {inLibrary ? <span className={styles.added}><i className="fa-solid fa-check" /> Na biblioteca</span> : product.free ? <button className={styles.primaryButton} disabled={busy === product.id} onClick={() => void addToLibrary(product)}>{busy === product.id ? 'Adicionando…' : 'Adicionar à biblioteca'}</button> : owns ? <button className={styles.primaryButton} disabled={busy === product.id} onClick={() => void addToLibrary(product)}>{busy === product.id ? 'Baixando…' : 'Adicionar à biblioteca'}</button> : <button className={styles.primaryButton} disabled={busy === product.id} aria-busy={busy === product.id} onClick={() => void buyProduct(product)}><i className="fa-brands fa-pix" /> Comprar com Pix</button>}
        </div></div>
      </article>;
    })}</div>
    {pixModal && (
      <div className={styles.modalBackdrop} role="presentation">
        <section className={styles.pixModal} role="dialog" aria-modal="true" aria-labelledby="pix-title">
          <button className={styles.close} aria-label="Fechar" onClick={closePixModal}>×</button>
          {pixModal.stage === 'generating' && (
            <div key="generating" className={styles.pixGenerating} role="status" aria-live="polite">
              <div className={styles.pixLoaderStage} aria-hidden="true">
                <span className={styles.pixOrbit} />
                <span className={styles.pixPulseRing} />
                <div className={styles.pixQrFrame}>
                  <span className={styles.pixCornerTl} />
                  <span className={styles.pixCornerTr} />
                  <span className={styles.pixCornerBl} />
                  <span className={styles.pixCornerBr} />
                  <span className={styles.pixScanLine} />
                  <div className={styles.pixCenterBadge}>
                    <i className="fa-brands fa-pix" />
                  </div>
                </div>
              </div>
              <span className={styles.eyebrow}>PAGAMENTO SEGURO</span>
              <h2 id="pix-title">Gerando Pix…</h2>
              <p className={styles.pixMeta}>
                <strong>{pixModal.product.name}</strong> • {money(pixModal.product.price)}
              </p>
              <div className={styles.pixProgressTrack} aria-hidden="true">
                <span className={styles.pixProgressBar} />
              </div>
              <p className={styles.pixHint}>
                Preparando seu QR Code instantâneo
                <span className={styles.pixDots} aria-hidden="true"><i /><i /><i /></span>
              </p>
            </div>
          )}
          {pixModal.stage === 'qr' && (
            <div key="qr" className={styles.pixStage}>
              <span className={styles.eyebrow}>PAGAMENTO SEGURO</span>
              <h2 id="pix-title">Pague com Pix</h2>
              {pixModal.checkout.qrCodeBase64 && (
                <img className={styles.qr} src={`data:image/png;base64,${pixModal.checkout.qrCodeBase64}`} alt="QR Code Pix" />
              )}
              <p>{pixModal.status}</p>
              {pixModal.checkout.qrCode && (
                <button className={styles.primaryButton} onClick={() => void copyPix()}>Copiar código Pix</button>
              )}
            </div>
          )}
          {pixModal.stage === 'approved' && (
            <div key="approved" className={styles.paymentSuccess} role="status">
              <span className={styles.successIcon} aria-hidden="true">
                <svg viewBox="0 0 52 52"><path d="m14 27 8 8 17-18" /></svg>
              </span>
              <h2 id="pix-title">Pagamento aprovado</h2>
              <p className={styles.pixHint}>“{pixModal.product.name}” já está liberado para sua biblioteca.</p>
            </div>
          )}
        </section>
      </div>
    )}
  </section>;
};
