import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';
import {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
} from './types';
import { registerHub, createRoom, getRoom, toRoomInfo, persistRoomToSupabase } from './hub';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import { registerThemeShopRoutes } from './themeShop';
import {
  fetchYouTubePlaylist,
  parseYouTubeInput,
  searchYouTubePlaylists,
} from './youtubePlaylist';

const app = express();
const httpServer = createServer(app);

const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
const PORT = process.env.PORT || 3001;

let rawServerUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
if (rawServerUrl && !rawServerUrl.startsWith('http://') && !rawServerUrl.startsWith('https://')) {
  rawServerUrl = `https://${rawServerUrl}`;
}
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const supabase = (rawServerUrl && supabaseKey) ? createClient(rawServerUrl, supabaseKey) : null;

// ─── MIDDLEWARE ────────────────────────────────────────────────────
const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    if (
      !origin ||
      origin === CLIENT_URL ||
      origin.startsWith('http://localhost') ||
      origin.startsWith('http://127.0.0.1') ||
      origin.includes('vercel.app') ||
      origin.includes('pages.dev')
    ) {
      callback(null, true);
    } else {
      callback(null, true); // Allow during local testing
    }
  },
  credentials: true,
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
registerThemeShopRoutes(app);

// Root health check endpoint
app.get('/', (_req, res) => {
  res.send('🚀 Concord Server is running!');
});
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// Serve static files from public folder
app.use('/uploads', express.static(path.join(__dirname, '../public/uploads')));

// ─── SOCKET.IO ────────────────────────────────────────────────────
const io = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(
  httpServer,
  {
    cors: {
      origin: (origin, callback) => callback(null, true),
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingTimeout: 60000,
    pingInterval: 25000,
    upgradeTimeout: 30000,
    maxHttpBufferSize: 1e7,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: true,
    },
  }
);

registerHub(io, supabase);

// ─── TURN/STUN CREDENTIALS ────────────────────────────────────────
app.get('/api/turn/credentials', async (_req, res) => {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const meteredApiKey = process.env.METERED_API_KEY;
  const meteredDomain = process.env.METERED_DOMAIN; // e.g. "yourapp.metered.live"

  if (meteredApiKey && meteredDomain) {
    try {
      const meteredRes = await fetch(
        `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${meteredApiKey}`
      );
      const meteredServers = await meteredRes.json();
      if (Array.isArray(meteredServers)) {
        iceServers.push(...meteredServers);
      }
    } catch (e) {
      console.error('Failed to fetch Metered TURN servers:', e);
    }
  } else {
    // Fallback: manual TURN config
    const turnKeyId = process.env.TURN_KEY_ID;
    const turnApiToken = process.env.TURN_API_TOKEN;
    const turnUrl = process.env.TURN_URL;
    if (turnKeyId && turnApiToken && turnUrl) {
      iceServers.push({ urls: turnUrl, username: turnKeyId, credential: turnApiToken });
    }
  }

  res.json({ iceServers });
});

// ─── YOUTUBE SEARCH ENDPOINT ──────────────────────────────────────
app.get('/api/youtube/search', async (req, res) => {
  const q = (req.query.q as string || '').trim();
  const type = (req.query.type as string || 'video').trim().toLowerCase();
  if (!q) return res.json([]);

  if (type === 'playlist') {
    try {
      const playlists = await searchYouTubePlaylists(q);
      return res.json(playlists);
    } catch (err) {
      console.error('[YouTube Playlist Search Error]', err);
      return res.json([]);
    }
  }

  try {
    const body = {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20231201.00.00',
          hl: 'pt',
          gl: 'BR'
        }
      },
      query: q
    };

    const response = await fetch('https://www.youtube.com/youtubei/v1/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      return res.json([]);
    }

    const data: any = await response.json();
    const sectionList = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const items: Array<{
      videoId: string;
      title: string;
      thumbnailUrl: string;
      channelTitle: string;
      duration?: string;
      publishedTime?: string;
      viewCount?: string;
    }> = [];

    for (const s of sectionList) {
      const contents = s.itemSectionRenderer?.contents || [];
      for (const item of contents) {
        if (item.videoRenderer && item.videoRenderer.videoId) {
          const v = item.videoRenderer;
          items.push({
            videoId: v.videoId,
            title: v.title?.runs?.[0]?.text || v.title?.simpleText || '',
            thumbnailUrl: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
            channelTitle: v.ownerText?.runs?.[0]?.text || 'YouTube',
            duration: v.lengthText?.simpleText || '',
            publishedTime: v.publishedTimeText?.simpleText || '',
            viewCount: v.shortViewCountText?.simpleText || v.viewCountText?.simpleText || ''
          });
        }
      }
    }

    return res.json(items);
  } catch (err) {
    console.error('[YouTube Search API Error]', err);
    return res.json([]);
  }
});

