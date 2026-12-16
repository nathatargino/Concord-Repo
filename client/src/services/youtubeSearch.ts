export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  thumbnailUrl: string;
  channelTitle: string;
  duration?: string;
  publishedTime?: string;
  viewCount?: string;
}

export interface YouTubePlaylistResult {
  playlistId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  trackCount: number;
  tracks: YouTubeSearchResult[];
}

export interface YouTubePlaylistSearchResult {
  playlistId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  videoCount?: string;
}

const API_KEY_STORAGE_KEY = 'concord_yt_api_key';

// In-memory cache with 10-minute TTL to preserve quota
interface CacheEntry {
  results: YouTubeSearchResult[];
  timestamp: number;
}
const searchCache = new Map<string, CacheEntry>();
const playlistCache = new Map<string, { data: YouTubePlaylistResult; timestamp: number }>();
const playlistSearchCache = new Map<string, { results: YouTubePlaylistSearchResult[]; timestamp: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
import { SERVER_URL } from '../config';

export function getStoredYouTubeApiKey(): string {
  try {
    const fromStorage = localStorage.getItem(API_KEY_STORAGE_KEY);
    if (fromStorage?.trim()) return fromStorage.trim();
  } catch {}
  return (import.meta as any).env?.VITE_YOUTUBE_API_KEY || '';
}

export function setStoredYouTubeApiKey(key: string): void {
  try {
    if (key.trim()) {
      localStorage.setItem(API_KEY_STORAGE_KEY, key.trim());
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {}
}

function decodeHtmlEntities(text: string): string {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return doc.documentElement.textContent || text;
}

/**
 * Searches YouTube for videos matching the query.
 * Prioritizes YouTube Data API v3 when an API key is available,
 * and falls back to resilient public endpoints if no key is set or on quota error.
 */
export async function searchYouTube(
  query: string,
  customApiKey?: string,
  signal?: AbortSignal
): Promise<YouTubeSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  // Check in-memory cache first
  const cacheKey = q.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.results;
  }

  // If user pasted a direct YouTube URL or raw 11-char videoId, return single preview
  const directId = extractDirectVideoId(q);
  if (directId) {
    try {
      const res = await fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${directId}`, { signal });
      const data = await res.json();
      const directResult: YouTubeSearchResult = {
        videoId: directId,
        title: data.title || 'Vídeo do YouTube',
        thumbnailUrl: `https://i.ytimg.com/vi/${directId}/mqdefault.jpg`,
        channelTitle: data.author_name || 'YouTube'
      };
      return [directResult];
    } catch {
      return [{
        videoId: directId,
        title: 'Vídeo do YouTube',
        thumbnailUrl: `https://i.ytimg.com/vi/${directId}/mqdefault.jpg`,
        channelTitle: 'YouTube'
      }];
    }
  }

  const apiKey = customApiKey?.trim() || getStoredYouTubeApiKey();

  // Try official YouTube Data API v3 if API key exists
  if (apiKey) {
    try {
      const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=15&q=${encodeURIComponent(q)}&key=${apiKey}&regionCode=BR&relevanceLanguage=pt`;
      const response = await fetch(url, { signal });
      
      if (response.ok) {
        const data = await response.json();
        const items: YouTubeSearchResult[] = (data.items || []).map((item: any) => ({
          videoId: item.id?.videoId,
          title: decodeHtmlEntities(item.snippet?.title || ''),
          thumbnailUrl: `https://i.ytimg.com/vi/${item.id?.videoId}/mqdefault.jpg`,
          channelTitle: decodeHtmlEntities(item.snippet?.channelTitle || 'YouTube')
        })).filter((item: YouTubeSearchResult) => !!item.videoId);

        searchCache.set(cacheKey, { results: items, timestamp: Date.now() });
        return items;
      }
      
      console.warn(`[YouTube Search] Data API returned status ${response.status}. Trying backend search...`);
    } catch (err: any) {
      if (err.name === 'AbortError') throw err;
      console.warn('[YouTube Search] Official API request failed, switching to backend search:', err);
    }
  }

  // 1st Priority: Concord Backend InnerTube Endpoint (fast, official PT-BR results, direct YouTube CDN thumbnails)
  try {
    const backendRes = await fetch(`${SERVER_URL}/api/youtube/search?q=${encodeURIComponent(q)}`, { signal });
    if (backendRes.ok) {
      const items: YouTubeSearchResult[] = await backendRes.json();
      if (Array.isArray(items) && items.length > 0) {
        // Ensure thumbnail URLs are direct i.ytimg.com CDN
        const cleaned = items.map(it => ({
          ...it,
          thumbnailUrl: `https://i.ytimg.com/vi/${it.videoId}/mqdefault.jpg`
        }));
        searchCache.set(cacheKey, { results: cleaned, timestamp: Date.now() });
        return cleaned;
      }
    }
  } catch (err: any) {
    if (err.name === 'AbortError') throw err;
    console.warn('[YouTube Search] Backend search failed, switching to public fallback:', err);
  }

  // Fallback: Public Invidious / Piped search instances with region=BR
  return await searchViaFallback(q, cacheKey, signal);
}

