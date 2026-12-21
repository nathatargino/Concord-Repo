import { Server, Socket } from 'socket.io';
import {
  ClientMeta,
  ClientOutdatedPayload,
  ClientToServerEvents,
  InterServerEvents,
  MusicFloatingMessage,
  MusicItem,
  MusicSkipVoteEndedPayload,
  MusicSkipVoteState,
  RoomInfo,
  ServerChannel,
  ServerToClientEvents,
  SocketData,
  UserInfo,
  WatchSession,
} from './types';
import { fetchYouTubePlaylist, parseYouTubeInput } from './youtubePlaylist';

type IoServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
type IoSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

// ─── ROOM MANAGER ──────────────────────────────────────────────────────────────

const ROOM_DURATION_MS = 14 * 60 * 60 * 1000; // 14 hours
const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours — mensagens temporárias em servidores e DMs
const ROOM_CODE_LENGTH = 6;

function isMessageWithin24h(sentAt?: number | string | null): boolean {
  if (sentAt === undefined || sentAt === null) return true;
  const ts = typeof sentAt === 'number' ? sentAt : new Date(sentAt).getTime();
  if (!Number.isFinite(ts) || ts <= 0) return true;
  return Date.now() - ts < MESSAGE_TTL_MS;
}

function pruneExpiredRoomMessages(room: RoomState): void {
  if (!room.messageHistory.length) return;
  const cutoff = Date.now() - MESSAGE_TTL_MS;
  room.messageHistory = room.messageHistory.filter((m) => !m.sentAt || m.sentAt >= cutoff);
}
const MIN_PROTOCOL_VERSION = Math.max(1, Number(process.env.MIN_PROTOCOL_VERSION || 1));
const HUB_STORE_PRODUCT_ID = process.env.STORE_PRODUCT_ID || '9NKKNDB9VNJ9';

function buildOutdatedPayload(clientProtocolVersion: number | undefined, blocking: boolean): ClientOutdatedPayload {
  return {
    reason: 'protocol',
    message: blocking
      ? 'Sua versão do Concord está desatualizada e incompatível com as chamadas de voz atuais. Atualize o aplicativo para entrar na call com seus amigos.'
      : 'Há uma nova atualização importante do Concord disponível. Atualize para evitar problemas em chamadas de voz.',
    minProtocolVersion: MIN_PROTOCOL_VERSION,
    clientProtocolVersion,
    storeProductId: HUB_STORE_PRODUCT_ID,
    storeDeepLink: `ms-windows-store://pdp/?productid=${HUB_STORE_PRODUCT_ID}`,
    storeWebUrl: `https://apps.microsoft.com/detail/${HUB_STORE_PRODUCT_ID}`,
    blocking,
  };
}

function isProtocolOutdated(meta?: ClientMeta): boolean {
  if (MIN_PROTOCOL_VERSION <= 1) {
    // Enquanto o protocolo mínimo for 1, apenas bloqueia se o cliente reportar explicitamente < 1
    return typeof meta?.protocolVersion === 'number' && meta.protocolVersion < MIN_PROTOCOL_VERSION;
  }
  const clientProto = typeof meta?.protocolVersion === 'number' ? meta.protocolVersion : 0;
  return clientProto < MIN_PROTOCOL_VERSION;
}

export interface StoredMessage {
  userName: string;
  message: string;
  timestamp: string;
  type?: string;
  url?: string;
  filename?: string;
  channelId?: string;
  avatarUrl?: string | null;
  sentAt?: number;
}

export interface MusicSkipVoteInternal {
  token: number;
  trackTitle: string;
  initiatedBy: string;
  initiatedBySocketId: string;
  yesVoters: Map<string, string>; // voterKey -> socketId
  noVoters: Map<string, string>;  // voterKey -> socketId
  expiresAt: number;
  timer: NodeJS.Timeout | null;
}

export interface RoomState {
  id: string;
  code: string;
  name?: string;
  iconUrl?: string;
  isServer?: boolean;
  isMusicRoom?: boolean;
  channels: ServerChannel[];
  createdAt: number;
  expiresAt: number;
  adminIds: string[];
  adminPersistentIds: string[];
  ownerId?: string;
  subOwnerIds?: string[];
  users: Map<string, UserInfo>;
  voiceUsers: Set<string>;
  screenSharingUsers: Set<string>;
  musicQueue: MusicItem[];
  currentMusicToken: number | null;
  currentMusicVideoId: string | null;
  currentMusicStartTime: number | null;
  currentMusicTitle: string | null;
  currentMusicRequestedBy: string | null;
  currentMusicPaused: boolean;
  currentMusicPausedPosition: number | null;
  currentMusicEndedVoters: Set<string>;
  musicEndedTimer?: NodeJS.Timeout | null;
  skipVote?: MusicSkipVoteInternal | null;
  watchSession: WatchSession | null;
  messageHistory: StoredMessage[];
  knownMembers?: Map<string, any>;
}

const rooms = new Map<string, RoomState>();
const codeToRoomId = new Map<string, string>(); // reverse lookup
const screenViewersMap = new Map<string, Map<string, string>>(); // broadcasterId -> (viewerSocketId -> viewerName)
const pendingFriendRequests = new Map<string, any[]>(); // targetIdentifier -> list of pending request payloads
const pendingDirectMessages = new Map<string, any[]>(); // targetIdentifier -> list of pending DM payloads
const emptyRoomCleanupTimers = new Map<string, NodeJS.Timeout>(); // roomId -> timeout for destroying empty rooms
const pendingDisconnects = new Map<string, NodeJS.Timeout>(); // socketId -> grace period timer for temporary disconnects

function findTargetSocket(io: IoServer, targetId: string, senderSocketId: string): IoSocket | null {
  const direct = io.sockets.sockets.get(targetId);
  if (direct) return direct;
  const cleanT = (targetId || '').trim().toLowerCase().replace(/^@/, '');
  const cleanTNoTag = cleanT.includes('#') ? cleanT.split('#')[0].trim() : cleanT;
  for (const [sId, s] of io.sockets.sockets) {
    if (sId === senderSocketId) continue;
    const sName = (s.data.user?.name || '').trim().toLowerCase().replace(/^@/, '');
    const sNameClean = sName.includes('#') ? sName.split('#')[0].trim() : sName;
    if (
      s.data.userId === targetId ||
      s.data.persistentId === targetId ||
      (cleanT && (sName === cleanT || sNameClean === cleanTNoTag || sNameClean === cleanT || sName === cleanTNoTag))
    ) {
      return s;
    }
  }
  return null;
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function generateCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function createRoom(
  persistentId?: string,
  customCode?: string,
  customId?: string,
  isServer?: boolean,
  serverName?: string,
  isMusicRoom?: boolean
): RoomState {
  const id = customId || generateId();
  let code = customCode ? customCode.toUpperCase() : generateCode();
  // Ensure code uniqueness if auto-generated
  if (!customCode) {
    while (codeToRoomId.has(code)) {
      code = generateCode();
    }
  }
  const effectiveIsServer = Boolean(isServer && !isMusicRoom && !code.startsWith('MUS-'));
  const effectiveIsMusicRoom = Boolean(!effectiveIsServer && (isMusicRoom || code.startsWith('MUS-')));
  const now = Date.now();
  const defaultChannel: ServerChannel = { id: 'ch-geral', name: 'Geral', serverId: id };
  const room: RoomState = {
    id,
    code,
    name: serverName || (effectiveIsServer ? 'Servidor Concord' : effectiveIsMusicRoom ? `Sala de Música ${code}` : `Sala ${code}`),
    isServer: effectiveIsServer,
    isMusicRoom: effectiveIsMusicRoom,
    channels: effectiveIsServer ? [defaultChannel] : [],
    createdAt: now,
    expiresAt: effectiveIsServer ? Infinity : now + ROOM_DURATION_MS,
    adminIds: [],
    adminPersistentIds: persistentId ? [persistentId] : [],
    subOwnerIds: [],
    users: new Map(),
    voiceUsers: new Set(),
    screenSharingUsers: new Set(),
    musicQueue: [],
    currentMusicToken: null,
    currentMusicVideoId: null,
    currentMusicStartTime: null,
    currentMusicTitle: null,
    currentMusicRequestedBy: null,
    currentMusicPaused: false,
    currentMusicPausedPosition: null,
    currentMusicEndedVoters: new Set(),
    musicEndedTimer: null,
    watchSession: null,
    messageHistory: [],
    knownMembers: new Map(),
  };
  rooms.set(id, room);
  codeToRoomId.set(code, id);
  console.log(`[Room] Created ${effectiveIsServer ? 'server' : effectiveIsMusicRoom ? 'music room' : 'room'} ${id} (code: ${code})`);
  return room;
}

/**
 * Persiste uma sala/servidor na tabela `rooms` do Supabase.
 * - Tenta gravar com `is_server`; se a coluna não existir no schema (PGRST204), grava em modo compatível.
 * - Ignora conflito de código duplicado (23505), pois significa que a sala já está persistida.
 */
export async function persistRoomToSupabase(supabaseClient: any, room: RoomState): Promise<void> {
  const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const basePayload: Record<string, unknown> = {
    code: room.code,
    name: room.name || (room.isServer ? 'Servidor Concord' : `Sala ${room.code}`),
  };
  if (room.id && isUuid(room.id)) {
    basePayload.id = room.id;
  }

  try {
    let { error } = await supabaseClient.from('rooms').insert({ ...basePayload, is_server: !!room.isServer });
    if (error && (error.code === 'PGRST204' || error.message?.includes('is_server'))) {
      ({ error } = await supabaseClient.from('rooms').insert(basePayload));
    }
    if (error && error.code !== '23505') {
      console.warn(`[Room] Falha ao persistir ${room.code} no Supabase:`, error.message);
    } else if (!error) {
      console.log(`[Room] ${room.isServer ? 'Servidor' : 'Sala'} ${room.code} persistido no Supabase`);
    }
  } catch (err) {
    console.warn(`[Room] Exceção ao persistir ${room.code} no Supabase:`, err);
  }
}

export function getRoom(idOrCode: string): RoomState | null {
  // Try direct ID first
  if (rooms.has(idOrCode)) {
    const room = rooms.get(idOrCode)!;
    if (!room.isServer && Date.now() > room.expiresAt) {
      destroyRoom(room.id);
      return null;
    }
    return room;
  }
  // Try by code
  const id = codeToRoomId.get(idOrCode.toUpperCase());
  if (id) {
    const room = rooms.get(id);
    if (!room) return null;
    if (!room.isServer && Date.now() > room.expiresAt) {
      destroyRoom(room.id);
      return null;
    }
    return room;
  }
  return null;
}

export function destroyRoom(roomId: string) {
  const pendingTimer = emptyRoomCleanupTimers.get(roomId);
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    emptyRoomCleanupTimers.delete(roomId);
  }
  const room = rooms.get(roomId);
  if (!room) return;
  // Permanent servers should NEVER be destroyed automatically
  if (room.isServer) return;
  if (room.musicEndedTimer) {
    clearTimeout(room.musicEndedTimer);
    room.musicEndedTimer = null;
  }
  codeToRoomId.delete(room.code);
  rooms.delete(roomId);
  console.log(`[Room] Destroyed room ${roomId}`);
}

export function forceDestroyServer(roomIdOrCode: string) {
  let targetRoom = rooms.get(roomIdOrCode);
  if (!targetRoom && codeToRoomId.has(roomIdOrCode.toUpperCase())) {
    const id = codeToRoomId.get(roomIdOrCode.toUpperCase());
    if (id) targetRoom = rooms.get(id);
  }
  if (!targetRoom) return;
  const pendingTimer = emptyRoomCleanupTimers.get(targetRoom.id);
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    emptyRoomCleanupTimers.delete(targetRoom.id);
  }
  codeToRoomId.delete(targetRoom.code);
  rooms.delete(targetRoom.id);
  console.log(`[Room] Force destroyed empty server ${targetRoom.id} (${targetRoom.code})`);
}

// Clean up expired rooms every 5 minutes (ignoring permanent servers)
setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    if (!room.isServer && now > room.expiresAt) {
      destroyRoom(id);
    }
  }
}, 5 * 60 * 1000);

export function toRoomInfo(room: RoomState): RoomInfo {
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    iconUrl: room.iconUrl,
    isServer: room.isServer,
    isMusicRoom: Boolean(room.isMusicRoom),
    channels: room.channels,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    userCount: room.users.size,
    adminIds: room.adminIds,
    ownerId: room.ownerId,
    subOwnerIds: room.subOwnerIds,
  };
}

// ─── HELPERS ───────────────────────────────────────────────────────────────────

function extractVideoId(url: string): string | null {
  const trimmed = url.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  const patterns = [
    /(?:v=)([a-zA-Z0-9_-]{11})/,
    /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    /(?:embed\/)([a-zA-Z0-9_-]{11})/,
    /(?:shorts\/)([a-zA-Z0-9_-]{11})/,
    /(?:live\/)([a-zA-Z0-9_-]{11})/,
    /(?:v\/)([a-zA-Z0-9_-]{11})/,
  ];
  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match) return match[1];
  }
  return null;
}

function broadcastUserList(io: IoServer, room: RoomState) {
  io.to(room.id).emit('user_list', Array.from(room.users.values()));
  if (room.isServer && room.knownMembers) {
    (io.to(room.id) as any).emit('server_members', Array.from(room.knownMembers.values()));
  }
}

function handleAdminReassignment(socketId: string, io: IoServer, room: RoomState) {
  // Servidores permanentes NUNCA reatribuem cargo de Dono/Admin quando um usuário desconecta ou fica offline!
  // O dono só pode mudar se explicitamente transferido ou sair voluntariamente.
  if (room.isServer) return;

  if (room.adminIds.includes(socketId)) {
    room.adminIds = room.adminIds.filter(id => id !== socketId);
    if (room.adminIds.length === 0 && room.users.size > 0) {
      const nextAdminId = room.users.keys().next().value;
      if (nextAdminId) {
        room.adminIds = [nextAdminId];
        const nextAdminUser = room.users.get(nextAdminId);
        if (nextAdminUser && nextAdminUser.persistentId) {
          if (!room.adminPersistentIds.includes(nextAdminUser.persistentId)) {
            room.adminPersistentIds.push(nextAdminUser.persistentId);
          }
        }
        io.to(nextAdminId).emit('toast_notification', 'Você agora é um administrador!', 'info');
      }
    }
    io.to(room.id).emit('room_info', toRoomInfo(room));
  }
}

