export interface PlaylistTrack {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  duration?: string;
}

export interface ResolvedPlaylist {
  playlistId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  trackCount: number;
  tracks: PlaylistTrack[];
}

export interface YouTubePlaylistSearchResult {
  playlistId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  videoCount?: string;
}

const INNERTUBE_CLIENT = {
  clientName: 'WEB',
  clientVersion: '2.20241201.00.00',
  hl: 'pt',
  gl: 'BR',
};

const INNERTUBE_HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
};

const PLAYLIST_CACHE_TTL_MS = 10 * 60 * 1000;
const playlistCache = new Map<string, { data: ResolvedPlaylist; timestamp: number }>();

const UNAVAILABLE_TITLES = new Set([
  '[private video]',
  '[deleted video]',
  '[vídeo privado]',
  '[vídeo excluído]',
  'private video',
  'deleted video',
]);

export function extractVideoIdFromInput(input: string): string | null {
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

export function extractPlaylistIdFromInput(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  // Match ?list=... or &list=... in any YouTube / YouTube Music URL
  const listMatch = trimmed.match(/[?&]list=([a-zA-Z0-9_-]{10,})/);
  if (listMatch) {
    return listMatch[1];
  }

  // Raw playlist ID (common YouTube playlist prefixes)
  if (/^(PL|OLAK5uy_|RDCLAK5uy_|RD[A-Za-z0-9_-]{9,}|UU|LL|FL|EL)[a-zA-Z0-9_-]{8,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function parseYouTubeInput(input: string): {
  videoId: string | null;
  playlistId: string | null;
} {
  return {
    videoId: extractVideoIdFromInput(input),
    playlistId: extractPlaylistIdFromInput(input),
  };
}

function findAllByKey(obj: any, targetKey: string, out: any[] = []): any[] {
  if (!obj || typeof obj !== 'object') return out;
  if (Object.prototype.hasOwnProperty.call(obj, targetKey) && obj[targetKey] != null) {
    out.push(obj[targetKey]);
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      findAllByKey(obj[i], targetKey, out);
    }
  } else {
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val && typeof val === 'object') {
        findAllByKey(val, targetKey, out);
      }
    }
  }
  return out;
}

function getText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node.content === 'string') return node.content;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) {
    return node.runs.map((r: any) => r?.text || '').join('');
  }
  return '';
}

function isUnavailableTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase();
  return !normalized || UNAVAILABLE_TITLES.has(normalized);
}

function parseTracksFromPayload(data: any, seen: Set<string>, out: PlaylistTrack[], maxTracks: number): void {
  // 1. Modern YouTube structure: lockupViewModel
  const lockups = findAllByKey(data, 'lockupViewModel');
  for (const l of lockups) {
    if (out.length >= maxTracks) return;
    if (l.contentType && l.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') continue;
    const videoId = typeof l.contentId === 'string' ? l.contentId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) continue;

    const meta = l.metadata?.lockupMetadataViewModel;
    const title = getText(meta?.title).trim();
    if (isUnavailableTitle(title)) continue;

    const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const channelTitle =
      getText(rows[0]?.metadataParts?.[0]?.text).trim() ||
      meta?.image?.decoratedAvatarViewModel?.a11yLabel?.replace(/^Acessar o canal\s+/i, '').trim() ||
      'YouTube';

    let duration: string | undefined;
    const badges = findAllByKey(l.contentImage, 'thumbnailBadgeViewModel');
    for (const b of badges) {
      if (typeof b?.text === 'string' && /^\d+:\d{2}(:\d{2})?$/.test(b.text.trim())) {
        duration = b.text.trim();
        break;
      }
    }

    seen.add(videoId);
    out.push({
      videoId,
      title,
      channelTitle,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      duration,
    });
  }

  // 2. Legacy YouTube browse structure: playlistVideoRenderer
  const pvrs = findAllByKey(data, 'playlistVideoRenderer');
  for (const v of pvrs) {
    if (out.length >= maxTracks) return;
    const videoId = typeof v.videoId === 'string' ? v.videoId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) continue;

    const title = getText(v.title).trim();
    if (isUnavailableTitle(title)) continue;

    const channelTitle =
      getText(v.shortBylineText).trim() ||
      getText(v.ownerText).trim() ||
      'YouTube';
    const duration = getText(v.lengthText).trim() || undefined;

    seen.add(videoId);
    out.push({
      videoId,
      title,
      channelTitle,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      duration,
    });
  }

  // 3. Watch/Mix panel structure: playlistPanelVideoRenderer
  const ppvrs = findAllByKey(data, 'playlistPanelVideoRenderer');
  for (const v of ppvrs) {
    if (out.length >= maxTracks) return;
    const videoId = typeof v.videoId === 'string' ? v.videoId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) continue;

    const title = getText(v.title).trim();
    if (isUnavailableTitle(title)) continue;

    const channelTitle =
      getText(v.shortBylineText).trim() ||
      getText(v.longBylineText).trim() ||
      'YouTube';
    const duration = getText(v.lengthText).trim() || undefined;

    seen.add(videoId);
    out.push({
      videoId,
      title,
      channelTitle,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      duration,
    });
  }
}

