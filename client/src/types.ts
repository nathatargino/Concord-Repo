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
}

export interface ServerChannel {
  id: string;
  name: string;
  serverId?: string;
}

export interface ServerMember {
  id: string;
  userId?: string;
  user_id?: string;
  username: string;
  avatarUrl?: string | null;
  isOnline: boolean;
  inVoice: boolean;
  role?: 'owner' | 'sub_owner' | 'member' | string;
  customRole?: CustomRole | null;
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
}

export interface ChatMessage {
  id: string;
  roomId?: string;
  userName: string;
  message: string;
  timestamp: string;
  isSystem?: boolean;
  type?: 'text' | 'image' | 'giphy' | 'file' | 'system' | 'system_error';
  url?: string;
  filename?: string;
  channelId?: string;
  avatarUrl?: string | null;
  userId?: string;
  customRole?: CustomRole | null;
  sentAt?: number;
  replyTo?: {
    id?: string;
    userName: string;
    message: string;
    type?: string;
  };
  reactions?: Record<string, string[]>;
}

export interface RoomInfo {
  id: string;
  code: string;
  name?: string;
  iconUrl?: string;
  isServer?: boolean;
  isMusicRoom?: boolean;
  channels?: ServerChannel[];
  createdAt: number;
  expiresAt: number;
  userCount: number;
  adminIds: string[];
  ownerId?: string;
  subOwnerIds?: string[];
}