// ─── YOUTUBE PLAYLIST RESOLVER ENDPOINT ───────────────────────────
app.get('/api/youtube/playlist', async (req, res) => {
  const rawInput = ((req.query.url as string) || (req.query.list as string) || '').trim();
  const seedVideoId = ((req.query.v as string) || '').trim() || null;
  const maxParam = Number(req.query.max);
  const maxTracks = Number.isFinite(maxParam) && maxParam > 0 ? Math.min(200, Math.floor(maxParam)) : 150;

  if (!rawInput) {
    return res.status(400).json({ error: 'Informe um link ou ID de playlist do YouTube.' });
  }

  const parsed = parseYouTubeInput(rawInput);
  if (!parsed.playlistId) {
    return res.status(400).json({ error: 'Link de playlist do YouTube inválido.' });
  }

  try {
    const playlist = await fetchYouTubePlaylist(rawInput, {
      seedVideoId: seedVideoId || parsed.videoId,
      maxTracks,
    });
    if (!playlist || playlist.tracks.length === 0) {
      return res.status(404).json({
        error: 'Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.',
      });
    }
    return res.json(playlist);
  } catch (err) {
    console.error('[YouTube Playlist API Error]', err);
    return res.status(500).json({ error: 'Erro ao carregar playlist do YouTube.' });
  }
});

// ─── IMAGE UPLOAD ─────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.join(__dirname, '../public/uploads');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  },
});
const upload = multer({ 
  storage,
  limits: { fileSize: 1024 * 1024 * 1024 } // 1GB limit
});

app.post('/api/upload', (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'O arquivo excede o limite máximo permitido de 1GB.' });
      }
      return res.status(400).json({ error: `Erro no upload: ${err.message}` });
    } else if (err) {
      return res.status(500).json({ error: 'Erro interno ao processar upload.' });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'Nenhum arquivo enviado' });
    }
    
    // Return the public URL path
    const fileUrl = `/uploads/${req.file.filename}`;
    res.json({ url: fileUrl, filename: req.file.originalname, size: req.file.size });
  });
});


// ─── HEALTH CHECK ─────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── UNIFIED UPDATE MANIFEST (OTA + GITHUB + MICROSOFT STORE) ─────
const UPDATE_REPO = process.env.UPDATE_GITHUB_REPO || 'nathatargino/Concord-Repo';
const STORE_PRODUCT_ID = process.env.STORE_PRODUCT_ID || '9NKKNDB9VNJ9';
const MIN_PROTOCOL_VERSION = Math.max(1, Number(process.env.MIN_PROTOCOL_VERSION || 1));
const ENV_MIN_NATIVE_VERSION = (process.env.MIN_NATIVE_VERSION || '').trim() || undefined;
const MANIFEST_CACHE_TTL_MS = 2 * 60 * 1000;
const MANIFEST_FORCE_REFRESH_THROTTLE_MS = 15 * 1000;

interface CachedManifestState {
  data: Record<string, unknown> | null;
  fetchedAt: number;
}
const manifestCache: CachedManifestState = { data: null, fetchedAt: 0 };

