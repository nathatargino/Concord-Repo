import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SERVER_URL } from '../config';
import { saveUserSettingsToCloud, supabase } from '../lib/supabase';
import { applyThemePreferences, getThemePreferences, THEME_CHANGED_EVENT } from '../themes/engine';
import {
  CUSTOM_THEMES_CHANGED_EVENT,
  getCustomThemeIds,
  importThemePreset,
  isCustomThemePreset,
  setPreviewThemePreset,
} from '../themes/registry';
import { SHOP_PRODUCTS, themeForShopProduct, type ShopProduct } from '../themes/shopPresets';
import type { ThemePreset } from '../themes/types';
import toast from 'react-hot-toast';
import styles from './ThemeShop.module.css';

type Checkout = { orderId: string; qrCode?: string; qrCodeBase64?: string };
type PixModalState =
  | { stage: 'generating'; product: ShopProduct }
  | { stage: 'qr'; product: ShopProduct; checkout: Checkout; status: string }
  | { stage: 'approved'; product: ShopProduct; checkout: Checkout };

const products = SHOP_PRODUCTS;
const themeFor = themeForShopProduct;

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
  const [libraryIds, setLibraryIds] = useState<string[]>(() => getCustomThemeIds());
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
  useEffect(() => {
    const syncLibrary = () => setLibraryIds(getCustomThemeIds());
    syncLibrary();
    window.addEventListener(CUSTOM_THEMES_CHANGED_EVENT, syncLibrary);
    return () => window.removeEventListener(CUSTOM_THEMES_CHANGED_EVENT, syncLibrary);
  }, []);

  const owned = useMemo(() => new Set(purchased), [purchased]);
  const librarySet = useMemo(() => new Set(libraryIds), [libraryIds]);
  const visibleProducts = useMemo(() => products.filter((product) => filter === 'all' || product.free === (filter === 'free')), [filter]);
  const startPreview = (product: ShopProduct) => {
    beginThemePreview(product);
  };

  const addToLibrary = async (product: ShopProduct) => {
    setBusy(product.id);
    try {
      let theme: ThemePreset;
      if (product.free) theme = themeFor(product);
      else if (owned.has(product.id) && product.preset) {
        theme = product.preset;
      } else {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error('Entre na sua conta Concord para baixar os temas comprados.');
        try {
          const response = await fetch(`${SERVER_URL}/api/theme-shop/download/${product.id}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
          const payload = await response.json() as { url?: string; theme?: ThemePreset; error?: string };
          if (!response.ok || (!payload.url && !payload.theme)) {
            if (owned.has(product.id) && response.status >= 500 && product.preset) theme = product.preset;
            else throw new Error(payload.error || 'O arquivo do tema ainda não está disponível.');
          } else if (payload.theme) theme = payload.theme;
          else {
            const fileResponse = await fetch(payload.url!);
            if (!fileResponse.ok) {
              if (owned.has(product.id) && product.preset) theme = product.preset;
              else throw new Error('Não foi possível baixar o tema.');
            } else theme = await fileResponse.json() as ThemePreset;
          }
        } catch (error) {
          if (owned.has(product.id) && product.preset) theme = product.preset;
          else throw error;
        }
      }
      if (isCustomThemePreset(theme.id)) throw new Error('Este tema já está na sua biblioteca.');
      importThemePreset(theme);
      setLibraryIds((prev) => (prev.includes(theme.id) ? prev : [...prev, theme.id]));
      if (activePreviewId === product.id) {
        if (previewTimer) clearInterval(previewTimer);
        previewTimer = null;
        activePreviewId = null;
        previewDeadline = 0;
        setPreviewThemePreset(null);
        const applied = applyThemePreferences({ preset: theme.id });
        saveUserSettingsToCloud({ theme: applied.mode, themePreset: applied.preset }).catch(() => {});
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
      const inLibrary = librarySet.has(product.id);
      const owns = owned.has(product.id);
      return <article key={product.id} className={styles.product}>
        <div
          className={`${styles.art} ${product.id === 'minecraft' ? styles.mcArt : ''}`}
          style={
            product.id === 'minecraft' && product.wallpaper
              ? { backgroundImage: `linear-gradient(180deg, rgba(16, 20, 16, 0.32), rgba(16, 20, 16, 0.72)), url("${product.wallpaper}")` }
              : { background: product.preview }
          }
        >
          {product.id === 'minecraft' ? (
            <div className={styles.mcMockWindow} aria-hidden="true">
              <div className={styles.mcGrassStrip} />
              <div className={styles.mcBody}>
                <div className={styles.mcSidebar}>
                  <span className={styles.mcDiamondGem} />
                  <span className={styles.mcSlot} />
                  <span className={styles.mcSlot} />
                </div>
                <div className={styles.mcMain}>
                  <div className={styles.mcHeaderRow}>
                    <span className={styles.mcTitleBar} />
                    <span className={styles.mcGoldPill} />
                  </div>
                  <div className={styles.mcBtnRow}>
                    <span className={styles.mcPlayBtn} />
                    <span className={styles.mcRedstoneBtn} />
                  </div>
                  <div className={styles.mcXpTrack}>
                    <span className={styles.mcXpFill} />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className={styles.mockWindow}><span /><span /><span /><div style={{ background: product.colors.surface }}><b style={{ background: product.colors.accent }} /><i style={{ background: product.colors.elevated }} /><i style={{ background: product.colors.elevated }} /></div></div>
          )}
          <span className={styles.badge}>{product.free ? 'GRÁTIS' : money(product.price)}</span>
        </div>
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
