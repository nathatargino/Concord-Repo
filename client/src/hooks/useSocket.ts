import { useEffect, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import toast from 'react-hot-toast';
import { useAppStore, canListenYouTube, isListeningMusicRoom } from '../stores/useAppStore';
import { useAudioStore } from '../stores/useAudioStore';
import { playLeaveSound, playScreenShareStartSound, playScreenShareStopSound } from '../utils/soundEffects';
import { showNativeChatNotification } from '../utils/nativeNotification';
import { notifyInChat } from '../utils/systemMessage';
import { getOrCreatePersistentId, getSavedUsername, isWithinMessageTtl } from '../lib/supabase';
import {
  handleIncomingFriendRequest,
  handleIncomingFriendResponse,
  handleIncomingFriendCancelled,
  handleIncomingDirectMessage,
} from '../lib/socialRealtime';
import type { ChatMessage, MusicFloatingMessage, MusicItem, MusicSkipVoteState, RoomInfo, ServerChannel, UserInfo, WatchSession } from '../types';

// We re-declare minimal event interfaces here to avoid importing server types
interface ServerToClientEvents {
  user_list: (users: UserInfo[]) => void;
  receive_message: (
    userName: string,
    message: string,
    timestamp: string,
    type?: 'text' | 'image' | 'giphy' | 'file' | 'system',
    url?: string,
    filename?: string,
    channelId?: string,
    avatarUrl?: string | null,
    isHistory?: boolean,
    sentAt?: number,
    roomId?: string,
    customRole?: any
  ) => void;
  message_history: (history: any[], roomId: string) => void;
  server_updated: (data: { serverId: string; name?: string; iconUrl?: string }) => void;
  play_youtube: (videoId: string, startSeconds: number, token: number, requestedBy?: string, title?: string) => void;
  pause_youtube: (videoId: string, atSeconds: number, token: number) => void;
  stop_youtube: (token: number) => void;
  music_pause: () => void;
  music_resume: () => void;
  music_ended_check: (token: number) => void;
  existing_voice_users: (userIds: string[]) => void;
  user_joined_voice: (userId: string) => void;
  user_left_voice: (userId: string) => void;
  receive_offer: (senderId: string, offer: RTCSessionDescriptionInit) => void;
  receive_answer: (senderId: string, answer: RTCSessionDescriptionInit) => void;
  receive_ice: (senderId: string, candidate: RTCIceCandidateInit) => void;
  user_started_screen_share: (userId: string, userName: string) => void;
  user_stopped_screen_share: (userId: string) => void;
  music_queue_update: (queue: MusicItem[]) => void;
  music_skip_vote_update: (voteState: MusicSkipVoteState) => void;
  music_skip_vote_ended: (payload: {
    roomId: string;
    token: number;
    result: 'passed' | 'passed_owner' | 'rejected' | 'expired' | 'cancelled';
    trackTitle: string;
    actorName?: string;
  }) => void;
  music_floating_message: (msg: MusicFloatingMessage) => void;
  toast_notification: (message: string, type: 'success' | 'error' | 'info') => void;
  watch_session_sync: (session: WatchSession | null) => void;
  watch_session_action: (data: { action: 'play' | 'pause' | 'seek'; positionSeconds?: number; senderId: string; senderName?: string; timestamp: number }) => void;
  watch_session_heartbeat: (data: { positionSeconds: number; isPlaying: boolean; timestamp: number; platform?: 'netflix' | 'prime' | 'crunchyroll' }) => void;
  room_joined: (room: RoomInfo) => void;
  room_error: (message: string) => void;
  room_info: (room: RoomInfo) => void;
  server_muted: () => void;
  server_unmuted: () => void;
  kicked_from_voice: (byName?: string) => void;
  kicked_from_room: () => void;
  client_outdated: (payload: {
    reason: 'protocol' | 'native' | 'web';
    message: string;
    minProtocolVersion: number;
    clientProtocolVersion?: number;
    latestWebVersion?: string;
    minNativeVersion?: string;
    storeProductId: string;
    storeDeepLink: string;
    storeWebUrl: string;
    blocking: boolean;
  }) => void;
  channel_created: (channel: ServerChannel) => void;
  channel_updated: (channel: ServerChannel) => void;
  channel_deleted: (channelId: string) => void;
  user_role_updated: (data: { userId: string; role: 'owner' | 'sub_owner' | 'member' }) => void;
  member_custom_role_updated: (data: any) => void;
  screen_viewer_joined: (viewer: { id: string; name: string }) => void;
  screen_viewers_updated: (data: { broadcasterId: string; viewers: Array<{ id: string; name: string }> }) => void;
  receive_direct_message: (data: {
    id: string;
    chatId: string;
    senderId: string;
    senderName: string;
    senderAvatarUrl?: string | null;
    content: string;
    msgType: 'text' | 'image' | 'file';
    fileUrl?: string;
    fileName?: string;
    createdAt: string;
  }) => void;
}

interface ClientToServerEvents {
  set_username: (name: string, avatarUrl?: string | null, tag?: string, persistentId?: string, userId?: string) => void;
  update_avatar: (avatarUrl: string | null) => void;
  create_room: (persistentId: string, isServer?: boolean, serverName?: string, isMusicRoom?: boolean) => void;
  join_room: (
    roomIdOrCode: string,
    persistentId: string,
    fallbackCode?: string,
    isServer?: boolean,
    serverName?: string,
    initialAvatarUrl?: string | null,
    isMusicRoom?: boolean
  ) => void;
  leave_room: () => void;
  send_message: (
    message: string,
    type?: 'text' | 'image' | 'giphy' | 'file',
    url?: string,
    filename?: string,
    channelId?: string,
    avatarUrl?: string | null
  ) => void;
  create_channel: (channelName: string) => void;
  edit_channel: (channelId: string, newName: string) => void;
  delete_channel: (channelId: string) => void;
  update_server: (serverId: string, newName?: string, newIconUrl?: string) => void;
  set_user_role: (targetId: string, role: 'owner' | 'sub_owner' | 'member') => void;
  request_music: (url: string, title?: string, playNow?: boolean, requester?: string) => void;
  request_music_playlist: (payload: {
    urlOrPlaylistId?: string;
    tracks?: Array<{ videoId: string; title?: string }>;
    playlistTitle?: string;
    playNow?: boolean;
    shuffle?: boolean;
    clientRequestedBy?: string;
  }) => void;
  music_action: (action: 'skip' | 'pause' | 'play' | 'clear') => void;
  music_seek: (time: number) => void;
  music_skip_vote: (payload: { vote: 'yes' | 'no'; roomId?: string; token?: number }) => void;
  send_music_floating_message: (payload: { text: string; roomId?: string; clientId?: string }) => void;
  remove_from_queue: (token: number) => void;
  reorder_queue: (oldIndex: number, newIndex: number) => void;
  music_ended: (token: number) => void;
  music_still_playing: (token: number) => void;
  join_voice: () => void;
  leave_voice: () => void;
  send_offer: (targetId: string, offer: RTCSessionDescriptionInit) => void;
  send_answer: (targetId: string, answer: RTCSessionDescriptionInit) => void;
  send_ice: (targetId: string, candidate: RTCIceCandidateInit) => void;
  start_screen_share: () => void;
  stop_screen_share: () => void;
  start_watching_screen: (broadcasterId: string) => void;
  stop_watching_screen: (broadcasterId: string) => void;
  update_media_state: (micMuted: boolean, callMuted: boolean) => void;
  admin_mute_user: (targetId: string) => void;
  admin_unmute_user: (targetId: string) => void;
  admin_kick_voice: (targetId: string) => void;
  admin_kick_room: (targetId: string) => void;
  admin_transfer_role: (targetId: string) => void;
  destroy_empty_server: (serverId: string) => void;
  watch_session_start: (data: { platform: 'netflix' | 'prime' | 'crunchyroll'; titleUrl: string; positionSeconds?: number; isPlaying?: boolean }) => void;
  watch_session_action: (data: { action: 'play' | 'pause' | 'seek'; positionSeconds?: number }) => void;
  watch_session_end: () => void;
  watch_session_query: () => void;
  watch_session_heartbeat: (data: { platform: 'netflix' | 'prime' | 'crunchyroll'; positionSeconds: number; isPlaying: boolean; url: string }) => void;
  set_member_custom_role: (data: any) => void;
  send_direct_message: (data: {
    id?: string;
    chatId: string;
    targetUserId?: string;
    targetName?: string;
    senderId: string;
    senderName: string;
    senderAvatarUrl?: string | null;
    content: string;
    msgType?: 'text' | 'image' | 'file';
    fileUrl?: string;
    fileName?: string;
    createdAt?: string;
  }) => void;
}

export type ConcordSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

// Callbacks injected from WebRTC hook
export interface SocketCallbacks {
  onExistingVoiceUsers: (ids: string[]) => void;
  onUserJoinedVoice: (userId: string) => void;
  onUserLeftVoice: (userId: string) => void;
  onReceiveOffer: (senderId: string, offer: RTCSessionDescriptionInit) => void;
  onReceiveAnswer: (senderId: string, answer: RTCSessionDescriptionInit) => void;
  onReceiveIce: (senderId: string, candidate: RTCIceCandidateInit) => void;
  onPlayYouTube: (videoId: string, startSeconds: number, token: number) => void;
  onPauseYouTubeFromHub?: (videoId: string, atSeconds: number, token: number) => void;
  onStopYouTube: (token: number) => void;
  onPauseYouTube: () => void;
  onResumeYouTube: () => void;
  onMusicSeek: (time: number) => void;
  onCheckMusicStillPlaying?: (token: number) => boolean;
  onRoomJoined?: (room: RoomInfo) => void;
  onRoomError?: (msg: string) => void;
  onKickedFromVoice?: () => void;
  onKickedFromRoom?: () => void;
  onScreenViewerJoined?: (viewer: { id: string; name: string }) => void;
  onScreenShareStarted?: (userId: string, userName: string) => void;
  onScreenShareStopped?: (userId: string) => void;
}

// URL do servidor Socket.IO:
//  - Se VITE_SERVER_URL estiver definido (ex: .env.local), usa essa URL. Recomendado em dev local
//    para garantir que web (localhost:5173) e Electron usem o MESMO servidor.
//  - Em produção (vite build), usa o servidor da Render.
//  - Em desenvolvimento sem a variável, usa localhost:3001.
//
// ⚠️  Se web e desktop não se enxergam na mesma sala, provavelmente estão em servidores
//      diferentes. Certifique-se de ter um .env.local com VITE_SERVER_URL=http://localhost:3001
import { SOCKET_URL, APP_WEB_VERSION, APP_PROTOCOL_VERSION } from '../config';

const APP_SOCKET_START_TIME = Date.now();

export function useSocket(callbacks: SocketCallbacks) {
  const socketRef = useRef<ConcordSocket | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const joinGracePeriodUntilRef = useRef<number>(Date.now() + 4000);
  const needsVoiceRejoinRef = useRef<boolean>(false);

  const store = useAppStore();

  useEffect(() => {
    const hasElectron = typeof window !== 'undefined' && Boolean((window as any).electronAPI || (window as any).electron);
    const socket: ConcordSocket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      randomizationFactor: 0.5,
      timeout: 45000,
      auth: {
        webVersion: APP_WEB_VERSION,
        protocolVersion: APP_PROTOCOL_VERSION,
        channel: hasElectron ? 'github' : 'web',
      },
    });

    // Enriquecer metadados de versão/canal do Electron assim que disponíveis (para reconexões futuras)
    if (typeof window !== 'undefined' && (window as any).electronAPI?.getVersionInfo) {
      (window as any).electronAPI.getVersionInfo().then((info: any) => {
        if (!info) return;
        socket.auth = {
          webVersion: info.webVersion || APP_WEB_VERSION,
          nativeVersion: info.nativeVersion,
          protocolVersion: APP_PROTOCOL_VERSION,
          channel: info.isWindowsStore ? 'msstore' : 'github',
        };
      }).catch(() => {});
    }

    socketRef.current = socket;
    (window as any).__concord_socket = socket;

    // Keep-alive ping para manter o servidor ativo enquanto o app estiver aberto
    const pingInterval = setInterval(() => {
      try {
        fetch(`${SOCKET_URL}/health`).catch(() => {});
      } catch {}
    }, 4 * 60 * 1000);

    socket.io.on('reconnect_attempt', (attempt) => {
      console.log(`[Socket] Tentativa de reconexão #${attempt}...`);
    });

    socket.io.on('reconnect', (attempt) => {
      console.log(`[Socket] Reconectado com sucesso após ${attempt} tentativas`);
    });

    socket.io.on('reconnect_error', (err) => {
      console.warn('[Socket] Erro na tentativa de reconexão:', err.message);
    });

    socket.io.on('reconnect_failed', () => {
      console.error('[Socket] Falha em todas as tentativas de reconexão');
      useAppStore.getState().setConnected(false);
    });

    socket.on('connect', () => {
      console.log('[Socket] Conectado ao servidor:', SOCKET_URL, 'ID:', socket.id, 'Recovered:', socket.recovered);
      useAppStore.getState().setConnected(true);
      useAppStore.getState().setMyId(socket.id ?? '');

      const persistentId = getOrCreatePersistentId();

      // Auto-login with saved name and avatar
      const savedName = getSavedUsername();
      const savedAvatar = localStorage.getItem('concord_avatar_url');
      const savedTag = localStorage.getItem('concord_user_tag');
      const savedUserId = localStorage.getItem('concord_user_id') || undefined;
      if (savedName) {
        useAppStore.getState().setMyName(savedName);
        if (savedAvatar) {
          useAppStore.getState().setMyAvatarUrl(savedAvatar);
        }
        if (savedTag) {
          useAppStore.getState().setMyTag(savedTag);
        }
        socket.emit('set_username', savedName, savedAvatar || null, savedTag || undefined, persistentId, savedUserId);
      }

      // If there's already a room in the store (or a persistent music room), re-join it after reconnect with full params
      const appState = useAppStore.getState();
      const currentRoom = appState.room;
      if (currentRoom) {
        const isMusic = Boolean(appState.isMusicRoom || currentRoom.isMusicRoom || currentRoom.code?.toUpperCase().startsWith('MUS-'));
        const isServer = !isMusic && Boolean(appState.isServer || currentRoom.isServer);
        socket.emit('join_room', currentRoom.id, persistentId, currentRoom.code, isServer, currentRoom.name, savedAvatar || null, isMusic);
      } else if (appState.activeMusicRoomInfo) {
        const musicInfo = appState.activeMusicRoomInfo;
        socket.emit('join_room', musicInfo.roomId, persistentId, musicInfo.code, false, musicInfo.roomName, savedAvatar || null, true);
      }
    });

    socket.on('disconnect', (reason) => {
      console.warn('[Socket] Desconectado do servidor:', reason);
      if (useAppStore.getState().inVoice) {
        needsVoiceRejoinRef.current = true;
      }
      useAppStore.getState().setConnected(false);
    });

    socket.on('connect_error', (err) => {
      console.warn('[Socket] Erro de conexão com o servidor:', err.message);
      useAppStore.getState().setConnected(false);
    });

    socket.on('room_joined', (room) => {
      joinGracePeriodUntilRef.current = Date.now() + 3500;
      useAppStore.getState().setRoom(room);
      if (room.isServer) {
        useAppStore.getState().setIsServer(true);
        if (room.name) useAppStore.getState().setServerName(room.name);
        if (room.iconUrl) useAppStore.getState().setServerIconUrl(room.iconUrl);
      }
      callbacksRef.current.onRoomJoined?.(room);

      // Re-sincronizar presença de voz e streaming APENAS após reconexão real do socket
      const appState = useAppStore.getState();
      if (appState.inVoice && needsVoiceRejoinRef.current) {
        needsVoiceRejoinRef.current = false;
        console.log('[Socket] Re-estabelecendo presença em voz após reconexão...');
        socket.emit('join_voice');
        const audioState = useAudioStore.getState();
        socket.emit('update_media_state', audioState.micMuted, audioState.callMuted);
        if (appState.isScreenSharing) {
          socket.emit('start_screen_share');
        }
        if (appState.screenShareUserId) {
          socket.emit('start_watching_screen', appState.screenShareUserId);
        }
      }
    });

    socket.on('room_info', (room) => {
      store.setRoom(room);
      if (room.isServer) {
        store.setIsServer(true);
        if (room.name) store.setServerName(room.name);
        if (room.iconUrl) store.setServerIconUrl(room.iconUrl);
      }
    });

    socket.on('server_updated', (data) => {
      const currentRoom = useAppStore.getState().room;
      if (currentRoom && currentRoom.id === data.serverId) {
        useAppStore.getState().setRoom({
          ...currentRoom,
          name: data.name || currentRoom.name,
          iconUrl: data.iconUrl !== undefined ? data.iconUrl : currentRoom.iconUrl,
        });
      }
      if (data.name) useAppStore.getState().setServerName(data.name);
      if (data.iconUrl !== undefined) useAppStore.getState().setServerIconUrl(data.iconUrl || null);
    });

    socket.on('room_error', (msg) => {
      callbacksRef.current.onRoomError?.(msg);
    });

    socket.on('user_list', (users) => {
      store.setUsers(users);
    });

    // ─── NOTIFICAÇÕES E SOLICITAÇÕES DE AMIZADE EM TEMPO REAL ─────────
    socket.on('receive_friend_request' as any, (data: any) => {
      console.log('[Socket] receive_friend_request:', data);
      handleIncomingFriendRequest(data);
    });

    socket.on('friend_request_response' as any, (data: any) => {
      console.log('[Socket] friend_request_response:', data);
      handleIncomingFriendResponse(data);
    });

    socket.on('friend_request_cancelled' as any, (data: any) => {
      console.log('[Socket] friend_request_cancelled:', data);
      handleIncomingFriendCancelled(data);
    });

    socket.on('receive_direct_message' as any, (data: any) => {
      console.log('[Socket] receive_direct_message:', data);
      if (data && typeof data === 'object') {
        data.__directSocketDelivery = true;
      }
      handleIncomingDirectMessage(data);
    });


    socket.on('member_custom_role_updated' as any, (data: any) => {
      const myId = socket.id || useAppStore.getState().myId;
      const persistentId = getOrCreatePersistentId();
      const myName = (useAppStore.getState().myName || getSavedUsername() || '').trim().toLowerCase();
      const targetId = data.targetUserId;
      const targetName = (data.targetUsername || '').trim().toLowerCase();

      const isMe = Boolean(
        (targetId && (targetId === myId || targetId === persistentId)) ||
        (targetName && targetName === myName)
      );

      const currentUsers = useAppStore.getState().users;
      const updatedUsers = currentUsers.map((u) => {
        if (u.id === data.targetUserId || (u.name && u.name.toLowerCase() === targetName)) {
          return { ...u, customRole: data.customRole };
        }
        return u;
      });
      useAppStore.getState().setUsers(updatedUsers);

      const currentMembers = useAppStore.getState().serverMembers;
      const updatedMembers = currentMembers.map((m) => {
        if (m.id === data.targetUserId || (m.username && m.username.toLowerCase() === targetName)) {
          return { ...m, customRole: data.customRole };
        }
        return m;
      });
      useAppStore.getState().setServerMembers(updatedMembers);

      if (isMe) {
        if (data.customRole?.isAdmin && useAppStore.getState().myRole !== 'owner') {
          useAppStore.getState().setMyRole('sub_owner');
        } else if (!data.customRole?.isAdmin && useAppStore.getState().myRole === 'sub_owner') {
          useAppStore.getState().setMyRole('member');
        }

        if (data.customRole?.name) {
          const sysMsg = `Seu cargo foi alterado para ${data.customRole.name}`;
          const notificationsEnabled = useAppStore.getState().systemNotificationsEnabled;
          if (notificationsEnabled) {
            const currentMsgs = useAppStore.getState().messages;
            const alreadyAdded = currentMsgs.some(
              (m) => m.isSystem && m.message === sysMsg && Date.now() - (m.sentAt || 0) < 5000
            );
            if (!alreadyAdded) {
              notifyInChat(sysMsg);
            }
            toast(sysMsg, {
              icon: data.customRole.emoji || '🛡️',
              duration: 4500,
            });
          }
        }
      }
    });

    let historyBatchBuffer: ChatMessage[] = [];
    let historyBatchTimer: ReturnType<typeof setTimeout> | null = null;

    const flushHistoryBatch = () => {
      if (historyBatchBuffer.length === 0) return;
      const batch = [...historyBatchBuffer];
      historyBatchBuffer = [];
      const appState = useAppStore.getState();
      const currentMsgs = appState.messages;
      const existingSignatures = new Set(
        currentMsgs.map(m => `${m.roomId || ''}_${m.userName}_${m.message}_${m.timestamp}`)
      );
      const newBatch = batch.filter(
        m => !existingSignatures.has(`${m.roomId || ''}_${m.userName}_${m.message}_${m.timestamp}`)
      );
      if (newBatch.length > 0) {
        store.setMessages([...currentMsgs, ...newBatch]);
      }
    };

    socket.on('message_history', (history, historyRoomId) => {
      if (!Array.isArray(history) || history.length === 0) return;
      const appState = useAppStore.getState();
      const targetRoomId = historyRoomId || appState.room?.id || appState.room?.code;
      const loaded: ChatMessage[] = history
        .filter((msg: any) => !msg?.sentAt || isWithinMessageTtl(msg.sentAt))
        .map((msg: any) => {
          const isSystem = msg.userName === 'Sistema' || (msg.type as string) === 'system' || (typeof msg.message === 'string' && msg.message.startsWith('O usuário ') && msg.message.includes(' executou o comando /'));
          return {
            id: msg.id || `msg-hist-${msg.sentAt || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            roomId: msg.roomId || targetRoomId,
            userName: isSystem ? 'Sistema' : msg.userName,
            message: msg.message,
            timestamp: msg.timestamp,
            isSystem,
            type: msg.type || 'text',
            url: msg.url,
            filename: msg.filename,
            channelId: msg.channelId || (appState.isServer ? 'ch-geral' : undefined),
            avatarUrl: isSystem ? null : (msg.avatarUrl || null),
            customRole: msg.customRole || null,
            sentAt: typeof msg.sentAt === 'number' ? msg.sentAt : Date.now(),
          };
        });
      const currentMsgs = appState.messages;
      const existingSignatures = new Set(
        currentMsgs.map(m => `${m.roomId || ''}_${m.userName}_${m.message}_${m.timestamp}`)
      );
      const newBatch = loaded.filter(
        m => !existingSignatures.has(`${m.roomId || ''}_${m.userName}_${m.message}_${m.timestamp}`)
      );
      if (newBatch.length > 0) {
        store.setMessages([...currentMsgs, ...newBatch]);
      }
    });

    socket.on('receive_message', (userName, message, timestamp, type, url, filename, channelId, avatarUrl, isHistory, sentAt, roomId, customRole) => {
      const appState = useAppStore.getState();
      if (isListeningMusicRoom(appState)) return;
      const isSystem = userName === 'Sistema' || (type as string) === 'system' || (typeof message === 'string' && message.startsWith('O usuário ') && message.includes(' executou o comando /'));
      const targetRoomId = roomId || appState.room?.id || appState.room?.code;

      // Agrupar mensagens de histórico em lote para evitar renderização sequencial individual (stutter)
      if (isHistory) {
        if (sentAt && !isWithinMessageTtl(sentAt)) return;
        const histMsg: ChatMessage = {
          id: `msg-hist-${sentAt || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          roomId: targetRoomId,
          userName: isSystem ? 'Sistema' : userName,
          message,
          timestamp,
          isSystem,
          type: type || 'text',
          url,
          filename,
          channelId: channelId || (appState.isServer ? 'ch-geral' : undefined),
          avatarUrl: isSystem ? null : (avatarUrl || null),
          customRole: customRole || null,
          sentAt: typeof sentAt === 'number' ? sentAt : Date.now(),
        };
        historyBatchBuffer.push(histMsg);
        if (historyBatchTimer) clearTimeout(historyBatchTimer);
        historyBatchTimer = setTimeout(flushHistoryBatch, 50);
        return;
      }

      const newMsg: ChatMessage = {
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        roomId: targetRoomId,
        userName: isSystem ? 'Sistema' : userName,
        message,
        timestamp,
        isSystem,
        type: type || 'text',
        url,
        filename,
        channelId: channelId || (appState.isServer ? 'ch-geral' : undefined),
        avatarUrl: isSystem ? null : (avatarUrl || null),
        customRole: customRole || null,
      };
      store.addMessage(newMsg);

      // NUNCA notificar mensagens enviadas antes de abrir o aplicativo Concord
      if (typeof sentAt === 'number' && sentAt > 0 && sentAt < APP_SOCKET_START_TIME) {
        return;
      }

      // Durante a conexão e sincronização inicial da sala, suprimir notificações de mensagens antigas
      if (Date.now() < joinGracePeriodUntilRef.current && (!sentAt || sentAt < APP_SOCKET_START_TIME)) {
        return;
      }

      // Notificação nativa do Windows para mensagens enviadas por outros usuários
      const myName = (appState.myName || localStorage.getItem('concord_username') || localStorage.getItem('concord_username_v1') || '').trim().toLowerCase();
      const isMe = !isSystem && Boolean(myName && userName.trim().toLowerCase() === myName);

      if (!isMe && !isSystem) {
        const serverOrRoomName = appState.serverName || appState.room?.name || 'Concord';
        const channelObj = appState.channels.find((c) => c.id === channelId);
        const channelName = channelObj ? `#${channelObj.name}` : '';
        const roomDisplay = channelName ? `${serverOrRoomName} (${channelName})` : serverOrRoomName;

        let displayMessage = message;
        if (type === 'image') {
          displayMessage = message ? `📷 ${message}` : '📷 Enviou uma imagem';
        } else if (type === 'giphy') {
          displayMessage = '🎬 Enviou um GIF';
        } else if (type === 'file') {
          displayMessage = filename ? `📎 Arquivo: ${filename}` : '📎 Enviou um arquivo';
        }

        showNativeChatNotification({
          userName,
          roomName: roomDisplay,
          message: displayMessage,
          avatarUrl: avatarUrl || null,
          sentAt: typeof sentAt === 'number' && sentAt > 0 ? sentAt : Date.now(),
        });
      }
    });

    socket.on('message_reaction' as any, (messageId: string, emoji: string, userName: string) => {
      const cleanMy = (useAppStore.getState().myName || '').trim().toLowerCase();
      const cleanSender = (userName || '').trim().toLowerCase();
      if (!cleanMy || cleanSender !== cleanMy) {
        store.toggleMessageReaction(messageId, emoji, userName);
      }
    });

    socket.on('channel_created', (channel) => {
      store.addChannel(channel);
    });

    socket.on('channel_updated', (channel) => {
      store.updateChannel(channel.id, channel.name);
    });

    socket.on('channel_deleted', (channelId) => {
      store.removeChannel(channelId);
    });

    socket.on('user_role_updated', (data) => {
      if (data.userId === socket.id) {
        store.setMyRole(data.role);
      }
    });

    socket.on('screen_viewer_joined', (viewer) => {
      callbacksRef.current.onScreenViewerJoined?.(viewer);
    });

    socket.on('screen_viewers_updated', (data) => {
      store.setScreenViewers(data.viewers);
    });

    socket.on('music_queue_update', (queue) => {
      store.setMusicQueue(queue);
    });

    socket.on('music_skip_vote_update', (voteState) => {
      if (!voteState) return;
      useAppStore.getState().setMusicSkipVote(voteState);

      // Quando uma nova votação inicia, notifica todos os ouvintes (exceto quem iniciou)
      if (voteState.isNew && voteState.initiatedBySocketId !== socket.id) {
        const electron =
          typeof window !== 'undefined' ? (window as any).electronAPI || (window as any).electron : null;

        if (electron?.showMusicVoteNotification) {
          electron.showMusicVoteNotification({
            roomId: voteState.roomId,
            roomName: voteState.roomName,
            token: voteState.token,
            trackTitle: voteState.trackTitle,
            initiatedBy: voteState.initiatedBy,
            yesCount: voteState.yesCount,
            requiredVotes: voteState.requiredVotes,
            totalEligible: voteState.totalEligible,
          });
        } else if (typeof window !== 'undefined' && 'Notification' in window) {
          // Fallback Web: notificação do navegador quando a aba está em segundo plano
          if (document.hidden && Notification.permission === 'granted') {
            try {
              const n = new Notification(`Votação • ${voteState.roomName || 'Sala de Música'}`, {
                body: `${voteState.initiatedBy} quer pular "${voteState.trackTitle}" (${voteState.yesCount}/${voteState.requiredVotes})`,
                icon: '/logo.png',
              });
              n.onclick = () => {
                window.focus();
                n.close();
              };
            } catch {}
          }
        }

        // Se o usuário estiver navegando fora da Sala de Música, exibe toast de alerta imediato
        const stateNow = useAppStore.getState();
        if (stateNow.activeRailContext === 'home' || stateNow.room?.id !== voteState.roomId) {
          toast(`🗳️ ${voteState.initiatedBy} iniciou votação para pular "${voteState.trackTitle}"!`, {
            duration: 5000,
          });
        }
      }
    });

    socket.on('music_skip_vote_ended', (payload) => {
      const current = useAppStore.getState().musicSkipVote;
      if (!current || !payload || current.token === payload.token || current.roomId === payload.roomId) {
        useAppStore.getState().setMusicSkipVote(null);
      }
    });

    socket.on('music_floating_message', (msg) => {
      if (!msg || !msg.text) return;
      useAppStore.getState().addMusicFloatingMessage(msg);
      setTimeout(() => {
        useAppStore.getState().removeMusicFloatingMessage(msg.id);
      }, 9000);
    });

    socket.on('play_youtube', (videoId, startSeconds, token, requestedBy?, title?) => {
      const meta = store.trackMetaCache[videoId] || {};
      const finalRequestedBy = requestedBy || meta.requestedBy || null;
      const finalTitle = title || meta.title || null;

      if (finalTitle) store.setCurrentTrackTitle(finalTitle);
      store.setCurrentRequestedBy(finalRequestedBy || null);
      if (finalTitle || finalRequestedBy) {
        store.cacheTrackMeta(videoId, {
          title: finalTitle || undefined,
          requestedBy: finalRequestedBy || undefined,
        });
      }

      store.setCurrentVideoId(videoId);
      store.setMusicStartTime(Date.now() - (Math.max(0, startSeconds) * 1000));
      store.setIsPlaying(true);
      store.setActiveMediaTab('youtube');
      const electron = (window as any).electron;
      if (electron?.setActiveMediaTab) {
        electron.setActiveMediaTab('youtube');
      }
      // Somente aciona o player local se o usuário estiver dentro da call ou em uma Sala de Música ativa
      if (canListenYouTube(useAppStore.getState())) {
        callbacksRef.current.onPlayYouTube(videoId, startSeconds, token);
      }
    });

    socket.on('pause_youtube', (videoId, atSeconds, token) => {
      store.setCurrentVideoId(videoId);
      store.setMusicStartTime(Date.now() - (Math.max(0, atSeconds) * 1000));
      store.setIsPlaying(false);
      callbacksRef.current.onPauseYouTubeFromHub?.(videoId, atSeconds, token);
    });

    socket.on('stop_youtube', (token) => {
      store.setCurrentVideoId(null);
      store.setCurrentTrackTitle(null);
      store.setCurrentRequestedBy(null);
      store.setIsPlaying(false);
      callbacksRef.current.onStopYouTube(token);
      if (useAppStore.getState().isPiPActive) {
        (window as any).electron?.closePipWindow?.();
        store.setPiPActive(false);
      }
    });

    socket.on('music_pause', () => {
      store.setIsPlaying(false);
      callbacksRef.current.onPauseYouTube();
    });

    socket.on('music_resume', () => {
      store.setIsPlaying(true);
      if (canListenYouTube(useAppStore.getState())) {
        callbacksRef.current.onResumeYouTube();
      }
    });

    socket.on('music_seek' as any, (time: number) => {
      if (canListenYouTube(useAppStore.getState())) {
        callbacksRef.current.onMusicSeek?.(time);
      }
    });

    socket.on('music_ended_check', (token: number) => {
      if (canListenYouTube(useAppStore.getState()) && callbacksRef.current.onCheckMusicStillPlaying?.(token)) {
        socket.emit('music_still_playing', token);
      }
    });

    // ─── WATCH PARTY (STREAMING SYNC) ───
    //
    // IMPORTANTE: NÃO navegamos automaticamente ao receber watch_session_sync.
    // Isso evitava que a view do streaming fosse aberta sem consentimento do usuário
    // e causava race conditions quando o DRM ainda não tinha carregado.
    //
    // Fluxo correto:
    //  1. Atualizar o watchSession no store (todos recebem, mesmo quem não está em voz)
    //  2. Se o usuário está em voz E a view de streaming JÁ está aberta →
    //     navegar para o título E sincronizar posição (com delay para DRM carregar)
    //  3. Se o usuário está em voz E a view NÃO está aberta →
    //     mostrar banner no ChatPanel com botão "Assistir Junto"
    //     (o próprio usuário escolhe entrar)
    //  4. Se o usuário NÃO está em voz → apenas atualiza o store (sem ação)
    socket.on('watch_session_sync', (session) => {
      if (isListeningMusicRoom(useAppStore.getState())) {
        store.setWatchSession(null);
        return;
      }
      const prevSession = useAppStore.getState().watchSession;
      store.setWatchSession(session);
      const electron = (window as any).electron;

      if (!session || !useAppStore.getState().inVoice) return;

      // Verificar se a view de streaming já está aberta para este serviço
      const streamingSessions = useAppStore.getState().streamingSessions;
      const isViewOpen = Boolean(
        streamingSessions[session.platform] ||
        useAppStore.getState().activeStreaming?.service === session.platform
      );

      if (isViewOpen && electron) {
        const isNewTitle = Boolean(prevSession && prevSession.titleUrl !== session.titleUrl);

        // Se watch_session_sync trouxer um novo titleUrl diferente do anterior com a view aberta,
        // navega diretamente para o título
        if (isNewTitle && electron.navigateToTitle) {
          electron.navigateToTitle({
            service: session.platform,
            url: session.titleUrl,
            autoPlay: session.isPlaying,
          });
        } else if (electron.navigateStreamingView && (!prevSession || prevSession.titleUrl !== session.titleUrl)) {
          electron.navigateStreamingView(session.platform, session.titleUrl);
        }

        // Sincronizar posição após delay (DRM/carregamento de página)
        const syncDelay = isNewTitle ? 2000 : (prevSession ? 600 : 2500);
        const elapsedSinceUpdate = session.isPlaying
          ? Math.max(0, (Date.now() - session.lastUpdated) / 1000)
          : 0;
        const estimatedPosition = session.positionSeconds + elapsedSinceUpdate;

        setTimeout(() => {
          const currentSession = useAppStore.getState().watchSession;
          if (!currentSession || currentSession.platform !== session.platform) return;
          electron.syncStreamingPlayback?.({
            action: session.isPlaying ? 'play' : 'pause',
            positionSeconds: estimatedPosition + (session.isPlaying ? syncDelay / 1000 : 0),
            service: session.platform,
            autoDrift: false,
          });
        }, syncDelay);
      }
      // Caso a view não esteja aberta: o ChatPanel exibirá o banner "Assistir Junto"
      // e o usuário decidirá entrar — sem ação automática aqui
    });

    // Debounce para evitar loops de echo de seek entre participantes
    let watchActionDebounceTimer: ReturnType<typeof setTimeout> | null = null;

    socket.on('watch_session_action', (data) => {
      const electron = (window as any).electron;
      const currentSession = useAppStore.getState().watchSession;
      if (!currentSession) return;

      const updated: WatchSession = {
        ...currentSession,
        isPlaying: data.action === 'play' ? true : data.action === 'pause' ? false : currentSession.isPlaying,
        positionSeconds: typeof data.positionSeconds === 'number' ? data.positionSeconds : currentSession.positionSeconds,
        lastUpdated: data.timestamp || Date.now(),
        startedBy: data.senderId,
        startedByName: data.senderName || currentSession.startedByName,
      };
      store.setWatchSession(updated);

      // Só aplicar sincronização se a view de streaming estiver aberta
      const streamingSessions = useAppStore.getState().streamingSessions;
      const isViewOpen = Boolean(
        streamingSessions[currentSession.platform] ||
        useAppStore.getState().activeStreaming?.service === currentSession.platform
      );
      if (!isViewOpen || !electron?.syncStreamingPlayback) return;

      // Debounce reduzido para 80ms para que o play/pause/seek de qualquer membro reflita instantaneamente
      if (watchActionDebounceTimer) clearTimeout(watchActionDebounceTimer);
      watchActionDebounceTimer = setTimeout(() => {
        electron.syncStreamingPlayback?.({
          action: data.action,
          positionSeconds: data.positionSeconds,
          service: currentSession.platform,
          autoDrift: false,
        });
      }, 80);
    });

    socket.on('watch_session_heartbeat', (data) => {
      const electron = (window as any).electron;
      const currentSession = useAppStore.getState().watchSession;
      if (!currentSession) return;

      const updated: WatchSession = {
        ...currentSession,
        positionSeconds: data.positionSeconds,
        isPlaying: data.isPlaying,
        lastUpdated: data.timestamp || Date.now(),
      };
      store.setWatchSession(updated);

      // Se a view de streaming estiver aberta, enviar para alinhamento suave de drift (> 3.0s)
      const streamingSessions = useAppStore.getState().streamingSessions;
      const isViewOpen = Boolean(
        streamingSessions[currentSession.platform] ||
        useAppStore.getState().activeStreaming?.service === currentSession.platform
      );
      if (isViewOpen && electron?.syncStreamingPlayback) {
        electron.syncStreamingPlayback({
          action: data.isPlaying ? 'play' : 'pause',
          positionSeconds: data.positionSeconds,
          service: currentSession.platform,
          autoDrift: true,
        });
      }
    });

    socket.on('existing_voice_users', (userIds) => {
      callbacksRef.current.onExistingVoiceUsers(userIds);
    });

    socket.on('user_joined_voice', (userId) => {
      callbacksRef.current.onUserJoinedVoice(userId);
    });

    socket.on('user_left_voice', (userId) => {
      if (useAppStore.getState().inVoice) playLeaveSound();
      callbacksRef.current.onUserLeftVoice(userId);
    });

    socket.on('receive_offer', (senderId, offer) => {
      if ((offer as any)?.type === 'concord_system_event') {
        const sysEvent = (offer as any).event;
        const payload = (offer as any).payload;
        if (sysEvent === 'receive_friend_request') {
          handleIncomingFriendRequest(payload);
        } else if (sysEvent === 'friend_request_response') {
          handleIncomingFriendResponse(payload);
        } else if (sysEvent === 'friend_request_cancelled') {
          handleIncomingFriendCancelled(payload);
        } else if (sysEvent === 'receive_direct_message') {
          if (payload && typeof payload === 'object') {
            payload.__directSocketDelivery = true;
          }
          handleIncomingDirectMessage(payload);
        }
        return;
      }
      callbacksRef.current.onReceiveOffer(senderId, offer);
    });

    socket.on('receive_answer', (senderId, answer) => {
      callbacksRef.current.onReceiveAnswer(senderId, answer);
    });

    socket.on('receive_ice', (senderId, candidate) => {
      callbacksRef.current.onReceiveIce(senderId, candidate);
    });

    socket.on('user_started_screen_share', (userId, userName) => {
      callbacksRef.current.onScreenShareStarted?.(userId, userName);
      playScreenShareStartSound();
      store.addSystemMessage(`🖥️ ${userName} começou a compartilhar tela`);
    });

    socket.on('user_stopped_screen_share', (userId: string) => {
      callbacksRef.current.onScreenShareStopped?.(userId);
      if (useAppStore.getState().screenShareUserId === userId) {
        playScreenShareStopSound();
        store.setScreenShare(null, null);
      }
    });

    socket.on('toast_notification', (msg, type) => {
      if (isListeningMusicRoom(useAppStore.getState())) {
        const lowerMsg = String(msg || '').toLowerCase();
        // Na Sala de Música, o feedback de adição/reprodução fica no próprio item e no contador da fila,
        // sem empilhar toasts flutuantes sobre o player central.
        if (
          type !== 'error' &&
          (lowerMsg.includes('adicionou') ||
            lowerMsg.includes('à fila') ||
            lowerMsg.includes('iniciou a reprodução'))
        ) {
          return;
        }
        if (type === 'error') {
          toast.error(msg);
        } else if (type === 'success') {
          toast.success(msg);
        } else {
          toast(msg, { icon: '🎵' });
        }
        return;
      }
      store.addSystemMessage(msg);
    });

    socket.on('server_muted', () => {
      useAudioStore.getState().setServerMuted(true);
      store.addSystemMessage('Você foi silenciado por um administrador.');
    });

    socket.on('server_unmuted', () => {
      useAudioStore.getState().setServerMuted(false);
      store.addSystemMessage('Você foi desmutado por um administrador.');
    });

    socket.on('kicked_from_voice', (byName?: string) => {
      const msg = byName
        ? `Você foi desconectado da chamada por ${byName}.`
        : 'Você foi desconectado da chamada.';
      store.addSystemMessage(msg);
      callbacksRef.current.onKickedFromVoice?.();
    });

    socket.on('kicked_from_room', () => {
      store.addSystemMessage('Você foi expulso da sala por um administrador.');
      callbacksRef.current.onKickedFromRoom?.();
    });

    socket.on('client_outdated', (payload) => {
      if (!payload) return;
      useAppStore.getState().setClientOutdated(payload);
      if (typeof window !== 'undefined' && (window as any).electronAPI?.checkForUpdates) {
        (window as any).electronAPI.checkForUpdates();
      }
    });

    socket.on('server_members' as any, (members: any[]) => {
      if (members && Array.isArray(members)) {
        const currentMembers = useAppStore.getState().serverMembers;
        const memberMap = new Map<string, typeof currentMembers[0]>();
        for (const m of currentMembers) {
          const key = (m.username || '').trim().toLowerCase();
          if (key) memberMap.set(key, m);
        }
        for (const m of members) {
          const key = (m.username || '').trim().toLowerCase();
          if (!key) continue;
          const existing = memberMap.get(key);
          memberMap.set(key, {
            id: m.id || existing?.id || m.username,
            username: m.username,
            avatarUrl: m.avatarUrl || existing?.avatarUrl || null,
            isOnline: existing?.isOnline ?? false,
            inVoice: existing?.inVoice ?? false,
            role: m.role || existing?.role || 'member',
            customRole: m.customRole || existing?.customRole,
          });
        }
        store.setServerMembers(Array.from(memberMap.values()));
      }
    });

    return () => {
      if (historyBatchTimer) {
        clearTimeout(historyBatchTimer);
        historyBatchTimer = null;
      }
      if (watchActionDebounceTimer) {
        clearTimeout(watchActionDebounceTimer);
        watchActionDebounceTimer = null;
      }
      if ((window as any).__concord_socket === socket) {
        (window as any).__concord_socket = null;
      }
      socket.io.removeAllListeners();
      socket.removeAllListeners();
      clearInterval(pingInterval);
      socket.disconnect();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emit = useCallback(
    (event: keyof ClientToServerEvents, ...args: any[]) => {
      if (socketRef.current) {
        (socketRef.current.emit as any)(event, ...args);
      }
    },
    []
  );

  return {
    socket: socketRef.current,
    emit,
  };
}