function extractBrowseContinuationToken(data: any): string | null {
  const cmds = findAllByKey(data, 'continuationCommand');
  for (const cmd of cmds) {
    if (
      typeof cmd?.token === 'string' &&
      cmd.token.length > 10 &&
      cmd.request === 'CONTINUATION_REQUEST_TYPE_BROWSE'
    ) {
      return cmd.token;
    }
  }
  return null;
}

function extractPlaylistMetadata(data: any, fallbackId: string): { title: string; author: string } {
  const metaTitle = data?.metadata?.playlistMetadataRenderer?.title;
  const pageHeaderTitle = data?.header?.pageHeaderRenderer?.pageTitle;
  const legacyHeaderTitle = getText(data?.header?.playlistHeaderRenderer?.title);
  const panelRenderers = findAllByKey(data, 'playlistPanelRenderer');
  const panelTitle =
    getText(panelRenderers[0]?.titleText) ||
    (typeof panelRenderers[0]?.title === 'string' ? panelRenderers[0].title : '');

  const fallbackTitle = fallbackId.startsWith('RD') ? 'Mix do YouTube' : `Playlist ${fallbackId}`;
  const title = (metaTitle || pageHeaderTitle || legacyHeaderTitle || panelTitle || fallbackTitle).trim();

  // Author
  let author =
    getText(data?.header?.playlistHeaderRenderer?.ownerText).trim() ||
    getText(panelRenderers[0]?.longBylineText).trim() ||
    getText(panelRenderers[0]?.shortBylineText).trim();

  if (!author) {
    const headerRows =
      data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata?.contentMetadataViewModel
        ?.metadataRows || [];
    for (const row of headerRows) {
      const parts = row?.metadataParts || [];
      for (const part of parts) {
        const avatarText = getText(part?.avatarStack?.avatarStackViewModel?.text).trim();
        if (avatarText) {
          author = avatarText.replace(/^(?:por|de|by)\s+/i, '').trim();
          break;
        }
        const rawText = getText(part?.text).trim();
        if (rawText && !/^\d/.test(rawText) && !/playlist/i.test(rawText) && !/vídeo/i.test(rawText)) {
          author = rawText;
          break;
        }
      }
      if (author) break;
    }
  }

  return {
    title,
    author: author || 'YouTube',
  };
}