export function extractDirectVideoId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const patterns = [
    /(?:[?&]v=)([a-zA-Z0-9_-]{11})/,
    /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    /(?:embed\/)([a-zA-Z0-9_-]{11})/,
    /(?:shorts\/)([a-zA-Z0-9_-]{11})/,
    /(?:live\/)([a-zA-Z0-9_-]{11})/,
    /(?:\/v\/)([a-zA-Z0-9_-]{11})/,
  ];
  for (const p of patterns) {
    const match = trimmed.match(p);
    if (match) return match[1];
  }
  return null;
}

export function extractPlaylistId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/[?&]list=([a-zA-Z0-9_-]{10,})/);
  if (match) return match[1];
  if (/^(PL|OLAK5uy_|RDCLAK5uy_|RD[A-Za-z0-9_-]{9,}|UU|LL|FL|EL)[a-zA-Z0-9_-]{8,}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export async function fetchYouTubePlaylist(
  urlOrPlaylistId: string,
  signal?: AbortSignal
): Promise<YouTubePlaylistResult> {
  const raw = (urlOrPlaylistId || '').trim();
  const listId = extractPlaylistId(raw);
  if (!listId) {
    throw new Error('Link de playlist do YouTube inválido.');
  }

  const seedVideoId = extractDirectVideoId(raw);
  const cacheKey = `${listId}::${seedVideoId || ''}`;
  const cached = playlistCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  // 1st Priority: Concord Backend InnerTube Playlist Resolver
  try {
    const params = new URLSearchParams({ url: raw });
    if (seedVideoId) params.set('v', seedVideoId);
    const res = await fetch(`${SERVER_URL}/api/youtube/playlist?${params.toString()}`, { signal });
    if (res.ok) {
      const data: YouTubePlaylistResult = await res.json();
      if (data && Array.isArray(data.tracks) && data.tracks.length > 0) {
        const cleaned: YouTubePlaylistResult = {
          ...data,
          thumbnailUrl: data.thumbnailUrl || `https://i.ytimg.com/vi/${data.tracks[0].videoId}/mqdefault.jpg`,
          tracks: data.tracks.map((t) => ({
            ...t,
            thumbnailUrl: `https://i.ytimg.com/vi/${t.videoId}/mqdefault.jpg`,
          })),
        };
        playlistCache.set(cacheKey, { data: cleaned, timestamp: Date.now() });
        return cleaned;
      }
    } else if (res.status === 400 || res.status === 404) {
      // Try public fallback before surfacing the error
      const errBody = await res.json().catch(() => null);
      const fallback = await fetchPlaylistViaFallback(listId, signal);
      if (fallback) {
        playlistCache.set(cacheKey, { data: fallback, timestamp: Date.now() });
        return fallback;
      }
      throw new Error(
        errBody?.error || 'Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.'
      );
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    // Try fallback on network errors
    const fallback = await fetchPlaylistViaFallback(listId, signal);
    if (fallback) {
      playlistCache.set(cacheKey, { data: fallback, timestamp: Date.now() });
      return fallback;
    }
    throw err instanceof Error ? err : new Error('Erro ao carregar playlist do YouTube.');
  }

  const fallback = await fetchPlaylistViaFallback(listId, signal);
  if (fallback) {
    playlistCache.set(cacheKey, { data: fallback, timestamp: Date.now() });
    return fallback;
  }

  throw new Error('Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.');
}

async function fetchPlaylistViaFallback(
  listId: string,
  signal?: AbortSignal
): Promise<YouTubePlaylistResult | null> {
  // Optional YouTube Data API v3 fallback if user configured a key
  const apiKey = getStoredYouTubeApiKey();
  if (apiKey) {
    try {
      const [plMetaRes, itemsRes] = await Promise.all([
        fetch(
          `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${encodeURIComponent(listId)}&key=${apiKey}`,
          { signal }
        ),
        fetch(
          `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(listId)}&key=${apiKey}`,
          { signal }
        ),
      ]);
      if (itemsRes.ok) {
        const itemsData = await itemsRes.json();
        const metaData = plMetaRes.ok ? await plMetaRes.json() : null;
        const plSnippet = metaData?.items?.[0]?.snippet;
        const tracks: YouTubeSearchResult[] = (itemsData.items || [])
          .map((item: any) => {
            const vId = item?.snippet?.resourceId?.videoId;
            return {
              videoId: vId,
              title: decodeHtmlEntities(item?.snippet?.title || ''),
              thumbnailUrl: `https://i.ytimg.com/vi/${vId}/mqdefault.jpg`,
              channelTitle: decodeHtmlEntities(
                item?.snippet?.videoOwnerChannelTitle || item?.snippet?.channelTitle || 'YouTube'
              ),
            };
          })
          .filter(
            (t: YouTubeSearchResult) =>
              t.videoId &&
              t.videoId.length === 11 &&
              t.title &&
              t.title !== 'Private video' &&
              t.title !== 'Deleted video'
          );
        if (tracks.length > 0) {
          return {
            playlistId: listId,
            title: decodeHtmlEntities(plSnippet?.title || 'Playlist do YouTube'),
            author: decodeHtmlEntities(plSnippet?.channelTitle || 'YouTube'),
            thumbnailUrl: tracks[0].thumbnailUrl,
            trackCount: tracks.length,
            tracks,
          };
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  const fallbackEndpoints = [
    `https://api.piped.private.coffee/playlists/${encodeURIComponent(listId)}`,
    `https://inv.tux.pizza/api/v1/playlists/${encodeURIComponent(listId)}`,
    `https://invidious.jing.rocks/api/v1/playlists/${encodeURIComponent(listId)}`,
  ];

  for (const endpoint of fallbackEndpoints) {
    try {
      const res = await fetch(endpoint, { signal });
      if (!res.ok) continue;
      const data = await res.json();

      // Piped format
      if (Array.isArray(data?.relatedStreams)) {
        const tracks: YouTubeSearchResult[] = data.relatedStreams
          .map((it: any) => {
            const vId = it.url ? String(it.url).replace('/watch?v=', '').slice(0, 11) : it.id;
            return {
              videoId: vId,
              title: decodeHtmlEntities(it.title || ''),
              thumbnailUrl: `https://i.ytimg.com/vi/${vId}/mqdefault.jpg`,
              channelTitle: decodeHtmlEntities(it.uploaderName || 'YouTube'),
              duration: it.duration ? formatDurationSeconds(it.duration) : undefined,
            };
          })
          .filter((t: YouTubeSearchResult) => t.videoId && t.videoId.length === 11);

        if (tracks.length > 0) {
          return {
            playlistId: listId,
            title: decodeHtmlEntities(data.name || 'Playlist do YouTube'),
            author: decodeHtmlEntities(data.uploader || 'YouTube'),
            thumbnailUrl: tracks[0].thumbnailUrl,
            trackCount: tracks.length,
            tracks,
          };
        }
      }

      // Invidious format
      if (Array.isArray(data?.videos)) {
        const tracks: YouTubeSearchResult[] = data.videos
          .map((it: any) => ({
            videoId: it.videoId,
            title: decodeHtmlEntities(it.title || ''),
            thumbnailUrl: `https://i.ytimg.com/vi/${it.videoId}/mqdefault.jpg`,
            channelTitle: decodeHtmlEntities(it.author || 'YouTube'),
            duration: it.lengthSeconds ? formatDurationSeconds(it.lengthSeconds) : undefined,
          }))
          .filter((t: YouTubeSearchResult) => t.videoId && t.videoId.length === 11);

        if (tracks.length > 0) {
          return {
            playlistId: listId,
            title: decodeHtmlEntities(data.title || 'Playlist do YouTube'),
            author: decodeHtmlEntities(data.author || 'YouTube'),
            thumbnailUrl: tracks[0].thumbnailUrl,
            trackCount: tracks.length,
            tracks,
          };
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  return null;
}

export async function searchYouTubePlaylists(
  query: string,
  signal?: AbortSignal
): Promise<YouTubePlaylistSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const cacheKey = q.toLowerCase();
  const cached = playlistSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.results;
  }

  try {
    const res = await fetch(
      `${SERVER_URL}/api/youtube/search?q=${encodeURIComponent(q)}&type=playlist`,
      { signal }
    );
    if (res.ok) {
      const items: YouTubePlaylistSearchResult[] = await res.json();
      if (Array.isArray(items)) {
        playlistSearchCache.set(cacheKey, { results: items, timestamp: Date.now() });
        return items;
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    console.warn('[YouTube Playlist Search] Backend search failed:', err);
  }

  return [];
}

async function searchViaFallback(q: string, cacheKey: string, signal?: AbortSignal): Promise<YouTubeSearchResult[]> {
  const fallbackEndpoints = [
    `https://api.piped.private.coffee/search?q=${encodeURIComponent(q)}&filter=videos&region=BR`,
    `https://inv.tux.pizza/api/v1/search?q=${encodeURIComponent(q)}&type=video&region=BR&hl=pt-BR`,
    `https://invidious.jing.rocks/api/v1/search?q=${encodeURIComponent(q)}&type=video&region=BR&hl=pt-BR`
  ];

  for (const endpoint of fallbackEndpoints) {
    try {
      const res = await fetch(endpoint, { signal });
      if (!res.ok) continue;
      const data = await res.json();

      let items: YouTubeSearchResult[] = [];

      // Piped format
      if (Array.isArray(data.items)) {
        items = data.items.map((it: any) => {
          const vId = it.url ? it.url.replace('/watch?v=', '') : it.id;
          return {
            videoId: vId,
            title: decodeHtmlEntities(it.title || ''),
            thumbnailUrl: `https://i.ytimg.com/vi/${vId}/mqdefault.jpg`,
            channelTitle: decodeHtmlEntities(it.uploaderName || 'YouTube'),
            duration: it.duration ? formatDurationSeconds(it.duration) : undefined
          };
        }).filter((it: YouTubeSearchResult) => it.videoId && it.videoId.length === 11);
      } 
      // Invidious format
      else if (Array.isArray(data)) {
        items = data.map((it: any) => ({
          videoId: it.videoId,
          title: decodeHtmlEntities(it.title || ''),
          thumbnailUrl: `https://i.ytimg.com/vi/${it.videoId}/mqdefault.jpg`,
          channelTitle: decodeHtmlEntities(it.author || 'YouTube'),
          duration: it.lengthSeconds ? formatDurationSeconds(it.lengthSeconds) : undefined
        })).filter((it: YouTubeSearchResult) => it.videoId && it.videoId.length === 11);
      }

      if (items.length > 0) {
        searchCache.set(cacheKey, { results: items, timestamp: Date.now() });
        return items;
      }
    } catch (err: any) {
      if (err.name === 'AbortError') throw err;
      // Try next endpoint
    }
  }

  return [];
}

function formatDurationSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}