const MAX_QUEUE_SIZE = 200;
let lastMusicToken = 0;

function nextMusicToken(): number {
  const now = Date.now();
  lastMusicToken = now > lastMusicToken ? now : lastMusicToken + 1;
  return lastMusicToken;
}

function shuffleTracks<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function enqueuePlaylistTracks(
  io: IoServer,
  room: RoomState,
  tracks: Array<{ videoId: string; title?: string }>,
  options: {
    requester: string;
    playlistTitle?: string;
    playNow?: boolean;
    shuffle?: boolean;
  }
): number {
  const sanitized = tracks
    .map((t) => ({
      videoId: extractVideoId(t.videoId || '') || '',
      title: (t.title && t.title.trim()) || '',
    }))
    .filter((t) => Boolean(t.videoId));

  if (sanitized.length === 0) return 0;

  const ordered = options.shuffle ? shuffleTracks(sanitized) : sanitized;
  const shouldStartImmediately =
    Boolean(options.playNow) || room.currentMusicToken === null || !room.currentMusicVideoId;

  let addedCount = 0;
  let queueTracks = ordered;

  if (shouldStartImmediately) {
    const [first, ...rest] = ordered;
    const firstToken = nextMusicToken();
    const firstTitle = first.title || first.videoId;
    clearMusicEndedVote(room);
    room.currentMusicToken = firstToken;
    room.currentMusicVideoId = first.videoId;
    room.currentMusicStartTime = Date.now();
    room.currentMusicTitle = firstTitle;
    room.currentMusicRequestedBy = options.requester;
    room.currentMusicPaused = false;
    room.currentMusicPausedPosition = null;
    io.to(room.id).emit('play_youtube', first.videoId, 0, firstToken, options.requester, firstTitle);
    if (room.code) {
      io.to(room.code).emit('play_youtube', first.videoId, 0, firstToken, options.requester, firstTitle);
    }
    addedCount += 1;
    queueTracks = rest;
  }

  const availableSlots = Math.max(0, MAX_QUEUE_SIZE - room.musicQueue.length);
  const toQueue = queueTracks.slice(0, availableSlots);

  if (options.playNow && toQueue.length > 0) {
    // Quando o usuário escolhe "Tocar Playlist Agora", coloca o restante da playlist logo no topo da fila
    const items: MusicItem[] = toQueue.map((t) => ({
      videoId: t.videoId,
      token: nextMusicToken(),
      requestedBy: options.requester,
      title: t.title || t.videoId,
    }));
    room.musicQueue.unshift(...items);
    if (room.musicQueue.length > MAX_QUEUE_SIZE) {
      room.musicQueue.length = MAX_QUEUE_SIZE;
    }
    addedCount += items.length;
  } else {
    for (const t of toQueue) {
      room.musicQueue.push({
        videoId: t.videoId,
        token: nextMusicToken(),
        requestedBy: options.requester,
        title: t.title || t.videoId,
      });
      addedCount += 1;
    }
  }

  broadcastQueueUpdate(io, room);

  if (!room.isMusicRoom) {
    const plLabel = options.playlistTitle ? `"${options.playlistTitle}"` : 'uma playlist';
    io.to(room.id).emit(
      'toast_notification',
      `${options.requester} adicionou ${plLabel} (${addedCount} ${addedCount === 1 ? 'música' : 'músicas'}) à fila`,
      'info'
    );
  }

  return addedCount;
}

function broadcastQueueUpdate(io: IoServer, room: RoomState) {
  io.to(room.id).emit('music_queue_update', [...room.musicQueue]);
}

const MUSIC_SKIP_VOTE_DURATION_MS = 25_000;
const MUSIC_SKIP_THRESHOLD_RATIO = 0.30;
const FLOATING_MSG_RATE_LIMIT_MS = 350;
const lastFloatingMessageAt = new Map<string, number>();

function isRoomOwnerForMusic(room: RoomState, socket: IoSocket): boolean {
  const u = room.users.get(socket.id);
  const pid = socket.data.persistentId || u?.persistentId;
  const uid = socket.data.userId;
  if (room.adminIds.includes(socket.id)) return true;
  if (pid && room.adminPersistentIds.includes(pid)) return true;
  if (u?.role === 'owner') return true;
  if (room.ownerId && (room.ownerId === socket.id || (uid && room.ownerId === uid) || (pid && room.ownerId === pid))) {
    return true;
  }
  return false;
}

function getVoterKey(socket: IoSocket): string {
  return socket.data.persistentId || socket.data.userId || socket.id;
}

function computeRequiredSkipVotes(totalEligible: number): number {
  if (totalEligible <= 1) return 1;
  return Math.max(2, Math.ceil(totalEligible * MUSIC_SKIP_THRESHOLD_RATIO));
}

function buildSkipVotePayload(room: RoomState, vote: MusicSkipVoteInternal, isNew = false): MusicSkipVoteState {
  const totalEligible = Math.max(1, room.users.size);
  const requiredVotes = computeRequiredSkipVotes(totalEligible);
  const yesCount = vote.yesVoters.size;
  const noCount = vote.noVoters.size;
  const percent = Math.min(100, Math.round((yesCount / totalEligible) * 100));

  const yesVoterIds: string[] = [];
  for (const [k, sid] of vote.yesVoters.entries()) {
    yesVoterIds.push(k);
    if (sid && sid !== k) yesVoterIds.push(sid);
  }
  const noVoterIds: string[] = [];
  for (const [k, sid] of vote.noVoters.entries()) {
    noVoterIds.push(k);
    if (sid && sid !== k) noVoterIds.push(sid);
  }

  return {
    roomId: room.id,
    roomName: room.name || `Sala de Música ${room.code}`,
    token: vote.token,
    trackTitle: vote.trackTitle,
    initiatedBy: vote.initiatedBy,
    initiatedBySocketId: vote.initiatedBySocketId,
    yesCount,
    noCount,
    totalEligible,
    requiredVotes,
    percent,
    expiresAt: vote.expiresAt,
    yesVoterIds,
    noVoterIds,
    isNew,
  };
}

function clearMusicSkipVote(
  io: IoServer | null,
  room: RoomState,
  result?: MusicSkipVoteEndedPayload['result'],
  actorName?: string
) {
  const active = room.skipVote;
  if (!active) return;
  if (active.timer) {
    clearTimeout(active.timer);
    active.timer = null;
  }
  room.skipVote = null;
  if (io && result) {
    io.to(room.id).emit('music_skip_vote_ended', {
      roomId: room.id,
      token: active.token,
      result,
      trackTitle: active.trackTitle,
      actorName,
    });
  }
}

function clearMusicEndedVote(room: RoomState) {
  if (room.musicEndedTimer) {
    clearTimeout(room.musicEndedTimer);
    room.musicEndedTimer = null;
  }
  room.currentMusicEndedVoters.clear();
}

function clearCurrentMusicState(room: RoomState, io?: IoServer) {
  clearMusicEndedVote(room);
  clearMusicSkipVote(io || null, room, io ? 'cancelled' : undefined);
  room.currentMusicToken = null;
  room.currentMusicVideoId = null;
  room.currentMusicStartTime = null;
  room.currentMusicTitle = null;
  room.currentMusicRequestedBy = null;
  room.currentMusicPaused = false;
  room.currentMusicPausedPosition = null;
}

function getCurrentMusicElapsed(room: RoomState): number {
  if (room.currentMusicPaused && room.currentMusicPausedPosition !== null) {
    return Math.max(0, Math.floor(room.currentMusicPausedPosition));
  }
  if (room.currentMusicStartTime !== null) {
    return Math.max(0, Math.floor((Date.now() - room.currentMusicStartTime) / 1000));
  }
  return 0;
}

function emitCurrentMusicToSocket(targetSocket: IoSocket, room: RoomState) {
  if (!room.currentMusicVideoId || room.currentMusicToken === null) return;
  const elapsed = getCurrentMusicElapsed(room);
  if (room.currentMusicPaused) {
    targetSocket.emit('pause_youtube', room.currentMusicVideoId, elapsed, room.currentMusicToken);
  } else {
    targetSocket.emit(
      'play_youtube',
      room.currentMusicVideoId,
      elapsed,
      room.currentMusicToken,
      room.currentMusicRequestedBy || undefined,
      room.currentMusicTitle || undefined
    );
  }
  if (room.isMusicRoom && room.skipVote && room.skipVote.token === room.currentMusicToken) {
    targetSocket.emit('music_skip_vote_update', buildSkipVotePayload(room, room.skipVote, false));
  }
}

function playNextInQueue(io: IoServer, room: RoomState) {
  clearMusicEndedVote(room);
  clearMusicSkipVote(io, room, 'cancelled');
  if (room.musicQueue.length === 0) {
    const prevToken = room.currentMusicToken ?? 0;
    clearCurrentMusicState(room, io);
    io.to(room.id).emit('stop_youtube', prevToken);
    return;
  }
  const next = room.musicQueue.shift()!;
  room.currentMusicToken = next.token;
  room.currentMusicVideoId = next.videoId;
  room.currentMusicStartTime = Date.now();
  room.currentMusicTitle = next.title || next.videoId;
  room.currentMusicRequestedBy = next.requestedBy || null;
  room.currentMusicPaused = false;
  room.currentMusicPausedPosition = null;
  io.to(room.id).emit('play_youtube', next.videoId, 0, next.token, next.requestedBy, next.title);
  if (room.code) {
    io.to(room.code).emit('play_youtube', next.videoId, 0, next.token, next.requestedBy, next.title);
  }
  broadcastQueueUpdate(io, room);
}

// ─── REGISTER HUB ──────────────────────────────────────────────────────────────