async function fetchViaBrowse(
  listId: string,
  maxTracks: number
): Promise<{ title: string; author: string; tracks: PlaylistTrack[] }> {
  const browseId = listId.startsWith('VL') ? listId : `VL${listId}`;
  const res = await fetch('https://www.youtube.com/youtubei/v1/browse', {
    method: 'POST',
    headers: INNERTUBE_HEADERS,
    body: JSON.stringify({
      context: { client: INNERTUBE_CLIENT },
      browseId,
    }),
  });

  if (!res.ok) {
    return { title: '', author: 'YouTube', tracks: [] };
  }

  const data: any = await res.json();
  const { title, author } = extractPlaylistMetadata(data, listId);
  const tracks: PlaylistTrack[] = [];
  const seen = new Set<string>();
  parseTracksFromPayload(data, seen, tracks, maxTracks);

  // Follow up to 2 continuation pages so large playlists (100-200 tracks) load completely
  let continuationToken = tracks.length < maxTracks ? extractBrowseContinuationToken(data) : null;
  let pagesFetched = 0;
  const usedTokens = new Set<string>();

  while (continuationToken && tracks.length < maxTracks && pagesFetched < 2 && !usedTokens.has(continuationToken)) {
    usedTokens.add(continuationToken);
    pagesFetched += 1;
    try {
      const contRes = await fetch('https://www.youtube.com/youtubei/v1/browse', {
        method: 'POST',
        headers: INNERTUBE_HEADERS,
        body: JSON.stringify({
          context: { client: INNERTUBE_CLIENT },
          continuation: continuationToken,
        }),
      });
      if (!contRes.ok) break;
      const contData: any = await contRes.json();
      const prevCount = tracks.length;
      parseTracksFromPayload(contData, seen, tracks, maxTracks);
      if (tracks.length === prevCount) break;
      continuationToken = tracks.length < maxTracks ? extractBrowseContinuationToken(contData) : null;
    } catch {
      break;
    }
  }

  return { title, author, tracks };
}

async function fetchViaNext(
  listId: string,
  seedVideoId: string | null,
  maxTracks: number
): Promise<{ title: string; author: string; tracks: PlaylistTrack[] }> {
  let effectiveVideoId = seedVideoId;
  // Mix IDs like RDdQw4w9WgXcQ or RDAMVMdQw4w9WgXcQ encode the seed videoId inside the listId
  if (!effectiveVideoId) {
    const rdMatch = listId.match(/^RD(?:AMVM|MM|CM|EM)?([a-zA-Z0-9_-]{11})$/);
    if (rdMatch) {
      effectiveVideoId = rdMatch[1];
    }
  }

  const body: Record<string, any> = {
    context: { client: INNERTUBE_CLIENT },
    playlistId: listId,
  };
  if (effectiveVideoId) {
    body.videoId = effectiveVideoId;
  }

  const res = await fetch('https://www.youtube.com/youtubei/v1/next', {
    method: 'POST',
    headers: INNERTUBE_HEADERS,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    return { title: '', author: 'YouTube', tracks: [] };
  }

  const data: any = await res.json();
  const { title, author } = extractPlaylistMetadata(data, listId);
  const tracks: PlaylistTrack[] = [];
  const seen = new Set<string>();
  parseTracksFromPayload(data, seen, tracks, maxTracks);

  return { title, author, tracks };
}

export async function fetchYouTubePlaylist(
  inputOrListId: string,
  options?: { seedVideoId?: string | null; maxTracks?: number }
): Promise<ResolvedPlaylist | null> {
  const parsed = parseYouTubeInput(inputOrListId);
  const listId = parsed.playlistId;
  if (!listId) return null;

  const seedVideoId = options?.seedVideoId || parsed.videoId;
  const maxTracks = Math.min(200, Math.max(1, options?.maxTracks ?? 150));

  const cacheKey = `${listId}::${seedVideoId || ''}::${maxTracks}`;
  const cached = playlistCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < PLAYLIST_CACHE_TTL_MS) {
    return cached.data;
  }

  // Mix / Radio playlists (RD... except RDCLAK5uy_ editorial playlists) work best via /next
  const isDynamicMix = listId.startsWith('RD') && !listId.startsWith('RDCLAK5uy_');

  let result: { title: string; author: string; tracks: PlaylistTrack[] } = {
    title: '',
    author: 'YouTube',
    tracks: [],
  };

  if (isDynamicMix) {
    result = await fetchViaNext(listId, seedVideoId, maxTracks);
    if (result.tracks.length === 0) {
      result = await fetchViaBrowse(listId, maxTracks);
    }
  } else {
    result = await fetchViaBrowse(listId, maxTracks);
    if (result.tracks.length === 0) {
      result = await fetchViaNext(listId, seedVideoId, maxTracks);
    }
  }

  if (result.tracks.length === 0) {
    return null;
  }

  const resolved: ResolvedPlaylist = {
    playlistId: listId,
    title: result.title || 'Playlist do YouTube',
    author: result.author || 'YouTube',
    thumbnailUrl: result.tracks[0].thumbnailUrl,
    trackCount: result.tracks.length,
    tracks: result.tracks,
  };

  playlistCache.set(cacheKey, { data: resolved, timestamp: Date.now() });
  return resolved;
}

