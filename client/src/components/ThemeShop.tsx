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
import {
  ensurePurchasedProductsInLibrary,
  getCachedPurchasedThemeIds,
  syncPurchasedThemesToLibrary,
} from '../themes/purchasedSync';
import { SHOP_PRODUCTS, themeForShopProduct, type ShopProduct } from '../themes/shopPresets';
import type { ThemePreset } from '../themes/types';
import toast from 'react-hot-toast';
import styles from './ThemeShop.module.css';

type Checkout = { orderId: string; amountCents?: number; discountPercent?: number; qrCode?: string; qrCodeBase64?: string };
type CheckoutTarget = { label: string; price: number; originalPrice?: number; products: ShopProduct[]; isBundle?: boolean };
type PixModalState =
  | { stage: 'generating'; target: CheckoutTarget }
  | { stage: 'qr'; target: CheckoutTarget; checkout: Checkout; status: string }
  | { stage: 'approved'; target: CheckoutTarget; checkout: Checkout };

const products = SHOP_PRODUCTS;
const themeFor = themeForShopProduct;
const COMBO_DISCOUNT_PERCENT = 10;
const applyComboDiscount = (rawCents: number) =>
  rawCents > 0 ? Math.max(1, Math.round((rawCents * (100 - COMBO_DISCOUNT_PERCENT)) / 100)) : 0;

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
  const initialPurchaseCache = useMemo(() => getCachedPurchasedThemeIds(), []);
  const [filter, setFilter] = useState<'all' | 'free' | 'paid'>('all');
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [pixModal, setPixModal] = useState<PixModalState | null>(null);
  const [purchased, setPurchased] = useState<string[]>(initialPurchaseCache.ids);
  const [isLoadingPurchases, setIsLoadingPurchases] = useState<boolean>(!initialPurchaseCache.hasCache);
  const [libraryIds, setLibraryIds] = useState<string[]>(() => getCustomThemeIds());
  const [activePresetId, setActivePresetId] = useState<string>(() => getThemePreferences().preset);
  const [busy, setBusy] = useState<string | null>(null);
  const checkoutAbortRef = useRef<AbortController | null>(null);
  const pixTargetRef = useRef<CheckoutTarget | null>(null);
  const loadPurchases = useCallback(async () => {
    try {
      const result = await syncPurchasedThemesToLibrary();
      setPurchased(result.ids);
      if (result.addedIds.length > 0) {
        setLibraryIds(getCustomThemeIds());
      }
    } catch { /* Loja continua visível sem backend; compras aparecem ao reconectar. */ }
    finally {
      setIsLoadingPurchases(false);
    }
  }, []);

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
          const boughtProducts = pixTargetRef.current?.products ?? [];
          if (boughtProducts.length > 0) {
            await ensurePurchasedProductsInLibrary(boughtProducts, session.access_token);
            if (!alive) return;
            const boughtIds = boughtProducts.map((p) => p.id);
            setLibraryIds(getCustomThemeIds());
            setPurchased((prev) => Array.from(new Set([...prev, ...boughtIds])));
            if (activePreviewId && boughtIds.includes(activePreviewId)) {
              const confirmedId = activePreviewId;
              abandonThemePreviewForSelection();
              const applied = applyThemePreferences({ preset: confirmedId });
              setActivePresetId(applied.preset);
              saveUserSettingsToCloud({ theme: applied.mode, themePreset: applied.preset }).catch(() => {});
              setPreviewing(null);
              setSecondsLeft(0);
            }
          }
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
  }, [activeOrderId, loadPurchases]);

  useEffect(() => () => {
    checkoutAbortRef.current?.abort();
  }, []);

  useEffect(() => { void loadPurchases(); }, [loadPurchases]);
  useEffect(() => {
    const syncLibrary = () => setLibraryIds(getCustomThemeIds());
    syncLibrary();
    window.addEventListener(CUSTOM_THEMES_CHANGED_EVENT, syncLibrary);
    return () => window.removeEventListener(CUSTOM_THEMES_CHANGED_EVENT, syncLibrary);
  }, []);
  useEffect(() => {
    const syncActiveTheme = () => setActivePresetId(getThemePreferences().preset);
    syncActiveTheme();
    window.addEventListener(THEME_CHANGED_EVENT, syncActiveTheme);
    return () => window.removeEventListener(THEME_CHANGED_EVENT, syncActiveTheme);
  }, []);

  const owned = useMemo(() => new Set(purchased), [purchased]);
  const librarySet = useMemo(() => new Set(libraryIds), [libraryIds]);
  const paidProducts = useMemo(() => products.filter((product) => !product.free), []);
  const freeProducts = useMemo(() => products.filter((product) => product.free), []);
  const totalComboPrice = useMemo(() => paidProducts.reduce((sum, product) => sum + product.price, 0), [paidProducts]);
  const remainingPaidProducts = useMemo(
    () => paidProducts.filter((product) => !owned.has(product.id)),
    [paidProducts, owned]
  );
  const remainingComboPrice = useMemo(
    () => remainingPaidProducts.reduce((sum, product) => sum + product.price, 0),
    [remainingPaidProducts]
  );
  const discountedComboPrice = useMemo(
    () => applyComboDiscount(remainingComboPrice),
    [remainingComboPrice]
  );
  const ownedPaidCount = paidProducts.length - remainingPaidProducts.length;
  const missingFreeInLibrary = useMemo(
    () => freeProducts.filter((product) => !librarySet.has(product.id)),
    [freeProducts, librarySet]
  );
  const visibleProducts = useMemo(() => products.filter((product) => filter === 'all' || product.free === (filter === 'free')), [filter]);
  const startPreview = (product: ShopProduct) => {
    beginThemePreview(product);
  };

  const resolveThemeForProduct = async (product: ShopProduct, assumeOwned = false): Promise<ThemePreset> => {
    const isOwned = assumeOwned || owned.has(product.id);
    if (product.free) return themeFor(product);
    if (isOwned && product.preset) return product.preset;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Entre na sua conta Concord para baixar os temas comprados.');
    try {
      const response = await fetch(`${SERVER_URL}/api/theme-shop/download/${product.id}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
      const payload = await response.json() as { url?: string; theme?: ThemePreset; error?: string };
      if (!response.ok || (!payload.url && !payload.theme)) {
        if (isOwned && response.status >= 500 && product.preset) return product.preset;
        throw new Error(payload.error || 'O arquivo do tema ainda não está disponível.');
      }
      if (payload.theme) return payload.theme;
      const fileResponse = await fetch(payload.url!);
      if (!fileResponse.ok) {
        if (isOwned && product.preset) return product.preset;
        throw new Error('Não foi possível baixar o tema.');
      }
      return await fileResponse.json() as ThemePreset;
    } catch (error) {
      if (isOwned && product.preset) return product.preset;
      throw error;
    }
  };

  const applyShopTheme = async (product: ShopProduct) => {
    setBusy(product.id);
    try {
      let targetId = product.id;
      if (!isCustomThemePreset(product.id)) {
        const theme = await resolveThemeForProduct(product);
        targetId = theme.id;
        if (!isCustomThemePreset(theme.id)) {
          importThemePreset(theme);
          setLibraryIds((prev) => (prev.includes(theme.id) ? prev : [...prev, theme.id]));
        }
      }
      if (activePreviewId) {
        abandonThemePreviewForSelection();
        setPreviewing(null);
        setSecondsLeft(0);
      }
      const applied = applyThemePreferences({ preset: targetId });
      setActivePresetId(applied.preset);
      saveUserSettingsToCloud({ theme: applied.mode, themePreset: applied.preset }).catch(() => {});
      toast.success(`Tema “${product.name}” ativado!`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível aplicar o tema.');
    } finally {
      setBusy(null);
    }
  };

  const addToLibrary = async (product: ShopProduct) => {
    setBusy(product.id);
    try {
      const theme = await resolveThemeForProduct(product);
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

  const addMultipleToLibrary = async (items: ShopProduct[], assumeOwned = false) => {
    if (!items.length) return;
    setBusy('combo-library');
    try {
      let addedCount = 0;
      const addedIds: string[] = [];
      for (const item of items) {
        if (isCustomThemePreset(item.id)) continue;
        const theme = await resolveThemeForProduct(item, assumeOwned);
        if (isCustomThemePreset(theme.id)) continue;
        importThemePreset(theme);
        addedIds.push(theme.id);
        addedCount += 1;
      }
      if (addedIds.length > 0) {
        setLibraryIds((prev) => Array.from(new Set([...prev, ...addedIds])));
      }
      if (addedCount > 0) {
        toast.success(
          addedCount === 1
            ? '1 tema adicionado à biblioteca.'
            : `${addedCount} temas adicionados à biblioteca.`
        );
      } else {
        toast.success('Todos os temas selecionados já estão na sua biblioteca.');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível adicionar os temas.');
    } finally {
      setBusy(null);
    }
  };

  const closePixModal = () => {
    checkoutAbortRef.current?.abort();
    checkoutAbortRef.current = null;
    pixTargetRef.current = null;
    setPixModal(null);
    setBusy(null);
  };

  const startCheckout = async (target: CheckoutTarget, busyKey: string) => {
    if (!target.products.length) return;
    checkoutAbortRef.current?.abort();
    const controller = new AbortController();
    checkoutAbortRef.current = controller;

    pixTargetRef.current = target;
    setBusy(busyKey);
    setPixModal({ stage: 'generating', target });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (controller.signal.aborted) return;
      if (!session) throw new Error('Entre na sua conta Concord para comprar temas.');
      const response = await fetch(`${SERVER_URL}/api/theme-shop/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          productIds: target.products.map((item) => item.id),
          isBundle: Boolean(target.isBundle),
        }),
        signal: controller.signal,
      });
      const payload = await response.json() as Checkout & { error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(payload.error || 'Não foi possível iniciar o Pix.');
      const confirmedTarget =
        typeof payload.amountCents === 'number'
          ? { ...target, price: payload.amountCents }
          : target;
      setPixModal({ stage: 'qr', target: confirmedTarget, checkout: payload, status: 'Aguardando confirmação do Pix…' });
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

  const buyProduct = (product: ShopProduct) =>
    startCheckout({ label: product.name, price: product.price, products: [product] }, product.id);

  const buyCombo = () => {
    if (isLoadingPurchases || !remainingPaidProducts.length) return;
    const isFullCombo = remainingPaidProducts.length === paidProducts.length;
    const label = isFullCombo
      ? `Combo Todos os Temas (${remainingPaidProducts.length} temas • ${COMBO_DISCOUNT_PERCENT}% OFF)`
      : `Completar Coleção (${remainingPaidProducts.length} tema${remainingPaidProducts.length === 1 ? '' : 's'} • ${COMBO_DISCOUNT_PERCENT}% OFF)`;
    void startCheckout(
      {
        label,
        price: discountedComboPrice,
        originalPrice: remainingComboPrice,
        products: remainingPaidProducts,
        isBundle: true,
      },
      'combo-all'
    );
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
    {paidProducts.length > 0 && (
      <section className={styles.comboBanner} aria-label="Combo de todos os temas" aria-busy={isLoadingPurchases}>
        <div className={styles.comboContent}>
          <div className={styles.comboEyebrowRow}>
            <span className={styles.comboEyebrow}>
              <i className="fa-solid fa-crown" />
              <span>COMBO COMPLETO • {paidProducts.length} PAGOS + {freeProducts.length} GRÁTIS</span>
            </span>
            <span className={styles.comboDiscountPill}>
              <i className="fa-solid fa-tag" />
              <span>{COMBO_DISCOUNT_PERCENT}% OFF</span>
            </span>
          </div>
          {isLoadingPurchases ? (
            <>
              <h2 className={styles.comboTitle}>
                Tenha acesso a todos temas, por apenas{' '}
                <span className={styles.comboPriceInlineSkeleton} aria-label="Calculando preço" />
              </h2>
              <p className={styles.comboDesc}>
                Verificando os temas da sua conta para calcular seu valor personalizado com {COMBO_DISCOUNT_PERCENT}% de desconto…
              </p>
            </>
          ) : remainingPaidProducts.length > 0 ? (
            <>
              <h2 className={styles.comboTitle}>
                Tenha acesso a todos temas, por apenas{' '}
                <span className={styles.comboPriceReveal}>{money(discountedComboPrice)}</span>
              </h2>
              <p className={styles.comboDesc}>
                {ownedPaidCount > 0
                  ? `Você já possui ${ownedPaidCount} de ${paidProducts.length} temas pagos — pague apenas pelos ${remainingPaidProducts.length} restantes com ${COMBO_DISCOUNT_PERCENT}% de desconto (de ${money(remainingComboPrice)} por ${money(discountedComboPrice)}).`
                  : `Desbloqueie todos os ${paidProducts.length} temas pagos de uma só vez em um único Pix com ${COMBO_DISCOUNT_PERCENT}% de desconto (de ${money(totalComboPrice)} por ${money(discountedComboPrice)}), além de todos os temas gratuitos da lojinha.`}
              </p>
            </>
          ) : (
            <>
              <h2 className={styles.comboTitle}>Você já tem acesso a todos os temas!</h2>
              <p className={styles.comboDesc}>
                Todos os {paidProducts.length} temas pagos e {freeProducts.length} temas gratuitos da lojinha estão liberados na sua conta.
              </p>
            </>
          )}
          <div className={styles.comboChips}>
            {paidProducts.map((item) => {
              const isOwned = !isLoadingPurchases && owned.has(item.id);
              return (
                <span key={item.id} className={`${styles.comboChip} ${isOwned ? styles.comboChipOwned : ''}`}>
                  <i className={styles.comboChipDot} style={{ background: item.colors.accent }} />
                  <span>{item.name}</span>
                  {isOwned && <i className="fa-solid fa-check" />}
                </span>
              );
            })}
          </div>
        </div>
        <div className={styles.comboAction}>
          {isLoadingPurchases ? (
            <>
              <div className={styles.comboPriceBox} role="status" aria-live="polite">
                <span className={styles.comboPriceLabel}>
                  Calculando seu preço
                  <span className={styles.pixDots} aria-hidden="true"><i /><i /><i /></span>
                </span>
                <div className={styles.comboPriceSkeletonStack} aria-hidden="true">
                  <span className={styles.comboOriginalSkeleton} />
                  <span className={styles.comboPriceSkeleton} />
                </div>
              </div>
              <button
                type="button"
                className={styles.comboButton}
                disabled
                aria-busy="true"
              >
                <i className="fa-solid fa-spinner fa-spin" />
                <span>Calculando preço…</span>
              </button>
            </>
          ) : remainingPaidProducts.length > 0 ? (
            <>
              <div className={styles.comboPriceBox}>
                <span className={styles.comboPriceLabel}>
                  Combo de {remainingPaidProducts.length} {remainingPaidProducts.length === 1 ? 'tema pago' : 'temas pagos'}
                </span>
                <div className={styles.comboPriceCompare}>
                  <span className={styles.comboOriginalPrice}>{money(remainingComboPrice)}</span>
                  <span className={styles.comboDiscountTag}>-{COMBO_DISCOUNT_PERCENT}%</span>
                </div>
                <strong className={`${styles.comboPriceValue} ${styles.comboPriceReveal}`}>
                  {money(discountedComboPrice)}
                </strong>
              </div>
              <button
                type="button"
                className={styles.comboButton}
                disabled={busy === 'combo-all'}
                aria-busy={busy === 'combo-all'}
                onClick={buyCombo}
              >
                <i className="fa-brands fa-pix" />
                <span>{busy === 'combo-all' ? 'Gerando Pix…' : 'Comprar todos com Pix'}</span>
              </button>
            </>
          ) : missingFreeInLibrary.length > 0 ? (
            <button
              type="button"
              className={styles.comboButton}
              disabled={busy === 'combo-library'}
              onClick={() => void addMultipleToLibrary(missingFreeInLibrary)}
            >
              <i className="fa-solid fa-download" />
              <span>{busy === 'combo-library' ? 'Adicionando…' : `Adicionar temas grátis (${missingFreeInLibrary.length})`}</span>
            </button>
          ) : (
            <span className={styles.comboCompleteBadge}>
              <i className="fa-solid fa-circle-check" />
              <span>Todos os temas na biblioteca</span>
            </span>
          )}
        </div>
      </section>
    )}
    <div className={styles.notice}><i className="fa-solid fa-circle-info" /><span>O teste dura no máximo 5 minutos. No fim, o tema anterior volta automaticamente. Temas grátis podem ser adicionados à biblioteca; temas pagos vão automaticamente para a sua biblioteca após a confirmação do Pix.</span></div>
    <div className={styles.filters} role="group" aria-label="Filtrar temas">
      <span>Mostrar:</span>
      {([['all', 'Todos'], ['free', 'Grátis'], ['paid', 'Pagos']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? styles.filterActive : ''} onClick={() => setFilter(value)}>{label}</button>)}
    </div>
    <div className={styles.grid}>{visibleProducts.map((product) => {
      const inLibrary = librarySet.has(product.id);
      const owns = owned.has(product.id);
      const canUseDirectly = inLibrary || (!product.free && owns);
      const isActiveTheme = activePresetId === product.id && previewing !== product.id;
      return <article key={product.id} className={styles.product}>
        <div
          className={`${styles.art} ${product.id === 'minecraft' ? styles.mcArt : ''}`}
          style={
            product.id === 'minecraft' && product.wallpaper
              ? { backgroundImage: `linear-gradient(180deg, rgba(16, 20, 16, 0.32), rgba(16, 20, 16, 0.72)), url("${product.wallpaper}")` }
              : product.id === 'gta-gratis' && product.wallpaper
                ? { backgroundImage: `linear-gradient(180deg, rgba(18, 10, 32, 0.24), rgba(18, 10, 32, 0.62)), url("${product.wallpaper}")` }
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
          {canUseDirectly ? (
            isActiveTheme ? (
              <button type="button" className={styles.inUseButton} disabled><i className="fa-solid fa-check-double" /> Em uso</button>
            ) : (
              <button type="button" className={styles.useButton} disabled={busy === product.id} onClick={() => void applyShopTheme(product)}><i className="fa-solid fa-wand-magic-sparkles" /> {busy === product.id ? 'Aplicando…' : 'Usar tema'}</button>
            )
          ) : (
            <button type="button" className={styles.previewButton} onClick={() => startPreview(product)}><i className="fa-regular fa-eye" /> Testar 5 min</button>
          )}
          {inLibrary || (!product.free && owns) ? <span className={styles.added}><i className="fa-solid fa-check" /> Na biblioteca</span> : product.free ? <button type="button" className={styles.primaryButton} disabled={busy === product.id} onClick={() => void addToLibrary(product)}>{busy === product.id ? 'Adicionando…' : 'Adicionar à biblioteca'}</button> : isLoadingPurchases ? <button type="button" className={styles.primaryButton} disabled aria-busy="true"><i className="fa-solid fa-spinner fa-spin" /> Verificando…</button> : <button type="button" className={styles.primaryButton} disabled={busy === product.id} aria-busy={busy === product.id} onClick={() => void buyProduct(product)}><i className="fa-brands fa-pix" /> Comprar com Pix</button>}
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
                <strong>{pixModal.target.label}</strong> • {money(pixModal.target.price)}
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
              <p className={styles.pixMeta}>
                <strong>{pixModal.target.label}</strong> •{' '}
                {pixModal.target.originalPrice && pixModal.target.originalPrice > pixModal.target.price && (
                  <><span className={styles.comboOriginalPrice}>{money(pixModal.target.originalPrice)}</span>{' '}</>
                )}
                <strong>{money(pixModal.target.price)}</strong>
              </p>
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
              <p className={styles.pixHint}>
                {pixModal.target.products.length > 1
                  ? `Os ${pixModal.target.products.length} temas de “${pixModal.target.label}” já foram adicionados automaticamente à sua biblioteca.`
                  : `“${pixModal.target.label}” já foi adicionado automaticamente à sua biblioteca.`}
              </p>
              {pixModal.target.products.length === 1 ? (
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy === pixModal.target.products[0].id}
                  onClick={async () => {
                    const boughtProduct = pixModal.target.products[0];
                    await applyShopTheme(boughtProduct);
                    closePixModal();
                  }}
                >
                  <i className="fa-solid fa-wand-magic-sparkles" />{' '}
                  {busy === pixModal.target.products[0].id ? 'Aplicando…' : 'Usar tema agora'}
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={closePixModal}
                >
                  <i className="fa-solid fa-check" /> Concluir
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    )}
  </section>;
};