export function registerHub(io: IoServer, supabaseClient?: any) {
  // Limpeza periódica (a cada 10 min) de mensagens com mais de 24h (memória + Supabase)
  const runExpiredMessagesPurge = async () => {
    const cutoffMs = Date.now() - MESSAGE_TTL_MS;
    const cutoffIso = new Date(cutoffMs).toISOString();

    for (const room of rooms.values()) {
      pruneExpiredRoomMessages(room);
    }

    for (const [key, list] of pendingDirectMessages.entries()) {
      const kept = list.filter((m: any) => isMessageWithin24h(m?.createdAt));
      if (kept.length === 0) pendingDirectMessages.delete(key);
      else if (kept.length !== list.length) pendingDirectMessages.set(key, kept);
    }

    if (supabaseClient) {
      try {
        await supabaseClient.from('messages').delete().lt('created_at', cutoffIso);
      } catch {}
      try {
        await supabaseClient.from('direct_messages').delete().lt('created_at', cutoffIso);
      } catch {}
    }
  };

  setTimeout(() => { runExpiredMessagesPurge().catch(() => {}); }, 30_000);
  setInterval(() => { runExpiredMessagesPurge().catch(() => {}); }, 10 * 60 * 1000);

  io.on('connection', (socket: IoSocket) => {
    const auth = (socket.handshake?.auth || {}) as Record<string, any>;
    const clientMeta: ClientMeta = {
      webVersion: typeof auth.webVersion === 'string' ? auth.webVersion : undefined,
      nativeVersion: typeof auth.nativeVersion === 'string' ? auth.nativeVersion : undefined,
      protocolVersion: typeof auth.protocolVersion === 'number' ? auth.protocolVersion : undefined,
      channel: auth.channel === 'web' || auth.channel === 'github' || auth.channel === 'msstore' ? auth.channel : undefined,
    };
    socket.data.clientMeta = clientMeta;

    console.log(
      `[+] Connected: ${socket.id}${clientMeta.webVersion ? ` (v${clientMeta.webVersion}, channel=${clientMeta.channel || 'unknown'}, proto=${clientMeta.protocolVersion ?? '?'})` : ''}`
    );

    if (isProtocolOutdated(clientMeta)) {
      socket.emit('client_outdated', buildOutdatedPayload(clientMeta.protocolVersion, true));
    }

    if (socket.recovered) {
      console.log(`[+] Connection state recovered for socket: ${socket.id}`);
      const pending = pendingDisconnects.get(socket.id);
      if (pending) {
        clearTimeout(pending);
        pendingDisconnects.delete(socket.id);
        console.log(`[Socket] Reconnection within grace period for ${socket.id}`);
      }
      const room = getCurrentRoom();
      if (room) {
        const emptyTimer = emptyRoomCleanupTimers.get(room.id);
        if (emptyTimer) {
          clearTimeout(emptyTimer);
          emptyRoomCleanupTimers.delete(room.id);
        }
        broadcastUserList(io, room);
      }
    }

    let user: UserInfo = { id: socket.id, name: '', avatarUrl: null, inVoice: false, screenSharing: false, micMuted: false, callMuted: false };
    socket.data.user = user;

    // Helper: get current room (returns null if socket not in a room)
    function getCurrentRoom(): RoomState | null {
      const roomId = socket.data.roomId;
      if (!roomId) return null;
      return rooms.get(roomId) ?? null;
    }

    // ─── CREATE ROOM / SERVER ──────────────────────────────────────
    socket.on('create_room', (persistentId?: string, isServer?: boolean, serverName?: string, isMusicRoom?: boolean) => {
      const room = createRoom(persistentId, undefined, undefined, isServer, serverName, isMusicRoom);
      room.adminIds = [socket.id];
      socket.data.roomId = room.id;
      socket.join(room.id);
      user = { id: socket.id, persistentId, name: '', avatarUrl: user.avatarUrl || null, inVoice: false, screenSharing: false, micMuted: false, callMuted: false };
      room.users.set(socket.id, user);
      socket.emit('room_joined', toRoomInfo(room));
      console.log(`[Room] ${socket.id} created and joined ${room.isServer ? 'server' : room.isMusicRoom ? 'music room' : 'room'} ${room.id}`);
    });

    // ─── LEAVE ROOM (Saída limpa para Home) ────────────────────────
    socket.on('leave_room', () => {
      const prevRoomId = socket.data.roomId;
      if (!prevRoomId) return;
      const prevRoom = rooms.get(prevRoomId);
      socket.data.roomId = undefined;
      socket.leave(prevRoomId);
      if (!prevRoom) return;

      handleLeaveVoice(socket, io, user, prevRoom);
      prevRoom.users.delete(socket.id);
      prevRoom.currentMusicEndedVoters.delete(socket.id);

      if (prevRoom.users.size === 0 && !prevRoom.isServer) {
        if (!emptyRoomCleanupTimers.has(prevRoom.id)) {
          const timer = setTimeout(() => {
            emptyRoomCleanupTimers.delete(prevRoom.id);
            const r = rooms.get(prevRoom.id);
            if (r && r.users.size === 0 && !r.isServer) {
              destroyRoom(prevRoom.id);
            }
          }, 60000);
          emptyRoomCleanupTimers.set(prevRoom.id, timer);
        }
      } else {
        handleAdminReassignment(socket.id, io, prevRoom);
        broadcastUserList(io, prevRoom);
      }
    });

    // ─── JOIN ROOM / SERVER ────────────────────────────────────────
    socket.on('join_room', async (roomIdOrCode: string, persistentId?: string, fallbackCode?: string, isServerHint?: boolean, serverNameHint?: string, initialAvatarUrl?: string | null, isMusicRoomHint?: boolean) => {
      const cleanIdOrCode = (roomIdOrCode || '').trim();
      let room = getRoom(cleanIdOrCode);
      if (!room && fallbackCode) {
        room = getRoom(fallbackCode.trim());
      }

      // Auto-restore or create room state in memory so socket is never disconnected/orphaned
      if (!room) {
        let isMusicRoom = Boolean(
          isMusicRoomHint ||
          cleanIdOrCode.toUpperCase().startsWith('MUS-') ||
          (fallbackCode && fallbackCode.toUpperCase().startsWith('MUS-'))
        );
        let isServer = !isMusicRoom && Boolean(
          isServerHint || 
          cleanIdOrCode.toUpperCase().startsWith('SRV-') || 
          (fallbackCode && fallbackCode.toUpperCase().startsWith('SRV-'))
        );

        // ── PERSISTÊNCIA: Tentar restaurar servidor do Supabase ──────
        // Quando o processo Node reinicia, a memória é perdida mas o Supabase
        // ainda tem os dados. Buscamos pelo UUID ou pelo código antes de rejeitar.
        if (supabaseClient) {
          try {
            const candidates = [cleanIdOrCode, fallbackCode].filter(Boolean) as string[];
            let dbRoom: any = null;

            for (const candidate of candidates) {
              const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate);
              
              // Buscar sala de forma resiliente mesmo se a coluna is_server não existir no schema cache
              const { data, error } = await supabaseClient
                .from('rooms')
                .select('*')
                .or(isUUID ? `id.eq.${candidate},code.ilike.${candidate}` : `code.ilike.${candidate}`)
                .maybeSingle();

              if (error) {
                console.warn('[Hub] Supabase fetch room error:', error.message);
              }

              if (data) {
                const isServerRoom = Boolean(data.is_server) || (Boolean(data.code) && data.code.toUpperCase().startsWith('SRV-'));
                dbRoom = { ...data, is_server: isServerRoom };
                break;
              } else {
                // Fallback por nome caso o candidato seja o nome legível do servidor
                const { data: nameData } = await supabaseClient
                  .from('rooms')
                  .select('*')
                  .ilike('name', candidate)
                  .order('created_at', { ascending: false })
                  .limit(1)
                  .maybeSingle();
                if (nameData) {
                  const isServerRoom = Boolean(nameData.is_server) || (Boolean(nameData.code) && nameData.code.toUpperCase().startsWith('SRV-'));
                  dbRoom = { ...nameData, is_server: isServerRoom };
                  break;
                }
              }
            }

            if (dbRoom) {
              const isMusicRoomRestored = Boolean(
                isMusicRoom ||
                dbRoom.is_music_room ||
                (Boolean(dbRoom.code) && dbRoom.code.toUpperCase().startsWith('MUS-'))
              );
              const isServerRoom = !isMusicRoomRestored && Boolean(dbRoom.is_server);
              isServer = isServerRoom;
              isMusicRoom = isMusicRoomRestored;
              console.log(`[Room] Restaurando ${isServerRoom ? 'servidor' : isMusicRoomRestored ? 'sala de música' : 'sala temporária'} "${dbRoom.name}" (${dbRoom.id}) do Supabase`);

              // Buscar canais se for servidor
              let restoredChannels: any[] = [];
              if (isServerRoom) {
                try {
                  const { data: chData } = await supabaseClient
                    .from('server_channels')
                    .select('id, name, server_id')
                    .eq('server_id', dbRoom.id)
                    .order('created_at', { ascending: true });
                  if (chData && chData.length > 0) {
                    restoredChannels = chData.map((ch: any) => ({ id: ch.id, name: ch.name, serverId: ch.server_id }));
                  }
                } catch (chErr) {
                  console.warn('[Room] Erro ao restaurar canais:', chErr);
                }
                if (restoredChannels.length === 0) {
                  restoredChannels = [{ id: 'ch-geral', name: 'Geral', serverId: dbRoom.id }];
                }
              }

              // Buscar admins/donos e membros conhecidos se for servidor
              let restoredAdminPersistentIds: string[] = [];
              const restoredKnownMembers = new Map<string, any>();
              if (isServerRoom) {
                try {
                  const { data: memData } = await supabaseClient
                    .from('server_members')
                    .select('id, user_id, username, role, custom_role_name, custom_role_emoji, custom_role_color')
                    .eq('server_id', dbRoom.id);
                  if (memData) {
                    for (const m of memData) {
                      if (m.role === 'owner' || m.role === 'sub_owner') {
                        if (m.user_id) restoredAdminPersistentIds.push(m.user_id);
                      }
                      if (m.username) {
                        restoredKnownMembers.set(m.username.toLowerCase(), {
                          id: m.id || m.username,
                          username: m.username,
                          role: m.role || 'member',
                          customRole: m.custom_role_name ? {
                            name: m.custom_role_name,
                            emoji: m.custom_role_emoji || '🛡️',
                            color: m.custom_role_color || '#5865f2',
                            isAdmin: m.role === 'sub_owner' || m.role === 'owner',
                          } : undefined,
                        });
                      }
                    }
                  }
                } catch (memErr) {
                  console.warn('[Room] Erro ao restaurar membros/admins:', memErr);
                }
              }

              // Restaurar room em memória com dados do Supabase
              const now = Date.now();
              const createdAtMs = dbRoom.created_at ? new Date(dbRoom.created_at).getTime() : now;
              const safeCreatedAt = Number.isFinite(createdAtMs) ? createdAtMs : now;
              const restored: RoomState = {
                id: dbRoom.id,
                code: dbRoom.code,
                name: dbRoom.name,
                iconUrl: dbRoom.icon_url || undefined,
                isServer: isServerRoom,
                isMusicRoom: isMusicRoomRestored,
                channels: restoredChannels,
                createdAt: safeCreatedAt,
                expiresAt: isServerRoom ? Infinity : safeCreatedAt + ROOM_DURATION_MS,
                adminIds: [],
                adminPersistentIds: restoredAdminPersistentIds,
                ownerId: dbRoom.created_by || undefined,
                subOwnerIds: [],
                users: new Map(),
                voiceUsers: new Set(),
                screenSharingUsers: new Set(),
                musicQueue: [],
                currentMusicToken: null,
                currentMusicVideoId: null,
                currentMusicStartTime: null,
                currentMusicTitle: null,
                currentMusicRequestedBy: null,
                currentMusicPaused: false,
                currentMusicPausedPosition: null,
                currentMusicEndedVoters: new Set(),
                musicEndedTimer: null,
                watchSession: null,
                messageHistory: [],
                knownMembers: restoredKnownMembers,
              };
              rooms.set(restored.id, restored);
              codeToRoomId.set(restored.code, restored.id);
              room = restored;
            }
          } catch (sbErr) {
            console.warn('[Room] Falha ao consultar Supabase para restaurar servidor:', sbErr);
          }
        }

        // Se ainda não encontrou nem na memória nem no banco, cria em memória caso tenha código de fallback (evita race condition ao criar sala rápida)
        if (!room && fallbackCode && fallbackCode.trim()) {
          room = createRoom(persistentId, fallbackCode.trim().toUpperCase(), cleanIdOrCode, isServer, serverNameHint, isMusicRoom);
          console.log(`[Room] Auto-created ${isServer ? 'server' : isMusicRoom ? 'music room' : 'temp room'} ${room.id} (code: ${room.code}) on join_room`);
          // Persistir no Supabase: salas que existiam apenas em memória (ex: criadas quando o insert
          // original falhou) somem quando o processo reinicia e ficam impossíveis de achar pelo código.
          if (supabaseClient) {
            persistRoomToSupabase(supabaseClient, room).catch(() => {});
          }
        }

        if (!room) {
          socket.emit('room_error', 'Código de convite ou sala inválida ou expirada.');
          return;
        }
      }

      // Garantir que aliases (cleanIdOrCode e fallbackCode) apontem para a mesma RoomState canônica
      if (room) {
        if (cleanIdOrCode && cleanIdOrCode !== room.id && !rooms.has(cleanIdOrCode)) {
          rooms.set(cleanIdOrCode, room);
        }
        if (fallbackCode && fallbackCode.toUpperCase() !== room.code) {
          codeToRoomId.set(fallbackCode.toUpperCase(), room.id);
        }
      }

      // Consultar dados oficiais no DB do Supabase se o servidor for permanente
      if (supabaseClient && room.isServer) {
        const isRoomUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(room.id);
        const filterStr = isRoomUuid ? `code.eq.${room.code},id.eq.${room.id}` : `code.eq.${room.code}`;
        supabaseClient
          .from('rooms')
          .select('name, icon_url, created_by')
          .or(filterStr)
          .maybeSingle()
          .then(({ data: dbRoom }: any) => {
            if (dbRoom) {
              let updated = false;
              if (dbRoom.name && dbRoom.name !== room.name) {
                room.name = dbRoom.name;
                updated = true;
              }
              if (dbRoom.icon_url !== undefined && dbRoom.icon_url !== room.iconUrl) {
                room.iconUrl = dbRoom.icon_url;
                updated = true;
              }
              if (dbRoom.created_by) {
                room.ownerId = dbRoom.created_by;
              }
              if (updated) {
                io.to(room.id).emit('room_info', toRoomInfo(room));
              }
            }
          })
          .catch((err: any) => console.warn('[Hub Supabase Sync Error]:', err));
      }

      // Sair completamente da sala/servidor anterior ao trocar de sala para nunca misturar listas de usuários
      const prevRoomId = socket.data.roomId;
      if (prevRoomId && prevRoomId !== room.id) {
        const prevRoom = rooms.get(prevRoomId);
        if (prevRoom) {
          handleLeaveVoice(socket, io, user, prevRoom);
          prevRoom.users.delete(socket.id);
          if (prevRoom.users.size === 0 && !prevRoom.isServer) {
            destroyRoom(prevRoom.id);
          } else {
            handleAdminReassignment(socket.id, io, prevRoom);
            broadcastUserList(io, prevRoom);
          }
          socket.leave(prevRoomId);
        }
      }

      socket.data.roomId = room.id;
      if (persistentId) {
        socket.data.persistentId = persistentId;
      }
      
      socket.join(room.id);

      // Cancelar qualquer timer de destruição agendada para esta sala
      const emptyTimer = emptyRoomCleanupTimers.get(room.id);
      if (emptyTimer) {
        clearTimeout(emptyTimer);
        emptyRoomCleanupTimers.delete(room.id);
        console.log(`[Room] Cancelada destruição da sala temporária ${room.id} (usuário re-entrou)`);
      }

      // Limpar socket antigo/fantasma da mesma máquina/dispositivo (ex: F5 ou reconexão sob alta latência)
      if (persistentId) {
        for (const [existingSocketId, existingUser] of room.users.entries()) {
          if (existingSocketId !== socket.id && existingUser.persistentId === persistentId) {
            console.log(`[Room] Limpando socket fantasma anterior ${existingSocketId} para o persistentId ${persistentId}`);
            const pending = pendingDisconnects.get(existingSocketId);
            if (pending) {
              clearTimeout(pending);
              pendingDisconnects.delete(existingSocketId);
            }
            if (existingUser.inVoice || room.voiceUsers.has(existingSocketId)) {
              handleLeaveVoice(existingSocketId, io, existingUser, room);
            }
            screenViewersMap.delete(existingSocketId);
            for (const [broadcasterId, viewers] of screenViewersMap) {
              if (viewers.delete(existingSocketId)) {
                const viewerList = Array.from(viewers.entries()).map(([id, name]) => ({ id, name }));
                io.to(broadcasterId).emit('screen_viewers_updated', { broadcasterId, viewers: viewerList });
                if (viewers.size === 0) screenViewersMap.delete(broadcasterId);
              }
            }
            room.users.delete(existingSocketId);
            room.voiceUsers.delete(existingSocketId);
            room.screenSharingUsers.delete(existingSocketId);
            room.adminIds = room.adminIds.filter(id => id !== existingSocketId);
            if (room.subOwnerIds) {
              room.subOwnerIds = room.subOwnerIds.filter(id => id !== existingSocketId);
            }
          }
        }
      }
      
      if (persistentId && room.adminPersistentIds.includes(persistentId)) {
        if (!room.adminIds.includes(socket.id)) {
          room.adminIds.push(socket.id);
        }
      } else if (!room.isServer && room.adminIds.length === 0) {
        // Apenas salas temporárias atribuem admin ao primeiro participante
        room.adminIds.push(socket.id);
        if (persistentId && !room.adminPersistentIds.includes(persistentId)) {
          room.adminPersistentIds.push(persistentId);
        }
      }
      
      const effectiveAvatar = initialAvatarUrl || user.avatarUrl || null;
      user = room.users.get(socket.id) ?? { 
        id: socket.id, 
        persistentId, 
        name: user.name || '', 
        avatarUrl: effectiveAvatar,
        inVoice: false, 
        screenSharing: false, 
        micMuted: false, 
        callMuted: false 
      };
      if (effectiveAvatar) {
        user.avatarUrl = effectiveAvatar;
      }
      room.users.set(socket.id, user);
      socket.data.user = user;

      if (room.isServer) {
        if (!room.knownMembers) room.knownMembers = new Map();
        if (user.name) {
          const existing = room.knownMembers.get(user.name.toLowerCase());
          room.knownMembers.set(user.name.toLowerCase(), {
            id: user.id,
            username: user.name,
            avatarUrl: user.avatarUrl || existing?.avatarUrl || null,
            role: user.role || existing?.role || 'member',
            customRole: existing?.customRole,
          });
        }
      }

      if (supabaseClient && room.isServer) {
        const isValidUUID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
        (async () => {
          let actualDbServerId = isValidUUID(room.id) ? room.id : null;
          if (!actualDbServerId && room.code) {
            const { data: dbR } = await supabaseClient
              .from('rooms')
              .select('id')
              .ilike('code', room.code)
              .maybeSingle();
            if (dbR?.id && isValidUUID(dbR.id)) actualDbServerId = dbR.id;
          }

          if (actualDbServerId) {
            if (user.name) {
              const { data: mem } = await supabaseClient
                .from('server_members')
                .select('role')
                .eq('server_id', actualDbServerId)
                .ilike('username', user.name)
                .maybeSingle();
              if (mem?.role) {
                user.role = mem.role;
                if (mem.role === 'sub_owner') {
                  if (!room.subOwnerIds) room.subOwnerIds = [];
                  if (!room.subOwnerIds.includes(socket.id)) room.subOwnerIds.push(socket.id);
                  if (!room.adminIds.includes(socket.id)) room.adminIds.push(socket.id);
                } else if (mem.role === 'owner') {
                  if (!room.adminIds.includes(socket.id)) room.adminIds.push(socket.id);
                }
                socket.emit('user_role_updated', { userId: socket.id, role: mem.role });
                io.to(room.id).emit('room_info', toRoomInfo(room));
              }
            }

            // Popular knownMembers com todos os membros do servidor cadastrados no banco
            const { data: allMems } = await supabaseClient
              .from('server_members')
              .select('id, user_id, username, role, custom_role_name, custom_role_emoji, custom_role_color')
              .eq('server_id', actualDbServerId);
            if (allMems && allMems.length > 0) {
              if (!room.knownMembers) room.knownMembers = new Map();
              for (const m of allMems) {
                if (m.username) {
                  const key = m.username.toLowerCase();
                  const existing = room.knownMembers.get(key);
                  room.knownMembers.set(key, {
                    id: m.id || m.username,
                    username: m.username,
                    avatarUrl: existing?.avatarUrl || null,
                    role: m.role || existing?.role || 'member',
                    customRole: m.custom_role_name ? {
                      name: m.custom_role_name,
                      emoji: m.custom_role_emoji || '🛡️',
                      color: m.custom_role_color || '#5865f2',
                      isAdmin: m.role === 'sub_owner' || m.role === 'owner',
                    } : existing?.customRole,
                  });
                }
              }
              broadcastUserList(io, room);
            }
          }
        })().catch(() => {});
      }

      socket.emit('room_joined', toRoomInfo(room));
      broadcastUserList(io, room);

      if (user.name && !user.hasAnnouncedJoin) {
        user.hasAnnouncedJoin = true;
        socket.to(room.id).emit('toast_notification', `${user.name} entrou`, 'success');
      }

      socket.emit('music_queue_update', [...room.musicQueue]);
      emitCurrentMusicToSocket(socket, room);
      if (room.watchSession && !room.isMusicRoom) {
        socket.emit('watch_session_sync', room.watchSession);
      }
      console.log(`[Room] ${socket.id} (${user.name || 'anon'}) joined ${room.isServer ? 'server' : room.isMusicRoom ? 'music room' : 'room'} ${room.id} (code: ${room.code})`);

      // Send message history to newly joined user (servers only — últimas 24h)
      if (room.isServer) {
        pruneExpiredRoomMessages(room);
        if (room.messageHistory.length > 0) {
          // Use cached in-memory history (already filtered to last 24h)
          socket.emit('message_history', room.messageHistory, room.id);
        } else if (supabaseClient) {
          // First join this session — load last 24h history from Supabase
          try {
            const cutoffIso = new Date(Date.now() - MESSAGE_TTL_MS).toISOString();
            const isValidUUID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
            let roomIdForQuery = isValidUUID(room.id) ? room.id : null;
            if (!roomIdForQuery && room.code) {
              const { data: dbR } = await supabaseClient
                .from('rooms')
                .select('id')
                .ilike('code', room.code)
                .maybeSingle();
              if (dbR?.id && isValidUUID(dbR.id)) roomIdForQuery = dbR.id;
            }

            if (roomIdForQuery) {
              let { data, error } = await supabaseClient
                .from('messages')
                .select('sender_name, content, created_at, msg_type, file_url, file_name, channel_id, avatar_url')
                .eq('room_id', roomIdForQuery)
                .gte('created_at', cutoffIso)
                .order('created_at', { ascending: true })
                .limit(300);

              if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('schema cache'))) {
                const fb = await supabaseClient
                  .from('messages')
                  .select('sender_name, content, created_at')
                  .eq('room_id', roomIdForQuery)
                  .gte('created_at', cutoffIso)
                  .order('created_at', { ascending: true })
                  .limit(300);
                data = fb.data as any;
                error = fb.error;
              }

              if (!error && data && data.length > 0) {
                room.messageHistory = data
                  .filter((m: any) => isMessageWithin24h(m.created_at))
                  .map((m: any) => ({
                    userName: m.sender_name,
                    message: m.content,
                    timestamp: new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }),
                    type: m.msg_type || 'text',
                    url: m.file_url || undefined,
                    filename: m.file_name || undefined,
                    channelId: m.channel_id || undefined,
                    avatarUrl: m.avatar_url || null,
                    sentAt: new Date(m.created_at).getTime(),
                  }));
                if (room.messageHistory.length > 0) {
                  socket.emit('message_history', room.messageHistory, room.id);
                }
              }
            }
          } catch (dbErr) {
            console.warn('[Hub] Error loading message history from Supabase:', dbErr);
          }
        }
      }
    });

    // ─── SET USERNAME & AVATAR ─────────────────────────────────────
    socket.on('set_username', (name: string, avatarUrl?: string | null, tag?: string, persistentId?: string, userId?: string) => {
      const room = getCurrentRoom();
      const trimmed = name.trim().slice(0, 32) || `User_${socket.id.slice(0, 4)}`;
      const oldName = user.name;
      user.name = trimmed;
      if (avatarUrl !== undefined) {
        user.avatarUrl = avatarUrl;
      }
      if (tag) {
        user.tag = tag;
      }
      if (persistentId) {
        user.persistentId = persistentId;
        socket.data.persistentId = persistentId;
      }
      if (userId) {
        socket.data.userId = userId;
      }
      socket.data.user = user;

      // Entregar solicitações de amizade pendentes que chegaram para este usuário
      const baseClean = trimmed.toLowerCase();
      const userKeys = [baseClean, socket.id, `${baseClean}#0000`];
      if (tag) {
        const cleanTag = tag.replace('#', '').trim().toLowerCase();
        userKeys.push(`${baseClean}#${cleanTag}`);
      }
      if (persistentId) userKeys.push(persistentId);
      if (userId) userKeys.push(userId);

      for (const k of userKeys) {
        const pendings = pendingFriendRequests.get(k);
        if (pendings && pendings.length > 0) {
          for (const req of pendings) {
            socket.emit('receive_friend_request', req);
            console.log(`[FriendRequest] Entregue pedido pendente acumulado para ${trimmed} (chave ${k})`);
          }
          pendingFriendRequests.delete(k);
        }

        const pendingDms = pendingDirectMessages.get(k);
        if (pendingDms && pendingDms.length > 0) {
          for (const dm of pendingDms) {
            socket.emit('receive_direct_message', dm);
            console.log(`[DM] Entregue mensagem direta acumulada para ${trimmed} (chave ${k})`);
          }
          pendingDirectMessages.delete(k);
        }
      }

      if (room) {
        if (room.isServer) {
          if (!room.knownMembers) room.knownMembers = new Map();
          if (oldName && oldName.trim().toLowerCase() !== trimmed.toLowerCase()) {
            room.knownMembers.delete(oldName.trim().toLowerCase());
          }
          room.knownMembers.set(trimmed.toLowerCase(), {
            id: user.id,
            username: trimmed,
            avatarUrl: user.avatarUrl || null,
            role: user.role || 'member',
          });
        }
        broadcastUserList(io, room);

        if (!oldName && !user.hasAnnouncedJoin) {
          user.hasAnnouncedJoin = true;
          socket.to(room.id).emit('toast_notification', `${trimmed} entrou`, 'success');
        }
      }
    });

    // ─── UPDATE AVATAR ─────────────────────────────────────────────
    socket.on('update_avatar', (avatarUrl: string | null) => {
      const room = getCurrentRoom();
      user.avatarUrl = avatarUrl;
      socket.data.user = user;

      if (room) {
        broadcastUserList(io, room);
      }
    });

    // ─── REALTIME FRIEND REQUESTS ──────────────────────────────────
    socket.on('send_friend_request', (data) => {
      console.log(`[FriendRequest] Envio de ${data.senderName} para ${data.targetName || data.targetUserId}`);
      const requestId = data.id || `fr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const payload = {
        id: requestId,
        senderId: data.senderId || socket.id,
        senderName: data.senderName,
        senderTag: data.senderTag || '0000',
        senderAvatarUrl: data.senderAvatarUrl || null,
        timestamp: Date.now(),
      };

      const targetIdClean = (data.targetUserId || '').trim();
      let targetNameClean = (data.targetName || '').trim().toLowerCase();
      if (targetNameClean.startsWith('@')) {
        targetNameClean = targetNameClean.substring(1).trim();
      }
      let targetTagClean = (data.targetTag || '').replace('#', '').trim().toLowerCase();
      if (targetNameClean.includes('#')) {
        const parts = targetNameClean.split('#');
        targetNameClean = parts[0].trim();
        if (!targetTagClean) {
          targetTagClean = parts[1].trim();
        }
      }

      // Guardar pedido pendente em memória para caso o destinatário conecte em instantes
      const storeKeys = [targetNameClean, `${targetNameClean}#0000`];
      if (targetTagClean && targetTagClean !== '0000') {
        storeKeys.push(`${targetNameClean}#${targetTagClean}`);
      }
      if (targetIdClean) storeKeys.push(targetIdClean);

      for (const k of storeKeys) {
        if (!k) continue;
        const existing = pendingFriendRequests.get(k) || [];
        if (!existing.some(r => r.id === payload.id || r.senderName === payload.senderName)) {
          if (existing.length >= 50) existing.shift();
          existing.push(payload);
          pendingFriendRequests.set(k, existing);
        }
      }

      let delivered = false;

      for (const [targetSocketId, s] of io.sockets.sockets) {
        if (targetSocketId === socket.id) continue;
        const sUser = s.data.user;
        const sName = (sUser?.name || '').trim().toLowerCase().replace(/^@/, '');
        const sPersistentId = s.data.persistentId;
        const sUserId = s.data.userId;
        const sTag = (sUser?.tag || '').replace('#', '').trim().toLowerCase();

        const matchId = Boolean(
          targetIdClean && (
            targetSocketId === targetIdClean || 
            sUser?.id === targetIdClean || 
            sPersistentId === targetIdClean || 
            sUserId === targetIdClean ||
            s.id === targetIdClean
          )
        );
        const matchName = Boolean(
          targetNameClean && sName && (
            sName === targetNameClean || 
            (targetTagClean && sTag && sName === targetNameClean && sTag === targetTagClean) ||
            (!targetTagClean && sName === targetNameClean) ||
            (targetTagClean === '0000' && sName === targetNameClean) ||
            (sTag === '0000' && sName === targetNameClean) ||
            sName.includes(targetNameClean) ||
            targetNameClean.includes(sName)
          )
        );

        if (matchId || matchName) {
          s.emit('receive_friend_request', payload);
          delivered = true;
          console.log(`[FriendRequest] Entregue para socket global ${targetSocketId} (${sUser?.name})`);
        }
      }

      // Se não entregou ou se está na mesma sala, garantir entrega para membros da sala
      const room = getCurrentRoom();
      if (room && !delivered) {
        for (const [memberSocketId, memberUser] of room.users) {
          if (memberSocketId === socket.id) continue;
          const mName = (memberUser.name || '').trim().toLowerCase();
          const matchId = Boolean(
            targetIdClean && (
              memberSocketId === targetIdClean || 
              memberUser.id === targetIdClean || 
              memberUser.persistentId === targetIdClean
            )
          );
          const matchName = Boolean(targetNameClean && mName && mName === targetNameClean);

          if (matchId || matchName) {
            io.to(memberSocketId).emit('receive_friend_request', payload);
            delivered = true;
            console.log(`[FriendRequest] Entregue para membro da sala ${memberSocketId} (${memberUser.name})`);
          }
        }
      }
    });

    socket.on('respond_friend_request', (data) => {
      console.log(`[FriendRequest] Resposta de ${data.responderName}: ${data.action} para ${data.targetName || data.targetUserId}`);
      const targetIdClean = (data.targetUserId || '').trim();
      let targetNameClean = (data.targetName || '').trim().toLowerCase();
      if (targetNameClean.startsWith('@')) targetNameClean = targetNameClean.substring(1).trim();
      if (targetNameClean.includes('#')) targetNameClean = targetNameClean.split('#')[0].trim();

      // Limpar das pendências em memória
      for (const [k, list] of pendingFriendRequests.entries()) {
        const filtered = list.filter(r => r.senderName?.toLowerCase() !== targetNameClean && r.senderId !== targetIdClean);
        if (filtered.length === 0) pendingFriendRequests.delete(k);
        else pendingFriendRequests.set(k, filtered);
      }

      for (const [targetSocketId, s] of io.sockets.sockets) {
        if (targetSocketId === socket.id) continue;
        const sUser = s.data.user;
        const sName = (sUser?.name || '').trim().toLowerCase().replace(/^@/, '');
        const sPersistentId = s.data.persistentId;
        const sUserId = s.data.userId;

        const matchId = Boolean(
          targetIdClean && (
            targetSocketId === targetIdClean || 
            sUser?.id === targetIdClean || 
            sPersistentId === targetIdClean ||
            sUserId === targetIdClean ||
            s.id === targetIdClean
          )
        );
        const matchName = Boolean(
          targetNameClean && sName && (
            sName === targetNameClean ||
            sName.includes(targetNameClean) ||
            targetNameClean.includes(sName)
          )
        );

        if (matchId || matchName) {
          s.emit('friend_request_response', {
            action: data.action,
            responderId: data.responderId || socket.id,
            responderName: data.responderName,
            responderTag: data.responderTag,
            responderAvatarUrl: data.responderAvatarUrl,
          });
          console.log(`[FriendRequest] Resposta enviada para socket ${targetSocketId}`);
        }
      }
    });

    socket.on('cancel_friend_request', (data) => {
      console.log(`[FriendRequest] Cancelamento de ${data.senderName} para ${data.targetName || data.targetUserId}`);
      const targetIdClean = (data.targetUserId || '').trim();
      let targetNameClean = (data.targetName || '').trim().toLowerCase();
      if (targetNameClean.startsWith('@')) targetNameClean = targetNameClean.substring(1).trim();
      if (targetNameClean.includes('#')) targetNameClean = targetNameClean.split('#')[0].trim();

      // Limpar das pendências em memória
      for (const [k, list] of pendingFriendRequests.entries()) {
        const filtered = list.filter(r => r.senderName?.toLowerCase() !== (data.senderName || '').toLowerCase());
        if (filtered.length === 0) pendingFriendRequests.delete(k);
        else pendingFriendRequests.set(k, filtered);
      }

      for (const [targetSocketId, s] of io.sockets.sockets) {
        if (targetSocketId === socket.id) continue;
        const sUser = s.data.user;
        const sName = (sUser?.name || '').trim().toLowerCase().replace(/^@/, '');
        const sPersistentId = s.data.persistentId;
        const sUserId = s.data.userId;

        const matchId = Boolean(
          targetIdClean && (
            targetSocketId === targetIdClean || 
            sUser?.id === targetIdClean || 
            sPersistentId === targetIdClean ||
            sUserId === targetIdClean ||
            s.id === targetIdClean
          )
        );
        const matchName = Boolean(
          targetNameClean && sName && (
            sName === targetNameClean ||
            sName.includes(targetNameClean) ||
            targetNameClean.includes(sName)
          )
        );

        if (matchId || matchName) {
          s.emit('friend_request_cancelled', {
            senderId: data.senderId || socket.id,
            senderName: data.senderName,
          });
          console.log(`[FriendRequest] Cancelamento enviado para socket ${targetSocketId}`);
        }
      }
    });

    // ─── REALTIME DIRECT MESSAGES (DMs) ────────────────────────────
    socket.on('send_direct_message', (data) => {
      console.log(`[DM] Mensagem direta de ${data.senderName} para ${data.targetName || data.targetUserId}`);
      const msgId = data.id || `dm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const payload = {
        id: msgId,
        chatId: data.chatId,
        senderId: data.senderId || socket.id,
        senderName: data.senderName,
        senderAvatarUrl: data.senderAvatarUrl || null,
        targetUserId: data.targetUserId,
        targetName: data.targetName,
        content: data.content,
        msgType: data.msgType || 'text',
        fileUrl: data.fileUrl,
        fileName: data.fileName,
        createdAt: data.createdAt || new Date().toISOString(),
      };

      const targetIdClean = (data.targetUserId || '').trim();
      let targetNameClean = (data.targetName || '').trim().toLowerCase();
      if (targetNameClean.startsWith('@')) targetNameClean = targetNameClean.substring(1).trim();
      if (targetNameClean.includes('#')) targetNameClean = targetNameClean.split('#')[0].trim();
      if (targetNameClean === 'usuário' || targetNameClean === 'usuario') targetNameClean = '';

      let delivered = false;

      for (const [targetSocketId, s] of io.sockets.sockets) {
        if (targetSocketId === socket.id) continue;
        const sUser = s.data.user;
        const sName = (sUser?.name || '').trim().toLowerCase().replace(/^@/, '');
        const sNameClean = sName.includes('#') ? sName.split('#')[0].trim() : sName;
        const sPersistentId = s.data.persistentId;
        const sUserId = s.data.userId;

        const matchId = Boolean(
          targetIdClean && (
            targetSocketId === targetIdClean || 
            sUser?.id === targetIdClean || 
            sPersistentId === targetIdClean || 
            sUserId === targetIdClean ||
            s.id === targetIdClean
          )
        );
        const matchName = Boolean(
          targetNameClean && (
            sName === targetNameClean ||
            sNameClean === targetNameClean ||
            (sName && sName.includes(targetNameClean)) ||
            (sNameClean && targetNameClean.includes(sNameClean))
          )
        );

        if (matchId || matchName) {
          s.emit('receive_direct_message', payload);
          delivered = true;
          console.log(`[DM] Entregue para socket destinatario ${targetSocketId} (${sUser?.name})`);
        }
      }

      // Se não foi entregue imediatamente em tempo real, enfileirar para entrega garantida
      if (!delivered) {
        const pendingKeys = [targetNameClean];
        if (targetIdClean) pendingKeys.push(targetIdClean);
        for (const k of pendingKeys) {
          if (!k) continue;
          const existing = pendingDirectMessages.get(k) || [];
          if (existing.length >= 50) existing.shift();
          existing.push(payload);
          pendingDirectMessages.set(k, existing);
        }
      }

      // Echo imediato de confirmacao para o proprio remetente
      socket.emit('receive_direct_message', payload);
    });

    // ─── CREATE CHANNEL ────────────────────────────────────────────
    socket.on('create_channel', (channelName: string) => {
      const room = getCurrentRoom();
      if (!room) return;

      // Only admins can create channels
      if (!room.adminIds.includes(socket.id)) {
        socket.emit('toast_notification', 'Apenas administradores podem criar canais.', 'error');
        return;
      }

      const clean = channelName.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-_]/g, '').slice(0, 32);
      if (!clean) return;

      const newChannel: ServerChannel = {
        id: `ch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: clean,
        serverId: room.id,
      };

      if (!room.channels) room.channels = [];
      room.channels.push(newChannel);

      io.to(room.id).emit('channel_created', newChannel);
      io.to(room.id).emit('toast_notification', `Canal #${clean} criado!`, 'info');
    });

    // ─── EDIT CHANNEL (Dono e Sub Dono) ────────────────────────────
    socket.on('edit_channel', (channelId: string, newName: string) => {
      const room = getCurrentRoom();
      if (!room || !room.isServer) return;

      const isOwner = room.adminIds.includes(socket.id);
      const isSubOwner = room.subOwnerIds?.includes(socket.id);

      if (!isOwner && !isSubOwner) {
        socket.emit('toast_notification', 'Apenas o dono e sub donos podem editar canais.', 'error');
        return;
      }

      if (channelId === 'ch-geral') {
        socket.emit('toast_notification', 'O canal #Geral não pode ser renomeado.', 'error');
        return;
      }

      const clean = newName.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-_]/g, '').slice(0, 32);
      if (!clean) return;

      const channel = room.channels.find(c => c.id === channelId);
      if (channel) {
        channel.name = clean;
        io.to(room.id).emit('channel_updated', channel);
        io.to(room.id).emit('toast_notification', `Canal renomeado para #${clean}!`, 'info');
        io.to(room.id).emit('room_info', toRoomInfo(room));
      }
    });

    // ─── UPDATE SERVER (Nome e Logo) ───────────────────────────────
    socket.on('update_server', async (serverId: string, newName?: string, newIconUrl?: string) => {
      const room = rooms.get(serverId) || getCurrentRoom();
      if (!room || !room.isServer) return;

      const user = room.users.get(socket.id);
      let isOwner = (room.adminIds.includes(socket.id) && !room.subOwnerIds?.includes(socket.id)) || (Boolean(room.ownerId) && socket.data.persistentId === room.ownerId);
      let isSubOwner = Boolean(room.subOwnerIds?.includes(socket.id) || user?.role === 'sub_owner');

      // Se ainda não confirmado em memória, verificar diretamente na tabela server_members do Supabase
      if (!isOwner && !isSubOwner && supabaseClient && user?.name) {
        try {
          const { data: member } = await supabaseClient
            .from('server_members')
            .select('role')
            .eq('server_id', room.id)
            .ilike('username', user.name)
            .maybeSingle();

          if (member?.role === 'owner') {
            isOwner = true;
            if (!room.adminIds.includes(socket.id)) room.adminIds.push(socket.id);
          } else if (member?.role === 'sub_owner') {
            isSubOwner = true;
            if (!room.subOwnerIds) room.subOwnerIds = [];
            if (!room.subOwnerIds.includes(socket.id)) room.subOwnerIds.push(socket.id);
          }
        } catch {}
      }

      if (!isOwner && !isSubOwner) {
        socket.emit('toast_notification', 'Apenas o dono e os subdonos podem alterar as configurações do servidor.', 'error');
        return;
      }

      // Apenas o Dono pode alterar o nome do servidor
      if (newName && isOwner) {
        room.name = newName.trim().slice(0, 40);
      }

      // Tanto o Dono quanto o Sub Dono têm permissão para alterar a foto do servidor
      if (newIconUrl !== undefined) {
        room.iconUrl = newIconUrl;
      }

      io.to(room.id).emit('server_updated', {
        serverId: room.id,
        name: room.name,
        iconUrl: room.iconUrl,
      });

      console.log(`[Server] Server ${room.id} updated by ${user?.name || socket.id} (${isOwner ? 'owner' : 'sub_owner'}) -> name: ${room.name}, icon: ${room.iconUrl ? '(updated)' : '(none)'}`);
    });

    // ─── DELETE CHANNEL (Apenas Dono) ──────────────────────────────
    socket.on('delete_channel', (channelId: string) => {
      const room = getCurrentRoom();
      if (!room || !room.isServer) return;

      if (!room.adminIds.includes(socket.id)) {
        socket.emit('toast_notification', 'Apenas o dono pode excluir canais.', 'error');
        return;
      }

      if (channelId === 'ch-geral') {
        socket.emit('toast_notification', 'O canal #Geral não pode ser excluído.', 'error');
        return;
      }

      if (room.channels) {
        room.channels = room.channels.filter(c => c.id !== channelId && c.name !== 'Geral');
      }

      io.to(room.id).emit('channel_deleted', channelId);
      io.to(room.id).emit('toast_notification', 'Canal excluído com sucesso.', 'info');
      io.to(room.id).emit('room_info', toRoomInfo(room));
    });

    // ─── SET USER ROLE (Promover / Rebaixar) ────────────────────────
    socket.on('set_user_role', (targetId: string, role: 'owner' | 'sub_owner' | 'member') => {
      const room = getCurrentRoom();
      if (!room || !room.isServer) return;

      if (!room.adminIds.includes(socket.id)) {
        socket.emit('toast_notification', 'Apenas o dono pode gerenciar cargos.', 'error');
        return;
      }

      const targetUser = room.users.get(targetId);
      if (targetUser) {
        targetUser.role = role;
        if (role === 'sub_owner') {
          if (!room.subOwnerIds) room.subOwnerIds = [];
          if (!room.subOwnerIds.includes(targetId)) room.subOwnerIds.push(targetId);
          if (!room.adminIds.includes(targetId)) room.adminIds.push(targetId);
        } else if (role === 'owner') {
          if (!room.adminIds.includes(targetId)) room.adminIds.push(targetId);
        } else {
          room.subOwnerIds = (room.subOwnerIds || []).filter(id => id !== targetId);
          room.adminIds = room.adminIds.filter(id => id !== targetId);
        }

        io.to(room.id).emit('user_role_updated', { userId: targetId, role });
        io.to(targetId).emit('toast_notification', `Seu cargo foi alterado para ${role === 'sub_owner' ? 'Sub Dono' : role === 'owner' ? 'Dono' : 'Membro'}`, 'info');
        broadcastUserList(io, room);
        io.to(room.id).emit('room_info', toRoomInfo(room));
      }
    });

    // ─── ESPECTADORES DA TRANSMISSÃO ────────────────────────────────
    socket.on('start_watching_screen', (broadcasterId: string) => {
      const room = getCurrentRoom();
      if (room?.isMusicRoom) return;
      let viewers = screenViewersMap.get(broadcasterId);
      if (!viewers) {
        viewers = new Map<string, string>();
        screenViewersMap.set(broadcasterId, viewers);
      }
      const alreadyWatching = viewers.has(socket.id);
      viewers.set(socket.id, user.name || 'Espectador');

      // Notifica quem está transmitindo apenas se o espectador for novo (evita chime repetido)
      if (!alreadyWatching) {
        io.to(broadcasterId).emit('screen_viewer_joined', { id: socket.id, name: user.name || 'Espectador' });
      }

      // Atualiza a contagem e lista de espectadores
      const viewerList = Array.from(viewers.entries()).map(([id, name]) => ({ id, name }));
      io.to(broadcasterId).emit('screen_viewers_updated', { broadcasterId, viewers: viewerList });
    });

    socket.on('stop_watching_screen', (broadcasterId: string) => {
      const viewers = screenViewersMap.get(broadcasterId);
      if (viewers) {
        viewers.delete(socket.id);
        const viewerList = Array.from(viewers.entries()).map(([id, name]) => ({ id, name }));
        io.to(broadcasterId).emit('screen_viewers_updated', { broadcasterId, viewers: viewerList });
      }
    });

    // ─── CHAT MESSAGE ──────────────────────────────────────────────
    socket.on('send_message', async (message: string, type?, url?, filename?, channelId?, avatarUrl?) => {
      if (!user.name) return;
      const room = getCurrentRoom();
      if (!room || room.isMusicRoom) return;

      const safe = message.trim().slice(0, 2000);
      const timestamp = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Sao_Paulo'
      });

      const now = Date.now();
      // Persist message in history for server rooms (up to 500 in-memory, 24h TTL)
      if (room.isServer) {
        pruneExpiredRoomMessages(room);
        if (room.messageHistory.length >= 500) {
          room.messageHistory.shift();
        }
        room.messageHistory.push({ userName: user.name, message: safe, timestamp, type, url, filename, channelId, avatarUrl, sentAt: now });

        // Save to Supabase asynchronously (fire-and-forget)
        if (supabaseClient) {
          const isValidUUID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
          (async () => {
            let roomIdForDb = isValidUUID(room.id) ? room.id : null;
            if (!roomIdForDb && room.code) {
              const { data: dbR } = await supabaseClient
                .from('rooms')
                .select('id')
                .ilike('code', room.code)
                .maybeSingle();
              if (dbR?.id && isValidUUID(dbR.id)) roomIdForDb = dbR.id;
            }
            if (roomIdForDb) {
              const validChId = (channelId && isValidUUID(channelId)) ? channelId : null;
              const { error } = await supabaseClient.from('messages').insert({
                room_id: roomIdForDb,
                sender_name: user.name,
                content: safe,
                msg_type: type || 'text',
                file_url: url || null,
                file_name: filename || null,
                channel_id: validChId,
                avatar_url: avatarUrl || null,
              });
              if (error) {
                if (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('schema cache')) {
                  const { error: fbErr } = await supabaseClient.from('messages').insert({
                    room_id: roomIdForDb,
                    sender_name: user.name,
                    content: safe,
                  });
                  if (fbErr) console.warn('[Hub] Failed to save message to Supabase:', fbErr.message);
                } else {
                  console.warn('[Hub] Failed to save message to Supabase:', error.message);
                }
              }
            }
          })().catch(() => {});
        }
      }

      io.to(room.id).emit('receive_message', user.name, safe, timestamp, type, url, filename, channelId, avatarUrl, false, now, room.id, user.customRole || null);
    });

    // ─── MESSAGE REACTION ───────────────────────────────────────────
    socket.on('message_reaction' as any, (messageId: string, emoji: string) => {
      if (!user.name) return;
      const room = getCurrentRoom();
      if (!room || room.isMusicRoom) return;
      io.to(room.id).emit('message_reaction', messageId, emoji, user.name);
    });

    // ─── REQUEST MUSIC ─────────────────────────────────────────────
    socket.on('request_music', async (url: string, suggestedTitle?: string, playNow?: boolean, clientRequestedBy?: string) => {
      const room = getCurrentRoom();
      if (!room) return;

      const canControlMusic = room.isMusicRoom ? room.users.has(socket.id) : room.voiceUsers.has(socket.id);
      if (!canControlMusic) {
        socket.emit('toast_notification', 'Você precisa estar na call de voz para colocar vídeos.', 'error');
        return;
      }

      const requester = (clientRequestedBy && clientRequestedBy.trim()) || user.name || 'Alguém';
      const parsed = parseYouTubeInput(url);

      // Se o usuário enviou um link puro de playlist (sem videoId específico), importa a playlist inteira automaticamente
      if (!parsed.videoId && parsed.playlistId) {
        try {
          const playlist = await fetchYouTubePlaylist(url, { maxTracks: 150 });
          if (!playlist || playlist.tracks.length === 0) {
            socket.emit(
              'toast_notification',
              'Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.',
              'error'
            );
            return;
          }
          enqueuePlaylistTracks(io, room, playlist.tracks, {
            requester,
            playlistTitle: playlist.title,
            playNow,
          });
          return;
        } catch (err) {
          console.error('[Hub] Failed to resolve playlist via request_music:', err);
          socket.emit('toast_notification', 'Erro ao carregar playlist do YouTube.', 'error');
          return;
        }
      }

      const videoId = parsed.videoId || extractVideoId(url);
      if (!videoId) {
        socket.emit('toast_notification', 'URL do YouTube inválida', 'error');
        return;
      }

      let title = (suggestedTitle && suggestedTitle.trim()) || videoId;
      if (!suggestedTitle || !suggestedTitle.trim()) {
        try {
          const res = await fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${videoId}`);
          const data = await res.json();
          if (data.title) title = data.title;
        } catch {
          // Fallback to videoId
        }
      }

      const token = nextMusicToken();
      const item: MusicItem = { videoId, token, requestedBy: requester, title };

      if (playNow || room.currentMusicToken === null || !room.currentMusicVideoId) {
        clearMusicEndedVote(room);
        room.currentMusicToken = token;
        room.currentMusicVideoId = videoId;
        room.currentMusicStartTime = Date.now();
        room.currentMusicTitle = title;
        room.currentMusicRequestedBy = requester;
        room.currentMusicPaused = false;
        room.currentMusicPausedPosition = null;
        io.to(room.id).emit('play_youtube', videoId, 0, token, requester, title);
        if (room.code) {
          io.to(room.code).emit('play_youtube', videoId, 0, token, requester, title);
        }
        broadcastQueueUpdate(io, room);
        if (!room.isMusicRoom) {
          io.to(room.id).emit('toast_notification', `${requester} iniciou a reprodução de "${title || videoId}"`, 'info');
        }
      } else {
        if (room.musicQueue.length >= MAX_QUEUE_SIZE) {
          socket.emit('toast_notification', `A fila atingiu o limite máximo de ${MAX_QUEUE_SIZE} músicas.`, 'error');
          return;
        }
        room.musicQueue.push(item);
        broadcastQueueUpdate(io, room);
        if (!room.isMusicRoom) {
          io.to(room.id).emit('toast_notification', `${requester} adicionou "${title || videoId}" à fila`, 'info');
        }
      }
    });

    // ─── REQUEST MUSIC PLAYLIST ────────────────────────────────────
    socket.on('request_music_playlist', async (payload) => {
      const room = getCurrentRoom();
      if (!room || !payload) return;

      const canControlMusic = room.isMusicRoom ? room.users.has(socket.id) : room.voiceUsers.has(socket.id);
      if (!canControlMusic) {
        socket.emit('toast_notification', 'Você precisa estar na call de voz para adicionar playlists.', 'error');
        return;
      }

      const requester = (payload.clientRequestedBy && payload.clientRequestedBy.trim()) || user.name || 'Alguém';

      // Caminho rápido: cliente já resolveu a playlist e enviou as faixas
      if (Array.isArray(payload.tracks) && payload.tracks.length > 0) {
        const added = enqueuePlaylistTracks(io, room, payload.tracks, {
          requester,
          playlistTitle: payload.playlistTitle,
          playNow: payload.playNow,
          shuffle: payload.shuffle,
        });
        if (added === 0) {
          socket.emit('toast_notification', 'Nenhuma faixa válida encontrada na playlist.', 'error');
        }
        return;
      }

      // Caminho por URL/ID: resolve no servidor
      const rawUrl = (payload.urlOrPlaylistId || '').trim();
      if (!rawUrl) {
        socket.emit('toast_notification', 'Informe o link de uma playlist do YouTube.', 'error');
        return;
      }

      try {
        const playlist = await fetchYouTubePlaylist(rawUrl, { maxTracks: 150 });
        if (!playlist || playlist.tracks.length === 0) {
          socket.emit(
            'toast_notification',
            'Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.',
            'error'
          );
          return;
        }
        enqueuePlaylistTracks(io, room, playlist.tracks, {
          requester,
          playlistTitle: payload.playlistTitle || playlist.title,
          playNow: payload.playNow,
          shuffle: payload.shuffle,
        });
      } catch (err) {
        console.error('[Hub] Failed to resolve playlist:', err);
        socket.emit('toast_notification', 'Erro ao carregar playlist do YouTube.', 'error');
      }
    });

    // ─── MUSIC ENDED ───────────────────────────────────────────────
    socket.on('music_ended', (token: number) => {
      const room = getCurrentRoom();
      if (!room || token !== room.currentMusicToken) return;
      // Em Sala de Música todos os ouvintes na sala participam; nas demais, apenas quem está na call
      const activeListeners = room.isMusicRoom ? room.users : room.voiceUsers;
      if (!activeListeners.has(socket.id) || room.currentMusicPaused) return;

      // Se houver apenas 1 ouvinte ativo, avança imediatamente
      if (activeListeners.size <= 1) {
        room.currentMusicToken = null;
        playNextInQueue(io, room);
        return;
      }

      // Com 2+ ouvintes, exige confirmação para evitar que erro/glitch local de 1 pessoa pare a música de todos
      room.currentMusicEndedVoters.add(socket.id);
      if (room.currentMusicEndedVoters.size >= 2) {
        clearMusicEndedVote(room);
        room.currentMusicToken = null;
        playNextInQueue(io, room);
        return;
      }

      // Primeiro voto: pergunta aos outros ouvintes se a música ainda está tocando
      for (const listenerSocketId of activeListeners.keys()) {
        if (listenerSocketId !== socket.id) {
          io.to(listenerSocketId).emit('music_ended_check', token);
        }
      }

      if (!room.musicEndedTimer) {
        const expectedToken = token;
        room.musicEndedTimer = setTimeout(() => {
          room.musicEndedTimer = null;
          if (room.currentMusicToken === expectedToken && !room.currentMusicPaused && room.currentMusicEndedVoters.size > 0) {
            room.currentMusicToken = null;
            playNextInQueue(io, room);
          }
        }, 3500);
      }
    });

    // ─── MUSIC STILL PLAYING (VETO CONTRA PARADA PREMATURA) ────────
    socket.on('music_still_playing', (token: number) => {
      const room = getCurrentRoom();
      if (!room || token !== room.currentMusicToken) return;
      const activeListeners = room.isMusicRoom ? room.users : room.voiceUsers;
      if (!activeListeners.has(socket.id) || room.currentMusicPaused) return;

      const falseReporters = Array.from(room.currentMusicEndedVoters).filter((id) => id !== socket.id);
      clearMusicEndedVote(room);

      // Re-sincroniza automaticamente o participante que teve erro/parada local
      const elapsed = getCurrentMusicElapsed(room);
      for (const reporterId of falseReporters) {
        if (activeListeners.has(reporterId) && room.currentMusicVideoId && room.currentMusicToken !== null) {
          io.to(reporterId).emit(
            'play_youtube',
            room.currentMusicVideoId,
            elapsed,
            room.currentMusicToken,
            room.currentMusicRequestedBy || undefined,
            room.currentMusicTitle || undefined
          );
        }
      }
    });

    // Helper: avalia o resultado atual de uma votação de pular música na Sala de Música
    function evaluateMusicSkipVote(room: RoomState, voterSocket: IoSocket, votedYes: boolean) {
      const activeVote = room.skipVote;
      if (!activeVote) return;
      const voterName = room.users.get(voterSocket.id)?.name || user.name || 'Ouvinte';

      // Dono da sala votou "Sim" -> pula imediatamente!
      if (votedYes && isRoomOwnerForMusic(room, voterSocket)) {
        const title = activeVote.trackTitle;
        clearMusicSkipVote(io, room, 'passed_owner', voterName);
        clearCurrentMusicState(room);
        playNextInQueue(io, room);
        io.to(room.id).emit('toast_notification', `👑 ${voterName} (dono da sala) aprovou e pulou "${title}".`, 'info');
        return;
      }

      const totalEligible = Math.max(1, room.users.size);
      const requiredVotes = computeRequiredSkipVotes(totalEligible);
      const yesCount = activeVote.yesVoters.size;
      const noCount = activeVote.noVoters.size;

      // Atingiu 30% ou mais (mínimo 2 votos quando há 2+ ouvintes) -> pula!
      if (yesCount >= requiredVotes) {
        const pct = Math.min(100, Math.round((yesCount / totalEligible) * 100));
        const title = activeVote.trackTitle;
        clearMusicSkipVote(io, room, 'passed');
        clearCurrentMusicState(room);
        playNextInQueue(io, room);
        io.to(room.id).emit('toast_notification', `⏭️ Votação aprovada (${yesCount}/${totalEligible} • ${pct}%)! Pulando "${title}".`, 'success');
        return;
      }

      // Se os votos "Não" tornaram matematicamente impossível atingir o necessário -> rejeitada!
      const remaining = Math.max(0, totalEligible - yesCount - noCount);
      if (yesCount + remaining < requiredVotes) {
        const title = activeVote.trackTitle;
        clearMusicSkipVote(io, room, 'rejected');
        io.to(room.id).emit('toast_notification', `🎵 Votação rejeitada — "${title}" continua tocando!`, 'info');
        return;
      }

      io.to(room.id).emit('music_skip_vote_update', buildSkipVotePayload(room, activeVote, false));
    }

    // ─── MUSIC ACTION ──────────────────────────────────────────────
    socket.on('music_action', (action) => {
      const room = getCurrentRoom();
      if (!room) return;

      if (action === 'skip') {
        if (!room.currentMusicVideoId || room.currentMusicToken === null) return;

        // Salas de Música usam votação de 30% (ou pulo imediato pelo dono da sala)
        if (room.isMusicRoom) {
          const actorName = room.users.get(socket.id)?.name || user.name || 'Ouvinte';

          if (isRoomOwnerForMusic(room, socket)) {
            const title = room.currentMusicTitle || 'a música atual';
            clearMusicSkipVote(io, room, 'passed_owner', actorName);
            clearCurrentMusicState(room);
            playNextInQueue(io, room);
            io.to(room.id).emit('toast_notification', `👑 ${actorName} pulou "${title}".`, 'info');
            return;
          }

          const totalEligible = Math.max(1, room.users.size);
          if (totalEligible <= 1) {
            clearMusicSkipVote(io, room, 'passed', actorName);
            clearCurrentMusicState(room);
            playNextInQueue(io, room);
            return;
          }

          const voterKey = getVoterKey(socket);
          // Se já existe uma votação ativa para esta faixa, registra voto "Sim"
          if (room.skipVote && room.skipVote.token === room.currentMusicToken) {
            room.skipVote.noVoters.delete(voterKey);
            room.skipVote.yesVoters.set(voterKey, socket.id);
            evaluateMusicSkipVote(room, socket, true);
            return;
          }

          // Inicia uma nova votação de pular música
          clearMusicSkipVote(io, room, 'cancelled');
          const trackTitle = room.currentMusicTitle || room.currentMusicVideoId || 'Música atual';
          const token = room.currentMusicToken;
          const yesVoters = new Map<string, string>();
          yesVoters.set(voterKey, socket.id);

          const voteObj: MusicSkipVoteInternal = {
            token,
            trackTitle,
            initiatedBy: actorName,
            initiatedBySocketId: socket.id,
            yesVoters,
            noVoters: new Map<string, string>(),
            expiresAt: Date.now() + MUSIC_SKIP_VOTE_DURATION_MS,
            timer: null,
          };

          voteObj.timer = setTimeout(() => {
            if (room.skipVote === voteObj) {
              clearMusicSkipVote(io, room, 'expired');
              io.to(room.id).emit('toast_notification', `⏱️ Tempo esgotado — "${trackTitle}" continua tocando.`, 'info');
            }
          }, MUSIC_SKIP_VOTE_DURATION_MS);

          room.skipVote = voteObj;
          io.to(room.id).emit('music_skip_vote_update', buildSkipVotePayload(room, voteObj, true));
          return;
        }

        clearCurrentMusicState(room, io);
        playNextInQueue(io, room);
      } else if (action === 'pause') {
        if (!room.currentMusicPaused) {
          room.currentMusicPausedPosition = getCurrentMusicElapsed(room);
          room.currentMusicPaused = true;
        }
        clearMusicEndedVote(room);
        io.to(room.id).emit('music_pause');
      } else if (action === 'play') {
        if (room.currentMusicPaused) {
          const pausedPos = room.currentMusicPausedPosition ?? 0;
          room.currentMusicStartTime = Date.now() - Math.floor(pausedPos * 1000);
          room.currentMusicPaused = false;
          room.currentMusicPausedPosition = null;
        }
        clearMusicEndedVote(room);
        io.to(room.id).emit('music_resume');
      } else if (action === 'clear') {
        room.musicQueue = [];
        clearCurrentMusicState(room, io);
        io.to(room.id).emit('stop_youtube', 0);
        broadcastQueueUpdate(io, room);
      }
    });

    // ─── MUSIC SKIP VOTE (SIM / NÃO — UI OU NOTIFICAÇÃO NATIVA) ────
    socket.on('music_skip_vote', (payload) => {
      if (!payload || (payload.vote !== 'yes' && payload.vote !== 'no')) return;
      const room = (payload.roomId ? rooms.get(payload.roomId) : null) || getCurrentRoom();
      if (!room || !room.isMusicRoom || !room.skipVote) return;
      if (typeof payload.token === 'number' && payload.token > 0 && room.skipVote.token !== payload.token) {
        return;
      }

      const voterKey = getVoterKey(socket);
      if (payload.vote === 'yes') {
        room.skipVote.noVoters.delete(voterKey);
        room.skipVote.yesVoters.set(voterKey, socket.id);
      } else {
        room.skipVote.yesVoters.delete(voterKey);
        room.skipVote.noVoters.set(voterKey, socket.id);
      }
      evaluateMusicSkipVote(room, socket, payload.vote === 'yes');
    });

    // ─── MUSIC FLOATING MESSAGES & EMOJIS ──────────────────────────
    socket.on('send_music_floating_message', (payload) => {
      if (!payload || typeof payload.text !== 'string') return;
      const room = (payload.roomId ? rooms.get(payload.roomId) : null) || getCurrentRoom();
      if (!room || !room.isMusicRoom) return;

      const trimmed = payload.text.trim().slice(0, 100);
      if (!trimmed) return;

      const now = Date.now();
      const lastAt = lastFloatingMessageAt.get(socket.id) || 0;
      if (now - lastAt < FLOATING_MSG_RATE_LIMIT_MS) return;
      lastFloatingMessageAt.set(socket.id, now);

      const roomUser = room.users.get(socket.id) || user;
      const senderName = (roomUser?.name || user.name || 'Ouvinte').trim();
      const senderAvatarUrl = roomUser?.avatarUrl || user.avatarUrl || null;

      // Detecta se é composta apenas de emojis/espaços (até 6 codepoints visuais) para renderizar em destaque
      const stripped = trimmed.replace(/\s+/g, '');
      const hasAlphaNum = /[a-zA-Z0-9\u00C0-\u024F]/.test(stripped);
      const isEmojiOnly = !hasAlphaNum && Array.from(stripped).length <= 8;

      const msg: MusicFloatingMessage = {
        id: (typeof payload.clientId === 'string' && payload.clientId.trim()) || `fl-${now}-${Math.random().toString(36).slice(2, 7)}`,
        roomId: room.id,
        senderId: socket.id,
        senderName,
        senderAvatarUrl,
        text: trimmed,
        isEmojiOnly,
        createdAt: now,
      };

      io.to(room.id).emit('music_floating_message', msg);
    });

    // ─── MUSIC SEEK ────────────────────────────────────────────────
    socket.on('music_seek', (time: number) => {
      const room = getCurrentRoom();
      if (!room) return;
      const validTime = Math.max(0, Number(time) || 0);
      room.currentMusicStartTime = Date.now() - Math.floor(validTime * 1000);
      if (room.currentMusicPaused) {
        room.currentMusicPausedPosition = validTime;
      }
      clearMusicEndedVote(room);
      io.to(room.id).emit('music_seek', validTime);
    });

    // ─── REMOVE FROM QUEUE ─────────────────────────────────────────
    socket.on('remove_from_queue', (token: number) => {
      const room = getCurrentRoom();
      if (!room) return;
      room.musicQueue = room.musicQueue.filter(item => item.token !== token);
      broadcastQueueUpdate(io, room);
    });

    // ─── REORDER QUEUE ─────────────────────────────────────────────
    socket.on('reorder_queue', (oldIndex: number, newIndex: number) => {
      const room = getCurrentRoom();
      if (!room) return;
      if (oldIndex < 0 || oldIndex >= room.musicQueue.length || newIndex < 0 || newIndex >= room.musicQueue.length) return;
      const [item] = room.musicQueue.splice(oldIndex, 1);
      room.musicQueue.splice(newIndex, 0, item);
      broadcastQueueUpdate(io, room);
    });

    // ─── WATCH PARTY (STREAMING SYNC) ──────────────────────────────
    socket.on('watch_session_start', (data) => {
      const room = getCurrentRoom();
      if (!room) return;
      if (room.isMusicRoom) {
        socket.emit('toast_notification', 'Serviços de streaming de vídeo estão desativados na Sala de Música.', 'error');
        return;
      }
      if (!room.voiceUsers.has(socket.id)) {
        socket.emit('toast_notification', 'Você precisa estar na call de voz para iniciar uma Watch Party.', 'error');
        return;
      }

      const now = Date.now();
      const session: WatchSession = {
        roomId: room.id,
        platform: data.platform,
        titleUrl: data.titleUrl,
        positionSeconds: typeof data.positionSeconds === 'number' ? data.positionSeconds : 0,
        isPlaying: data.isPlaying ?? true,
        lastUpdated: now,
        startedBy: socket.id,
        startedByName: user.name,
        lastActionAt: now,
      };

      room.watchSession = session;
      io.to(room.id).emit('watch_session_sync', session);
      const platLabel = data.platform === 'netflix' ? 'Netflix' : data.platform === 'crunchyroll' ? 'Crunchyroll' : 'Prime Video';
      io.to(room.id).emit('toast_notification', `🎉 ${user.name} iniciou uma Watch Party de ${platLabel}!`, 'info');
    });

    socket.on('watch_session_action', (data) => {
      const room = getCurrentRoom();
      if (!room || room.isMusicRoom || !room.watchSession) return;
      if (!room.voiceUsers.has(socket.id)) return;

      const now = Date.now();
      if (data.action === 'play') {
        room.watchSession.isPlaying = true;
        if (typeof data.positionSeconds === 'number') {
          room.watchSession.positionSeconds = data.positionSeconds;
        }
      } else if (data.action === 'pause') {
        room.watchSession.isPlaying = false;
        if (typeof data.positionSeconds === 'number') {
          room.watchSession.positionSeconds = data.positionSeconds;
        }
      } else if (data.action === 'seek') {
        if (typeof data.positionSeconds === 'number') {
          room.watchSession.positionSeconds = data.positionSeconds;
        }
      }

      room.watchSession.lastUpdated = now;
      room.watchSession.startedBy = socket.id;
      room.watchSession.startedByName = user.name;
      room.watchSession.lastActionAt = now;

      // Broadcast to other participants in the room
      socket.to(room.id).emit('watch_session_action', {
        action: data.action,
        positionSeconds: room.watchSession.positionSeconds,
        senderId: socket.id,
        senderName: user.name,
        timestamp: now,
      });
    });

    socket.on('watch_session_end', () => {
      const room = getCurrentRoom();
      if (!room || !room.watchSession) return;
      room.watchSession = null;
      io.to(room.id).emit('watch_session_sync', null);
      io.to(room.id).emit('toast_notification', `${user.name} encerrou a Watch Party.`, 'info');
    });

    socket.on('watch_session_query', () => {
      const room = getCurrentRoom();
      if (!room) return;
      socket.emit('watch_session_sync', room.watchSession);
    });

    socket.on('watch_session_heartbeat', (data) => {
      const room = getCurrentRoom();
      if (!room || room.isMusicRoom) return;
      if (!room.voiceUsers.has(socket.id)) return;

      const now = Date.now();

      // b) Se room.watchSession for null e o usuário estiver em voz enviando um heartbeat válido: auto-start!
      if (!room.watchSession) {
        if (data.url && (data.platform === 'netflix' || data.platform === 'prime' || data.platform === 'crunchyroll')) {
          const session: WatchSession = {
            roomId: room.id,
            platform: data.platform,
            titleUrl: data.url,
            positionSeconds: typeof data.positionSeconds === 'number' ? data.positionSeconds : 0,
            isPlaying: Boolean(data.isPlaying),
            lastUpdated: now,
            startedBy: socket.id,
            startedByName: user.name,
            lastActionAt: 0,
          };
          room.watchSession = session;
          io.to(room.id).emit('watch_session_sync', session);
          const platLabel = data.platform === 'netflix' ? 'Netflix' : data.platform === 'crunchyroll' ? 'Crunchyroll' : 'Prime Video';
          io.to(room.id).emit('toast_notification', `🎉 ${user.name} iniciou uma Watch Party de ${platLabel}!`, 'info');
        }
        return;
      }

      // Se room.watchSession já existir:
      // Ignore heartbeats durante 4000ms após qualquer watch_session_action explícito
      const timeSinceLastAction = now - (room.watchSession.lastActionAt || 0);
      if (timeSinceLastAction < 4000) {
        return;
      }

      // Só aceite atualizações contínuas de positionSeconds/isPlaying do heartbeat se vierem do líder atual da sessão
      // OU se o líder atual não estiver mais em room.voiceUsers (promova o remetente a startedBy)
      const isLeader = socket.id === room.watchSession.startedBy;
      const leaderInVoice = room.voiceUsers.has(room.watchSession.startedBy);

      if (!isLeader) {
        if (!leaderInVoice) {
          room.watchSession.startedBy = socket.id;
          room.watchSession.startedByName = user.name;
        } else {
          // Não é o líder e o líder está ativo na call de voz: ignore o heartbeat deste espectador
          return;
        }
      }

      // Se o líder mudou de episódio/filme (data.url && data.url !== room.watchSession.titleUrl)
      if (data.url && data.url !== room.watchSession.titleUrl) {
        room.watchSession.titleUrl = data.url;
        room.watchSession.positionSeconds = typeof data.positionSeconds === 'number' ? data.positionSeconds : 0;
        room.watchSession.isPlaying = Boolean(data.isPlaying);
        room.watchSession.lastUpdated = now;
        io.to(room.id).emit('watch_session_sync', room.watchSession);
        return;
      }

      if (typeof data.positionSeconds === 'number') {
        room.watchSession.positionSeconds = data.positionSeconds;
      }
      if (typeof data.isPlaying === 'boolean') {
        room.watchSession.isPlaying = data.isPlaying;
      }
      room.watchSession.lastUpdated = now;

      // Broadcast heartbeat para os outros participantes da sala para alinhamento suave de drift
      socket.to(room.id).emit('watch_session_heartbeat', {
        positionSeconds: room.watchSession.positionSeconds,
        isPlaying: room.watchSession.isPlaying,
        timestamp: now,
        platform: room.watchSession.platform,
      });
    });

    // ─── JOIN VOICE ────────────────────────────────────────────────
    socket.on('join_voice', () => {
      if (isProtocolOutdated(socket.data.clientMeta)) {
        const payload = buildOutdatedPayload(socket.data.clientMeta?.protocolVersion, true);
        socket.emit('client_outdated', payload);
        socket.emit('toast_notification', payload.message, 'error');
        return;
      }
      const room = getCurrentRoom();
      if (!room) return;
      if (room.isMusicRoom) {
        socket.emit('toast_notification', 'Chamada de voz está desativada na Sala de Música.', 'info');
        return;
      }

      // Se já estava em call em outra sala/servidor, sai da call anterior
      if (socket.data.voiceRoomId && socket.data.voiceRoomId !== room.id) {
        const prevVoiceRoom = rooms.get(socket.data.voiceRoomId);
        if (prevVoiceRoom) {
          handleLeaveVoice(socket, io, user, prevVoiceRoom);
          prevVoiceRoom.users.delete(socket.id);
          socket.leave(socket.data.voiceRoomId);
        }
      }
      socket.data.voiceRoomId = room.id;

      const alreadyInVoice = room.voiceUsers.has(socket.id);
      user.inVoice = true;
      room.voiceUsers.add(socket.id);

      const existingInVoice = Array.from(room.voiceUsers).filter(id => id !== socket.id);
      socket.emit('existing_voice_users', existingInVoice);
      if (!alreadyInVoice) {
        socket.to(room.id).emit('user_joined_voice', socket.id);
      }
      broadcastUserList(io, room);

      emitCurrentMusicToSocket(socket, room);
      if (room.watchSession) {
        socket.emit('watch_session_sync', room.watchSession);
      }
    });

    // ─── LEAVE VOICE ───────────────────────────────────────────────
    socket.on('leave_voice', () => {
      const vId = socket.data.voiceRoomId || socket.data.roomId;
      const room = vId ? rooms.get(vId) : getCurrentRoom();
      if (!room) return;
      handleLeaveVoice(socket, io, user, room);
      socket.data.voiceRoomId = undefined;
    });

    // ─── WEBRTC SIGNALING ──────────────────────────────────────────
    socket.on('send_offer', (targetId: string, offer: RTCSessionDescriptionInit) => {
      const targetSocket = findTargetSocket(io, targetId, socket.id);
      if (targetSocket) {
        targetSocket.emit('receive_offer', socket.id, offer);
      } else {
        io.to(targetId).emit('receive_offer', socket.id, offer);
      }
    });

    socket.on('send_answer', (targetId: string, answer: RTCSessionDescriptionInit) => {
      const targetSocket = findTargetSocket(io, targetId, socket.id);
      if (targetSocket) {
        targetSocket.emit('receive_answer', socket.id, answer);
      } else {
        io.to(targetId).emit('receive_answer', socket.id, answer);
      }
    });

    socket.on('send_ice', (targetId: string, candidate: RTCIceCandidateInit) => {
      const targetSocket = findTargetSocket(io, targetId, socket.id);
      if (targetSocket) {
        targetSocket.emit('receive_ice', socket.id, candidate);
      } else {
        io.to(targetId).emit('receive_ice', socket.id, candidate);
      }
    });

    // ─── SCREEN SHARE ──────────────────────────────────────────────
    socket.on('start_screen_share', () => {
      const room = getCurrentRoom();
      if (!room || room.isMusicRoom) return;
      user.screenSharing = true;
      room.screenSharingUsers.add(socket.id);
      socket.to(room.id).emit('user_started_screen_share', socket.id, user.name);
      broadcastUserList(io, room);
    });

    socket.on('stop_screen_share', () => {
      const room = getCurrentRoom();
      if (!room) return;
      user.screenSharing = false;
      room.screenSharingUsers.delete(socket.id);
      socket.to(room.id).emit('user_stopped_screen_share', socket.id);
      broadcastUserList(io, room);
    });

    // ─── MEDIA STATE ───────────────────────────────────────────────
    socket.on('update_media_state', (micMuted: boolean, callMuted: boolean) => {
      const room = getCurrentRoom();
      if (!room) return;
      user.micMuted = micMuted;
      user.callMuted = callMuted;
      broadcastUserList(io, room);
    });

    // ─── ADMIN ACTIONS ─────────────────────────────────────────────
    socket.on('admin_mute_user', (targetId: string) => {
      const room = getCurrentRoom();
      if (!room || !room.adminIds.includes(socket.id)) return;
      io.to(targetId).emit('server_muted');
    });

    socket.on('admin_unmute_user', (targetId: string) => {
      const room = getCurrentRoom();
      if (!room || !room.adminIds.includes(socket.id)) return;
      io.to(targetId).emit('server_unmuted');
    });

    socket.on('admin_kick_voice', (targetId: string) => {
      const room = getCurrentRoom();
      if (!room || !targetId || targetId === socket.id) return;

      // Apenas Dono e Subdono (ou admin em sala temporária) podem desconectar alguém da call
      const actor = room.users.get(socket.id);
      const actorIsSubOwner = Boolean(
        room.subOwnerIds?.includes(socket.id) ||
        actor?.role === 'sub_owner' ||
        actor?.customRole?.isAdmin
      );
      const actorIsOwner = Boolean(
        actor?.role === 'owner' ||
        (room.ownerId && (room.ownerId === socket.id || room.ownerId === socket.data.persistentId || room.ownerId === socket.data.userId)) ||
        (room.adminIds.includes(socket.id) && !actorIsSubOwner)
      );

      if (!actorIsOwner && !actorIsSubOwner) {
        socket.emit('toast_notification', 'Apenas o Dono ou Subdono pode desconectar usuários da call.', 'error');
        return;
      }

      const resolvedSocket = io.sockets.sockets.get(targetId) || findTargetSocket(io, targetId, socket.id);
      const resolvedId = resolvedSocket?.id || targetId;
      if (resolvedId === socket.id) return;

      const targetUser = room.users.get(resolvedId);
      if (!targetUser || (!targetUser.inVoice && !room.voiceUsers.has(resolvedId))) return;

      const targetIsSubOwner = Boolean(
        room.subOwnerIds?.includes(resolvedId) ||
        targetUser.role === 'sub_owner' ||
        targetUser.customRole?.isAdmin
      );
      const targetIsOwner = Boolean(
        targetUser.role === 'owner' ||
        (room.ownerId && (room.ownerId === resolvedId || room.ownerId === targetUser.persistentId)) ||
        (room.adminIds.includes(resolvedId) && !targetIsSubOwner)
      );

      if (targetIsOwner || (!actorIsOwner && targetIsSubOwner)) {
        socket.emit('toast_notification', 'Você não tem permissão para desconectar este usuário da call.', 'error');
        return;
      }

      const actorName = user.name || 'Administrador';
      const targetName = targetUser.name || 'Usuário';

      handleLeaveVoice(resolvedSocket || resolvedId, io, targetUser, room);
      if (resolvedSocket && resolvedSocket.data.voiceRoomId === room.id) {
        resolvedSocket.data.voiceRoomId = undefined;
      }

      io.to(resolvedId).emit('kicked_from_voice', actorName);
      io.to(room.id).except(resolvedId).emit('toast_notification', `${targetName} foi desconectado da call por ${actorName}.`, 'info');
    });

    socket.on('admin_kick_room', (targetId: string) => {
      const room = getCurrentRoom();
      if (!room || !room.adminIds.includes(socket.id)) return;
      io.to(targetId).emit('kicked_from_room');
    });

    socket.on('admin_transfer_role', (targetId: string) => {
      const room = getCurrentRoom();
      if (!room || !room.adminIds.includes(socket.id)) return;
      if (!room.adminIds.includes(targetId)) {
        room.adminIds.push(targetId);
        const targetUser = room.users.get(targetId);
        if (targetUser?.persistentId && !room.adminPersistentIds.includes(targetUser.persistentId)) {
          room.adminPersistentIds.push(targetUser.persistentId);
        }
        io.to(targetId).emit('toast_notification', 'Você recebeu permissões de Administrador!', 'info');
        io.to(room.id).emit('room_info', toRoomInfo(room));
      }
    });

    // ─── DEFINIR CARGO PERSONALIZADO (Nome + Emoji) ─────────────────
    socket.on('set_member_custom_role', (payload: {
      roomId: string;
      targetUserId: string;
      targetUsername: string;
      customRole: any;
    }) => {
      const room = rooms.get(payload.roomId) || getCurrentRoom();
      if (!room || !room.isServer) return;

      // 1. Atualizar no usuário online (se estiver conectado)
      const targetUser = room.users.get(payload.targetUserId);
      if (targetUser) {
        targetUser.customRole = payload.customRole;
        if (payload.customRole?.isAdmin && targetUser.role !== 'owner') {
          targetUser.role = 'sub_owner';
        } else if (!payload.customRole?.isAdmin && targetUser.role === 'sub_owner') {
          targetUser.role = 'member';
        }
      }

      // 2. Atualizar nos membros conhecidos do servidor (knownMembers)
      if (!room.knownMembers) room.knownMembers = new Map();
      const lowerName = (payload.targetUsername || '').trim().toLowerCase();
      let mem = room.knownMembers.get(lowerName) || room.knownMembers.get(payload.targetUserId);
      if (mem) {
        mem.customRole = payload.customRole;
        if (payload.customRole?.isAdmin && mem.role !== 'owner') {
          mem.role = 'sub_owner';
        } else if (!payload.customRole?.isAdmin && mem.role === 'sub_owner') {
          mem.role = 'member';
        }
      } else {
        mem = {
          id: payload.targetUserId,
          username: payload.targetUsername,
          customRole: payload.customRole,
          role: payload.customRole?.isAdmin ? 'sub_owner' : 'member',
        };
        room.knownMembers.set(lowerName, mem);
      }

      // 3. Atualizar no Supabase de forma assíncrona se disponível
      if (supabaseClient && room.isServer) {
        try {
          supabaseClient
            .from('server_members')
            .update({
              custom_role_name: payload.customRole?.name || null,
              custom_role_emoji: payload.customRole?.emoji || null,
              custom_role_color: payload.customRole?.color || null,
              role: payload.customRole?.isAdmin ? 'sub_owner' : 'member',
            })
            .eq('server_id', room.id)
            .ilike('username', payload.targetUsername)
            .then(() => {})
            .catch(() => {});
        } catch {}
      }

      // 4. Notificar no chat do servidor caso tenha cargo definido
      if (payload.customRole?.name) {
        const now = Date.now();
        const timeStr = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (targetUser && targetUser.id) {
          // Mensagem personalizada para o usuário que recebeu o cargo
          io.to(targetUser.id).emit(
            'receive_message',
            'Sistema',
            `Seu cargo foi alterado para ${payload.customRole.name}`,
            timeStr,
            'system',
            undefined,
            undefined,
            'ch-geral',
            null,
            false,
            now,
            room.id,
            null
          );
          // Notificação para os demais membros
          socket.to(room.id).except(targetUser.id).emit(
            'receive_message',
            'Sistema',
            `O cargo de ${payload.targetUsername} foi alterado para ${payload.customRole.name}`,
            timeStr,
            'system',
            undefined,
            undefined,
            'ch-geral',
            null,
            false,
            now,
            room.id,
            null
          );
        } else {
          io.to(room.id).emit(
            'receive_message',
            'Sistema',
            `O cargo de ${payload.targetUsername} foi alterado para ${payload.customRole.name}`,
            timeStr,
            'system',
            undefined,
            undefined,
            'ch-geral',
            null,
            false,
            now,
            room.id,
            null
          );
        }
      }

      // 5. Propagar para todos no servidor em tempo real
      io.to(room.id).emit('member_custom_role_updated', payload);
      broadcastUserList(io, room);
    });

    // ─── DESTROY EMPTY SERVER ───────────────────────────────────────
    socket.on('destroy_empty_server', (serverId: string) => {
      forceDestroyServer(serverId);
    });

    // ─── DISCONNECT ────────────────────────────────────────────────
    socket.on('disconnect', (reason) => {
      console.log(`[-] Disconnected: ${socket.id} (reason: ${reason})`);

      const isCleanDisconnect = reason === 'client namespace disconnect' || reason === 'server namespace disconnect';
      const gracePeriodMs = isCleanDisconnect ? 0 : 8000; // 8s grace period for ping timeout / high latency network drops

      const executeDisconnect = () => {
        pendingDisconnects.delete(socket.id);

        if (socket.data.voiceRoomId) {
          const vRoom = rooms.get(socket.data.voiceRoomId);
          if (vRoom) {
            handleLeaveVoice(socket.id, io, user, vRoom);
            vRoom.users.delete(socket.id);
          }
        }
        const room = getCurrentRoom();
        if (!room) return;

        handleLeaveVoice(socket.id, io, user, room);
        room.users.delete(socket.id);

        // Limpar visualizações de tela deste socket
        screenViewersMap.delete(socket.id);
        for (const [broadcasterId, viewers] of screenViewersMap) {
          if (viewers.delete(socket.id)) {
            const viewerList = Array.from(viewers.entries()).map(([id, name]) => ({ id, name }));
            io.to(broadcasterId).emit('screen_viewers_updated', { broadcasterId, viewers: viewerList });
            if (viewers.size === 0) screenViewersMap.delete(broadcasterId);
          }
        }

        if (room.users.size === 0 && !room.isServer) {
          if (!emptyRoomCleanupTimers.has(room.id)) {
            const timer = setTimeout(() => {
              emptyRoomCleanupTimers.delete(room.id);
              const r = rooms.get(room.id);
              if (r && r.users.size === 0 && !r.isServer) {
                destroyRoom(room.id);
              }
            }, 60000); // 60s grace period before destroying empty temporary room
            emptyRoomCleanupTimers.set(room.id, timer);
          }
        } else {
          handleAdminReassignment(socket.id, io, room);
          broadcastUserList(io, room);
        }
      };

      if (gracePeriodMs > 0) {
        const timer = setTimeout(executeDisconnect, gracePeriodMs);
        pendingDisconnects.set(socket.id, timer);
      } else {
        executeDisconnect();
      }
    });
  });
}

function handleLeaveVoice(
  socketOrId: IoSocket | string,
  io: IoServer,
  user: UserInfo,
  room: RoomState
) {
  const socketId = typeof socketOrId === 'string' ? socketOrId : socketOrId.id;
  if (!user.inVoice && !room.voiceUsers.has(socketId)) return;
  user.inVoice = false;
  room.voiceUsers.delete(socketId);

  if (user.screenSharing || room.screenSharingUsers.has(socketId)) {
    user.screenSharing = false;
    room.screenSharingUsers.delete(socketId);
    io.to(room.id).emit('user_stopped_screen_share', socketId);
  }

  io.to(room.id).emit('user_left_voice', socketId);
  room.currentMusicEndedVoters.delete(socketId);
  broadcastUserList(io, room);

  if (room.voiceUsers.size === 0) {
    if (room.currentMusicToken !== null) {
      const prevToken = room.currentMusicToken;
      clearCurrentMusicState(room);
      io.to(room.id).emit('stop_youtube', prevToken);
    }
    if (room.watchSession) {
      room.watchSession = null;
      io.to(room.id).emit('watch_session_sync', null);
    }
  } else if (room.watchSession && room.watchSession.startedBy === socketId) {
    const nextVoiceUser = Array.from(room.voiceUsers)[0];
    room.watchSession.startedBy = nextVoiceUser;
    const u = room.users.get(nextVoiceUser);
    if (u) room.watchSession.startedByName = u.name;
    io.to(room.id).emit('watch_session_sync', room.watchSession);
  }
}
