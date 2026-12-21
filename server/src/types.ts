export interface CustomRole {
  name: string;
  emoji: string;
  color?: string;
  isAdmin?: boolean;
}

export interface UserInfo {
  id: string;
  persistentId?: string;
  name: string;
  avatarUrl?: string | null;
  inVoice: boolean;
  screenSharing: boolean;
  micMuted: boolean;
  callMuted: boolean;
  role?: 'owner' | 'sub_owner' | 'member';
  customRole?: CustomRole | null;
  tag?: string;
  hasAnnouncedJoin?: boolean;
}

export interface MusicItem {
  videoId: string;
  token: number;
  requestedBy?: string;
  title?: string;
}

export interface MusicSkipVoteState {
  roomId: string;
  roomName: string;
  token: number;
  trackTitle: string;
  initiatedBy: string;
  initiatedBySocketId: string;
  yesCount: number;
  noCount: number;
  totalEligible: number;
  requiredVotes: number;
  percent: number;
  expiresAt: number;
  yesVoterIds: string[];
  noVoterIds: string[];
  isNew?: boolean;
}

export interface MusicSkipVoteEndedPayload {
  roomId: string;
  token: number;
  result: 'passed' | 'passed_owner' | 'rejected' | 'expired' | 'cancelled';
  trackTitle: string;
  actorName?: string;
}

export interface MusicFloatingMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  text: string;
  isEmojiOnly: boolean;
  createdAt: number;
}

export interface WatchSession {
  roomId: string;
  platform: 'netflix' | 'prime' | 'crunchyroll';
  titleUrl: string;
  positionSeconds: number;
  isPlaying: boolean;
  lastUpdated: number;
  startedBy: string;
  startedByName?: string;
  lastActionAt?: number;
}

export interface ServerChannel {
  id: string;
  name: string;
  serverId?: string;
}

export interface RoomInfo {
  id: string;
  code: string;
  name?: string;
  iconUrl?: string;
  isServer?: boolean;
  isMusicRoom?: boolean;
  createdAt: number;
  expiresAt: number;
  userCount: number;
  adminIds: string[];
  ownerId?: string;
  subOwnerIds?: string[];
  channels?: ServerChannel[];
}

