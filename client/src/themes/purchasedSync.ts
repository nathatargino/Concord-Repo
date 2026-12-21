import { SERVER_URL } from '../config';
import { supabase } from '../lib/supabase';
import { ensureKnownThemePreset, importThemePreset, isCustomThemePreset } from './registry';
import { SHOP_PRODUCTS, themeForShopProduct, type ShopProduct } from './shopPresets';
import type { ThemePreset } from './types';

let cachedPurchasesState: { userId: string; ids: string[] } | null = null;
let inFlightSync: Promise<PurchasedThemesSyncResult> | null = null;

export interface PurchasedThemesSyncResult {
  ids: string[];
  addedIds: string[];
  authenticated: boolean;
}

export function getCachedPurchasedThemeIds(): { ids: string[]; hasCache: boolean } {
  try {
    const storedUserId = typeof window !== 'undefined' ? localStorage.getItem('concord_user_id') : null;
    if (storedUserId && cachedPurchasesState && cachedPurchasesState.userId === storedUserId) {
      return { ids: cachedPurchasesState.ids, hasCache: true };
    }
  } catch { /* ignore storage access errors */ }
  return { ids: [], hasCache: false };
}

export function clearPurchasedThemeCache(): void {
  cachedPurchasesState = null;
}

async function fetchRemotePurchasedTheme(productId: string, accessToken: string): Promise<ThemePreset | null> {
  try {
    const response = await fetch(`${SERVER_URL}/api/theme-shop/download/${productId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return null;
    const payload = await response.json() as { url?: string; theme?: ThemePreset };
    if (payload.theme) return payload.theme;
    if (payload.url) {
      const fileResponse = await fetch(payload.url);
      if (fileResponse.ok) {
        return await fileResponse.json() as ThemePreset;
      }
    }
  } catch { /* fallback silencioso quando offline */ }
  return null;
}

/**
 * Garante que um conjunto de IDs de temas comprados esteja salvo na biblioteca local.
 * Usa o preset embutido quando disponível e faz fallback para download do backend se necessário.
 */
export async function ensurePurchasedIdsInLibrary(ids: string[], accessToken?: string): Promise<string[]> {
  const addedIds: string[] = [];
  for (const id of ids) {
    if (!id || isCustomThemePreset(id)) continue;

    // 1. Caminho instantâneo: preset conhecido da lojinha (respeita RETIRED_THEME_IDS)
    if (ensureKnownThemePreset(id)) {
      if (isCustomThemePreset(id)) addedIds.push(id);
      continue;
    }

    // 2. Fallback: tema novo disponível apenas no backend
    if (!accessToken) continue;
    const knownProduct = SHOP_PRODUCTS.find((p) => p.id === id);
    if (knownProduct) {
      try {
        importThemePreset(themeForShopProduct(knownProduct));
        addedIds.push(knownProduct.id);
      } catch { /* tema aposentado ou já importado */ }
      continue;
    }

    const remoteTheme = await fetchRemotePurchasedTheme(id, accessToken);
    if (remoteTheme && !isCustomThemePreset(remoteTheme.id)) {
      try {
        importThemePreset(remoteTheme);
        addedIds.push(remoteTheme.id);
      } catch { /* ignora temas inválidos/aposentados */ }
    }
  }
  return addedIds;
}

/**
 * Garante imediatamente que produtos recém-comprados entrem na biblioteca local.
 */
export async function ensurePurchasedProductsInLibrary(
  items: ShopProduct[],
  accessToken?: string
): Promise<string[]> {
  let token = accessToken;
  if (!token) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      token = session?.access_token;
    } catch { /* ignore */ }
  }
  const addedIds: string[] = [];
  for (const item of items) {
    if (isCustomThemePreset(item.id)) continue;
    try {
      const theme = item.preset
        ? item.preset
        : item.free
          ? themeForShopProduct(item)
          : (token ? await fetchRemotePurchasedTheme(item.id, token) : null) || themeForShopProduct(item);
      if (!isCustomThemePreset(theme.id)) {
        importThemePreset(theme);
        addedIds.push(theme.id);
      }
    } catch { /* ignora se já existir ou inválido */ }
  }
  return addedIds;
}

/**
 * Busca os temas comprados da conta autenticada e os adiciona automaticamente à biblioteca local.
 */
export async function syncPurchasedThemesToLibrary(options?: {
  accessToken?: string;
  userId?: string;
}): Promise<PurchasedThemesSyncResult> {
  if (inFlightSync) return inFlightSync;

  inFlightSync = (async () => {
    try {
      let accessToken = options?.accessToken;
      let userId = options?.userId;

      if (!accessToken || !userId) {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          cachedPurchasesState = null;
          return { ids: [], addedIds: [], authenticated: false };
        }
        accessToken = accessToken || session.access_token;
        userId = userId || session.user.id;
      }

      const response = await fetch(`${SERVER_URL}/api/theme-shop/purchases`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) {
        const fallback = cachedPurchasesState && cachedPurchasesState.userId === userId ? cachedPurchasesState.ids : [];
        return { ids: fallback, addedIds: [], authenticated: true };
      }

      const raw = await response.json() as Array<{ product_id: string }>;
      const ids = Array.from(new Set(raw.map((item) => item.product_id).filter(Boolean)));
      cachedPurchasesState = { userId, ids };

      const addedIds = await ensurePurchasedIdsInLibrary(ids, accessToken);
      return { ids, addedIds, authenticated: true };
    } catch {
      const fallback = getCachedPurchasedThemeIds().ids;
      return { ids: fallback, addedIds: [], authenticated: Boolean(options?.accessToken) };
    } finally {
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}