app.get('/api/updates/manifest', async (req, res) => {
  const now = Date.now();
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const cacheAge = now - manifestCache.fetchedAt;
  const canUseCache =
    manifestCache.data !== null &&
    ((!forceRefresh && cacheAge < MANIFEST_CACHE_TTL_MS) ||
      (forceRefresh && cacheAge < MANIFEST_FORCE_REFRESH_THROTTLE_MS));

  if (canUseCache && manifestCache.data) {
    res.setHeader('Cache-Control', 'public, max-age=30');
    return res.json(manifestCache.data);
  }

  const remoteUrl =
    process.env.OTA_MANIFEST_URL ||
    `https://github.com/${UPDATE_REPO}/releases/latest/download/web-manifest.json`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    const response = await fetch(remoteUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Concord-Server-Manifest-Proxy/1.0',
      },
    });
    clearTimeout(timeout);

    if (!response.ok) {
      if (manifestCache.data) {
        return res.json(manifestCache.data);
      }
      return res.status(response.status === 404 ? 404 : 502).json({
        error: 'Manifesto de atualização indisponível no momento.',
        minProtocolVersion: MIN_PROTOCOL_VERSION,
        storeProductId: STORE_PRODUCT_ID,
        storeDeepLink: `ms-windows-store://pdp/?productid=${STORE_PRODUCT_ID}`,
        storeWebUrl: `https://apps.microsoft.com/detail/${STORE_PRODUCT_ID}`,
      });
    }

    const raw: any = await response.json();
    const enriched: Record<string, unknown> = {
      ...raw,
      minProtocolVersion: Math.max(
        MIN_PROTOCOL_VERSION,
        Number(raw?.minProtocolVersion || 1)
      ),
      minNativeVersion: ENV_MIN_NATIVE_VERSION || raw?.minNativeVersion || raw?.webVersion,
      storeProductId: raw?.storeProductId || STORE_PRODUCT_ID,
      storeDeepLink: raw?.storeDeepLink || `ms-windows-store://pdp/?productid=${raw?.storeProductId || STORE_PRODUCT_ID}`,
      storeWebUrl: raw?.storeWebUrl || `https://apps.microsoft.com/detail/${raw?.storeProductId || STORE_PRODUCT_ID}`,
      cachedAt: new Date(now).toISOString(),
    };

    manifestCache.data = enriched;
    manifestCache.fetchedAt = now;

    res.setHeader('Cache-Control', 'public, max-age=30');
    return res.json(enriched);
  } catch (err: any) {
    console.warn('[Updates Manifest] Falha ao buscar manifesto remoto:', err?.message || err);
    if (manifestCache.data) {
      return res.json(manifestCache.data);
    }
    return res.status(502).json({
      error: 'Erro ao consultar manifesto de atualização.',
      minProtocolVersion: MIN_PROTOCOL_VERSION,
      storeProductId: STORE_PRODUCT_ID,
      storeDeepLink: `ms-windows-store://pdp/?productid=${STORE_PRODUCT_ID}`,
      storeWebUrl: `https://apps.microsoft.com/detail/${STORE_PRODUCT_ID}`,
    });
  }
});

// ─── ROOM REST ENDPOINTS ──────────────────────────────────────────
// POST /api/rooms — Create a new room (returns room info)
app.post('/api/rooms', async (req, res) => {
  const { persistentId, code, id, isServer, name, isMusicRoom } = req.body;
  const room = createRoom(persistentId, code, id, isServer, name, isMusicRoom);
  const info = toRoomInfo(room);

  // Asynchronously persist room to Supabase DB if server environment variables are set
  // (com fallback compatível caso a coluna is_server ainda não exista no schema)
  if (supabase) {
    await persistRoomToSupabase(supabase, room);
  }

  res.json(info);
});

// GET /api/rooms/:idOrCode — Check if room exists and is valid
app.get('/api/rooms/:idOrCode', (req, res) => {
  const room = getRoom(req.params.idOrCode);
  if (!room) {
    return res.status(404).json({ error: 'Sala não encontrada ou expirada' });
  }
  res.json(toRoomInfo(room));
});

// ─── ROOM REDIRECT (For Desktop Invite Links) ─────────────────────
app.get('/room/:roomId', (req, res) => {
  const params = new URLSearchParams();
  if (typeof req.query.code === 'string' && req.query.code) params.set('code', req.query.code);
  if (req.query.server === '1') params.set('server', '1');
  if (req.query.music === '1') params.set('music', '1');
  const qs = params.toString();
  const redirectUrl = `${CLIENT_URL}/room/${req.params.roomId}${qs ? `?${qs}` : ''}`;
  res.redirect(redirectUrl);
});

// ─── START ────────────────────────────────────────────────────────
httpServer.listen(Number(PORT), '0.0.0.0', () => {
  console.log(`\n🚀 Concord Server running on http://0.0.0.0:${PORT}`);
  console.log(`   Accepting connections from: ${CLIENT_URL}\n`);
});