// Client → Server events
export interface ClientToServerEvents {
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
  start_watching_screen: (broadcasterId: string) => void;
  stop_watching_screen: (broadcasterId: string) => void;
  request_music: (url: string, title?: string, playNow?: boolean, clientRequestedBy?: string) => void;
  request_music_playlist: (payload: {
    urlOrPlaylistId?: string;
    tracks?: Array<{ videoId: string; title?: string }>;
    playlistTitle?: string;
    playNow?: boolean;
    shuffle?: boolean;
    clientRequestedBy?: string;
  }) => void;
  music_ended: (token: number) => void;
  music_still_playing: (token: number) => void;
  join_voice: () => void;
  leave_voice: () => void;
  send_offer: (targetId: string, offer: RTCSessionDescriptionInit) => void;
  send_answer: (targetId: string, answer: RTCSessionDescriptionInit) => void;
  send_ice: (targetId: string, candidate: RTCIceCandidateInit) => void;
  start_screen_share: () => void;
  stop_screen_share: () => void;
  music_action: (action: 'skip' | 'pause' | 'play' | 'clear') => void;
  music_seek: (time: number) => void;
  music_skip_vote: (payload: { vote: 'yes' | 'no'; roomId?: string; token?: number }) => void;
  send_music_floating_message: (payload: { text: string; roomId?: string; clientId?: string }) => void;
  remove_from_queue: (token: number) => void;
  reorder_queue: (oldIndex: number, newIndex: number) => void;
  update_media_state: (micMuted: boolean, callMuted: boolean) => void;
  admin_mute_user: (targetId: string) => void;
  admin_unmute_user: (targetId: string) => void;
  admin_kick_voice: (targetId: string) => void;
  admin_kick_room: (targetId: string) => void;
  admin_transfer_role: (targetId: string) => void;
  set_member_custom_role: (payload: {
    roomId: string;
    targetUserId: string;
    targetUsername: string;
    customRole: CustomRole | null;
  }) => void;
  destroy_empty_server: (serverId: string) => void;
  watch_session_start: (data: { platform: 'netflix' | 'prime' | 'crunchyroll'; titleUrl: string; positionSeconds?: number; isPlaying?: boolean }) => void;
  watch_session_action: (data: { action: 'play' | 'pause' | 'seek'; positionSeconds?: number }) => void;
  watch_session_end: () => void;
  watch_session_query: () => void;
  watch_session_heartbeat: (data: { platform: 'netflix' | 'prime' | 'crunchyroll'; positionSeconds: number; isPlaying: boolean; url: string }) => void;
  message_reaction: (messageId: string, emoji: string) => void;
  send_friend_request: (data: {
    id?: string;
    targetUserId?: string;
    targetName?: string;
    targetTag?: string;
    senderId: string;
    senderName: string;
    senderTag: string;
    senderAvatarUrl?: string | null;
  }) => void;
  respond_friend_request: (data: {
    targetUserId?: string;
    targetName?: string;
    action: 'accept' | 'decline';
    responderId: string;
    responderName: string;
    responderTag: string;
    responderAvatarUrl?: string | null;
  }) => void;
  cancel_friend_request: (data: {
    targetUserId?: string;
    targetName?: string;
    senderId: string;
    senderName: string;
  }) => void;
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

// Server → Client events
export interface ServerToClientEvents {
  user_list: (users: UserInfo[]) => void;
  server_members: (members: any[]) => void;
  receive_friend_request: (data: {
    id: string;
    senderId: string;
    senderName: string;
    senderTag: string;
    senderAvatarUrl?: string | null;
    timestamp: number;
  }) => void;
  friend_request_response: (data: {
    action: 'accept' | 'decline';
    responderId: string;
    responderName: string;
    responderTag: string;
    responderAvatarUrl?: string | null;
  }) => void;
  friend_request_cancelled: (data: {
    senderId: string;
    senderName: string;
  }) => void;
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
  message_reaction: (messageId: string, emoji: string, userName: string) => void;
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
    customRole?: CustomRole | null
  ) => void;
  message_history: (history: any[], roomId: string) => void;
  channel_created: (channel: ServerChannel) => void;
  channel_updated: (channel: ServerChannel) => void;
  channel_deleted: (channelId: string) => void;
  server_updated: (data: { serverId: string; name?: string; iconUrl?: string }) => void;
  user_role_updated: (data: { userId: string; role: 'owner' | 'sub_owner' | 'member' }) => void;
  member_custom_role_updated: (payload: {
    roomId: string;
    targetUserId: string;
    targetUsername: string;
    customRole: CustomRole | null;
  }) => void;
  screen_viewer_joined: (viewer: { id: string; name: string }) => void;
  screen_viewers_updated: (data: { broadcasterId: string; viewers: Array<{ id: string; name: string }> }) => void;
  play_youtube: (videoId: string, startSeconds: number, token: number, requestedBy?: string, title?: string) => void;
  pause_youtube: (videoId: string, atSeconds: number, token: number) => void;
  stop_youtube: (token: number) => void;
  music_pause: () => void;
  music_resume: () => void;
  music_seek: (time: number) => void;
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
  music_skip_vote_ended: (payload: MusicSkipVoteEndedPayload) => void;
  music_floating_message: (msg: MusicFloatingMessage) => void;
  toast_notification: (message: string, type: 'success' | 'error' | 'info') => void;
  watch_session_sync: (session: WatchSession | null) => void;
  watch_session_action: (data: { action: 'play' | 'pause' | 'seek'; positionSeconds?: number; senderId: string; senderName?: string; timestamp: number }) => void;
  watch_session_heartbeat: (data: { positionSeconds: number; isPlaying: boolean; timestamp: number; platform?: 'netflix' | 'prime' | 'crunchyroll' }) => void;
  // Room events
  room_joined: (room: RoomInfo) => void;
  room_error: (message: string) => void;
  room_info: (room: RoomInfo) => void;
  // Admin events
  server_muted: () => void;
  server_unmuted: () => void;
  kicked_from_voice: (byName?: string) => void;
  kicked_from_room: () => void;
  // Update & protocol compatibility events
  client_outdated: (payload: ClientOutdatedPayload) => void;
}

export interface ClientMeta {
  webVersion?: string;
  nativeVersion?: string;
  protocolVersion?: number;
  channel?: 'web' | 'github' | 'msstore';
}

export interface ClientOutdatedPayload {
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
}

export interface InterServerEvents {}

export interface SocketData {
  user?: UserInfo;
  roomId?: string;
  voiceRoomId?: string;
  persistentId?: string;
  userId?: string;
  clientMeta?: ClientMeta;
}