export async function searchYouTubePlaylists(query: string): Promise<YouTubePlaylistSearchResult[]> {
  const q = (query || '').trim();
  if (!q) return [];

  const res = await fetch('https://www.youtube.com/youtubei/v1/search', {
    method: 'POST',
    headers: INNERTUBE_HEADERS,
    body: JSON.stringify({
      context: { client: INNERTUBE_CLIENT },
      query: q,
      params: 'EgIQAw%3D%3D', // YouTube filter: Playlists only
    }),
  });

  if (!res.ok) return [];
  const data: any = await res.json();

  const items: YouTubePlaylistSearchResult[] = [];
  const seen = new Set<string>();

  // 1. Modern lockupViewModel playlists
  const lockups = findAllByKey(data, 'lockupViewModel');
  for (const l of lockups) {
    if (l.contentType !== 'LOCKUP_CONTENT_TYPE_PLAYLIST') continue;
    const playlistId = typeof l.contentId === 'string' ? l.contentId.trim() : '';
    if (!playlistId || seen.has(playlistId)) continue;

    const meta = l.metadata?.lockupMetadataViewModel;
    const title = getText(meta?.title).trim();
    if (!title) continue;

    const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const channelTitle = getText(rows[0]?.metadataParts?.[0]?.text).trim() || 'YouTube';

    const badges = findAllByKey(l.contentImage, 'thumbnailBadgeViewModel');
    const videoCount = badges.find((b: any) => typeof b?.text === 'string' && b.text.trim())?.text?.trim();

    const sources = findAllByKey(l.contentImage, 'sources');
    const rawThumb =
      Array.isArray(sources[0]) && sources[0].length > 0
        ? sources[0][sources[0].length - 1]?.url || sources[0][0]?.url
        : '';

    seen.add(playlistId);
    items.push({
      playlistId,
      title,
      channelTitle,
      thumbnailUrl: rawThumb || '',
      videoCount,
    });
  }

  // 2. Legacy playlistRenderer
  const renderers = findAllByKey(data, 'playlistRenderer');
  for (const r of renderers) {
    const playlistId = typeof r.playlistId === 'string' ? r.playlistId.trim() : '';
    if (!playlistId || seen.has(playlistId)) continue;
    const title = getText(r.title).trim();
    if (!title) continue;
    const channelTitle = getText(r.shortBylineText).trim() || getText(r.longBylineText).trim() || 'YouTube';
    const thumb =
      r.thumbnails?.[0]?.thumbnails?.[0]?.url ||
      r.thumbnailRenderer?.playlistVideoThumbnailRenderer?.thumbnail?.thumbnails?.[0]?.url ||
      '';
    const videoCount = r.videoCount ? `${r.videoCount} vídeos` : undefined;

    seen.add(playlistId);
    items.push({
      playlistId,
      title,
      channelTitle,
      thumbnailUrl: thumb,
      videoCount,
    });
  }

  return items.slice(0, 15);
}
