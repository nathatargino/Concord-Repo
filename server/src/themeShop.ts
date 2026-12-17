import type { Express, Request, Response } from 'express';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { createHmac, timingSafeEqual } from 'crypto';
import { randomUUID } from 'crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

type ShopProduct = { id: string; name: string; description: string; price: number; free: boolean; preview: string; filePath: string };
const products: ShopProduct[] = [
  { id: 'aurora-gratis', name: 'Aurora Boreal', description: 'Azuis noturnos, verde aurora e superfícies suaves.', price: 0, free: true, preview: 'linear-gradient(135deg,#10252a,#176b61 55%,#b7f7d3)', filePath: 'aurora-gratis.json' },
  { id: 'lavanda-gratis', name: 'Lavanda', description: 'Uma paleta clara e tranquila em lilás e ameixa.', price: 0, free: true, preview: 'linear-gradient(135deg,#f7efff,#c2a9f3 55%,#7347a8)', filePath: 'lavanda-gratis.json' },
  { id: 'cosmos-premium', name: 'Cosmos', description: 'Nebulosa profunda, detalhes ciano e contraste refinado.', price: 0, free: true, preview: 'linear-gradient(135deg,#0c1029,#777bff 58%,#4de2df)', filePath: 'cosmos-premium.json' },
  { id: 'oceano-premium', name: 'Oceano', description: 'Azul profundo e turquesa para uma interface serena.', price: 0, free: true, preview: 'linear-gradient(135deg,#081d2a,#21abc3 58%,#73e4d3)', filePath: 'oceano-premium.json' },
  { id: 'gta-gratis', name: 'GTA', description: 'Pôr do sol de Vice City & Los Santos com dourado, magenta neon, verde grana e vidro fosco sobre arte exclusiva.', price: 0, free: true, preview: 'linear-gradient(135deg,#180e28,#ec4899 52%,#f59e0b)', filePath: 'tema-gta.json' },
  { id: 'anime-neko-sakura', name: 'Anime Neko Sakura', description: 'Tema de anime com rosa sakura, roxo translúcido e imagem de fundo visível nas superfícies do Concord.', price: 20, free: false, preview: 'linear-gradient(135deg,#1c1226,#9c3471 55%,#ff6bb5)', filePath: 'tema-neko-sakura.json' },
  { id: 'tema-winx', name: 'Winx', description: 'Tema inspirado nas Winx com magenta mágico, roxo translúcido e modais com leitura nítida.', price: 20, free: false, preview: 'linear-gradient(135deg,#12102a,#6d28d9 55%,#ff5cc8)', filePath: 'tema-winx.json' },
  { id: 'valorant-neon', name: 'Valorant Hush', description: 'Energia neon rosa e violeta sobre a arte oficial futurista de Valorant com vidro fosco.', price: 20, free: false, preview: 'linear-gradient(135deg,#120e24,#7c3aed 55%,#ff2e93)', filePath: 'tema-valorant-neon.json' },
  { id: 'viper-valorant', name: 'Viper Valorant', description: 'Névoa tóxica verde esmeralda, detalhes dourados e vidro escuro fosco inspirado na Viper.', price: 15, free: false, preview: 'linear-gradient(135deg,#07140d,#059669 55%,#34d399)', filePath: 'tema-viper-valorant.json' },
  { id: 'pantera-negra-neon', name: 'Pantera Negra', description: 'Vibranium roxo neon, grafite escuro de Wakanda e superfícies translúcidas com modais nítidos.', price: 20, free: false, preview: 'linear-gradient(135deg,#0b0718,#6b21a8 55%,#d946ef)', filePath: 'tema-pantera-negra-neon.json' },
  { id: 'minecraft', name: 'Minecraft', description: 'UI inspirada no Minecraft Launcher & Bedrock: ardósia Deepslate, botões 3D em relevo, diamante, XP dourado e redstone.', price: 20, free: false, preview: 'linear-gradient(135deg,#141714,#1E221E 52%,#3C8527)', filePath: 'tema-minecraft.json' },
];

const rawUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const supabaseUrl = rawUrl && !/^https?:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const admin: SupabaseClient | null = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } }) : null;
const mpToken = process.env.MP_ACCESS_TOKEN || '';
const mpWebhookSecret = process.env.MP_WEBHOOK_SECRET || '';
const publicServerUrl = (process.env.PUBLIC_SERVER_URL || '').replace(/\/$/, '');
const storageBucket = process.env.THEME_SHOP_STORAGE_BUCKET || 'theme-themes';
const api = 'https://api.mercadopago.com';
const cents = (amount: number) => Number((amount / 100).toFixed(2));
const COMBO_DISCOUNT_PERCENT = 10;
const applyComboDiscount = (rawCents: number) =>
  Math.max(1, Math.round((rawCents * (100 - COMBO_DISCOUNT_PERCENT)) / 100));

async function requireUser(req: Request, res: Response) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token || !admin) { res.status(admin ? 401 : 503).json({ error: admin ? 'Faça login para continuar.' : 'A loja ainda não foi configurada no servidor.' }); return null; }
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) { res.status(401).json({ error: 'Sessão inválida. Entre novamente.' }); return null; }
  return data.user;
}

function verifySignature(req: Request, paymentId: string): boolean {
  const signature = req.header('x-signature') || '';
  const requestId = req.header('x-request-id') || '';
  const parts = Object.fromEntries(signature.split(',').map((part) => part.trim().split('=')));
  if (!parts.ts || !parts.v1 || !mpWebhookSecret || !requestId || !paymentId) return false;
  const manifest = `id:${paymentId};request-id:${requestId};ts:${parts.ts};`;
  const expected = createHmac('sha256', mpWebhookSecret).update(manifest).digest('hex');
  const actualBuffer = Buffer.from(parts.v1, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

async function markPayment(paymentId: string) {
  if (!admin || !mpToken) throw new Error('Configuração de pagamento ausente.');
  const response = await fetch(`${api}/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Bearer ${mpToken}` } });
  if (!response.ok) throw new Error('Não foi possível consultar o pagamento no Mercado Pago.');
  const payment = await response.json() as { status?: string; external_reference?: string; transaction_amount?: number; currency_id?: string };
  const { data: order, error } = await admin.from('theme_shop_orders').select('*').eq('id', payment.external_reference).maybeSingle();
  if (error || !order || cents(order.amount_cents) !== Number(payment.transaction_amount) || payment.currency_id !== 'BRL') throw new Error('Pagamento não corresponde ao pedido.');
  if (payment.status !== 'approved') {
    await admin.from('theme_shop_orders').update({ status: payment.status || 'pending', updated_at: new Date().toISOString() }).eq('id', order.id);
    return;
  }
  const now = new Date().toISOString();
  const rows = (order.product_ids as string[]).map((productId) => ({ user_id: order.user_id, product_id: productId, order_id: order.id, created_at: now }));
  const { error: purchaseError } = await admin.from('theme_shop_purchases').upsert(rows, { onConflict: 'user_id,product_id' });
  if (purchaseError) throw purchaseError;
  const { error: orderError } = await admin.from('theme_shop_orders').update({ status: 'approved', payment_id: paymentId, updated_at: now }).eq('id', order.id);
  if (orderError) throw orderError;
}

export function registerThemeShopRoutes(app: Express) {
  app.get('/api/theme-shop/products', (_req, res) => res.json(products.map(({ filePath: _file, ...product }) => product)));

  app.post('/api/theme-shop/checkout', async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    if (!admin || !mpToken || !mpWebhookSecret || !publicServerUrl) return res.status(503).json({ error: 'Checkout Pix indisponível: configure as variáveis do Mercado Pago, Supabase e URL HTTPS pública no servidor.' });
    if (!user.email) return res.status(400).json({ error: 'Sua conta Concord precisa ter um e-mail para criar o pagamento Pix.' });
    const ids: string[] = Array.isArray(req.body?.productIds) ? [...new Set<string>(req.body.productIds.filter((id: unknown): id is string => typeof id === 'string'))] : [];
    const selected = ids.map((id) => products.find((product) => product.id === id));
    if (!selected.length || selected.some((product) => !product || product.free)) return res.status(400).json({ error: 'Selecione ao menos um tema pago válido.' });
    const validSelected = selected as ShopProduct[];

    const { data: existingPurchases, error: purchasesError } = await admin
      .from('theme_shop_purchases')
      .select('product_id')
      .eq('user_id', user.id);
    if (purchasesError) return res.status(500).json({ error: 'Não foi possível verificar seus temas atuais.' });

    const ownedIds = new Set((existingPurchases || []).map((row) => row.product_id));
    const remainingPaidProducts = products.filter((product) => !product.free && !ownedIds.has(product.id));
    const isBundleRequest = Boolean(req.body?.isBundle);
    const billableProducts = isBundleRequest
      ? validSelected.filter((product) => !ownedIds.has(product.id))
      : validSelected;
    if (!billableProducts.length) return res.status(400).json({ error: 'Você já possui todos os temas selecionados.' });

    const billableIdSet = new Set(billableProducts.map((product) => product.id));
    const coversAllRemainingPaid =
      remainingPaidProducts.length > 0 &&
      remainingPaidProducts.every((product) => billableIdSet.has(product.id));
    const qualifiesForComboDiscount =
      coversAllRemainingPaid && (isBundleRequest || billableProducts.length > 1);

    const rawTotalCents = billableProducts.reduce((sum, product) => sum + product.price, 0);
    const totalCents = qualifiesForComboDiscount ? applyComboDiscount(rawTotalCents) : rawTotalCents;
    const orderId = randomUUID();
    const { error: insertError } = await admin.from('theme_shop_orders').insert({ id: orderId, user_id: user.id, product_ids: billableProducts.map((product) => product.id), amount_cents: totalCents, status: 'pending' });
    if (insertError) return res.status(500).json({ error: 'Não foi possível iniciar o pedido.' });
    const checkoutDescription = qualifiesForComboDiscount
      ? `Combo Lojinha de Temas Concord (${billableProducts.length} ${billableProducts.length === 1 ? 'tema' : 'temas'} • ${COMBO_DISCOUNT_PERCENT}% OFF)`
      : billableProducts.length > 1
        ? `Combo Lojinha de Temas Concord (${billableProducts.length} temas)`
        : `Lojinha de Temas Concord: ${billableProducts[0].name}`;
    try {
      const response = await fetch(`${api}/v1/payments`, {
        method: 'POST', headers: { Authorization: `Bearer ${mpToken}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': orderId },
        body: JSON.stringify({ transaction_amount: cents(totalCents), description: checkoutDescription, payment_method_id: 'pix', payer: { email: user.email }, external_reference: orderId, notification_url: `${publicServerUrl}/api/theme-shop/webhook`, metadata: { order_id: orderId, user_id: user.id, product_ids: billableProducts.map((product) => product.id), combo_discount_percent: qualifiesForComboDiscount ? COMBO_DISCOUNT_PERCENT : 0 } }),
      });
      const payment = await response.json() as { id?: number; message?: string; point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string } } };
      if (!response.ok || !payment.id) throw new Error(payment.message || 'Mercado Pago recusou o pagamento.');
      const { error: updateError } = await admin.from('theme_shop_orders').update({ payment_id: String(payment.id) }).eq('id', orderId);
      if (updateError) throw updateError;
      const pix = payment.point_of_interaction?.transaction_data;
      return res.status(201).json({
        orderId,
        paymentId: String(payment.id),
        amountCents: totalCents,
        discountPercent: qualifiesForComboDiscount ? COMBO_DISCOUNT_PERCENT : 0,
        qrCode: pix?.qr_code,
        qrCodeBase64: pix?.qr_code_base64,
        ticketUrl: pix?.ticket_url,
      });
    } catch (error) {
      await admin.from('theme_shop_orders').update({ status: 'error' }).eq('id', orderId);
      return res.status(502).json({ error: error instanceof Error ? error.message : 'Falha ao gerar Pix.' });
    }
  });

  app.post('/api/theme-shop/webhook', async (req, res) => {
    const paymentId = String(req.query['data.id'] || req.body?.data?.id || '');
    if (!verifySignature(req, paymentId)) return res.sendStatus(401);
    try { await markPayment(paymentId); return res.sendStatus(200); }
    catch (error) { console.error('[Theme Shop] Webhook de pagamento:', error); return res.sendStatus(500); }
  });

  app.get('/api/theme-shop/orders/:id', async (req, res) => {
    const user = await requireUser(req, res);
    if (!user || !admin) return;
    const { data, error } = await admin.from('theme_shop_orders').select('id,status,amount_cents,product_ids').eq('id', req.params.id).eq('user_id', user.id).maybeSingle();
    if (error || !data) return res.status(404).json({ error: 'Pedido não encontrado.' });
    if (data.status === 'pending') {
      const { data: recent } = await admin.from('theme_shop_orders').select('payment_id').eq('id', data.id).maybeSingle();
      if (recent?.payment_id && mpToken) {
        try { const r = await fetch(`${api}/v1/payments/${encodeURIComponent(recent.payment_id)}`, { headers: { Authorization: `Bearer ${mpToken}` } }); const p = await r.json() as { status?: string }; if (p.status === 'approved') await markPayment(recent.payment_id); }
        catch (e) { console.error('[Theme Shop] Consulta do pedido:', e); }
      }
    }
    const { data: refreshed } = await admin.from('theme_shop_orders').select('id,status,amount_cents,product_ids').eq('id', data.id).single();
    return res.json(refreshed || data);
  });

  app.get('/api/theme-shop/purchases', async (req, res) => {
    const user = await requireUser(req, res);
    if (!user || !admin) return;
    const { data, error } = await admin.from('theme_shop_purchases').select('product_id,created_at').eq('user_id', user.id);
    if (error) return res.status(500).json({ error: 'Não foi possível carregar suas compras.' });
    return res.json(data || []);
  });

  app.get('/api/theme-shop/download/:productId', async (req, res) => {
    console.info('[Theme Shop] Download request:', { productId: req.params.productId });
    const user = await requireUser(req, res);
    if (!user || !admin) return;
    const product = products.find((item) => item.id === req.params.productId);
    if (!product) return res.status(404).json({ error: 'Tema não encontrado.' });
    const { data: purchase } = await admin.from('theme_shop_purchases').select('product_id').eq('user_id', user.id).eq('product_id', product.id).maybeSingle();
    if (!product.free && !purchase) return res.status(403).json({ error: 'Este tema ainda não foi comprado.' });
    if (product.free) return res.json({ url: `${process.env.THEME_SHOP_PUBLIC_URL || 'http://localhost:4174'}/themes/${product.filePath}` });
    let storageError: unknown;
    try {
      const { data, error } = await admin.storage.from(storageBucket).createSignedUrl(product.filePath, 90);
      if (data?.signedUrl) return res.json({ url: data.signedUrl });
      storageError = error;
    } catch (error) {
      storageError = error;
    }

    const assetPaths = [
      path.resolve(__dirname, 'theme-shop-assets', product.filePath),
      path.resolve(__dirname, '../theme-shop-assets', product.filePath),
      path.resolve(process.cwd(), 'theme-shop-assets', product.filePath),
      path.resolve(process.cwd(), 'server/theme-shop-assets', product.filePath),
    ];
    const error = storageError;
    try {
      let contents: string | undefined;
      let lastFileError: unknown;
      for (const assetPath of [...new Set(assetPaths)]) {
        try {
          contents = await readFile(assetPath, 'utf8');
          break;
        } catch (assetError) {
          lastFileError = assetError;
        }
      }
      if (!contents) throw lastFileError || new Error('Arquivo do tema não encontrado.');
      const theme = JSON.parse(contents) as { id?: string };
      if (theme.id !== product.id) throw new Error('O arquivo não corresponde ao tema solicitado.');
      return res.json({ theme });
    } catch (fileError) {
      console.error('[Theme Shop] Download failure details:', { productId: product.id, storageError, fileError, assetPaths });
      console.error('[Theme Shop] Arquivo do tema indisponível no Storage e no servidor:', error || fileError);
      return res.status(503).json({ error: 'Arquivo do tema não está disponível.' });
    }
  });
}
