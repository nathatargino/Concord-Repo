import React, { useState, useEffect, useRef, useCallback } from 'react';
import EmojiPicker, { Theme as EmojiTheme } from 'emoji-picker-react';
import { useAppStore, isActiveMusicRoomState } from '../stores/useAppStore';
import { useAudioStore } from '../stores/useAudioStore';
import {
  searchYouTube,
  searchYouTubePlaylists,
  fetchYouTubePlaylist,
  extractPlaylistId,
  type YouTubeSearchResult,
  type YouTubePlaylistResult,
  type YouTubePlaylistSearchResult,
} from '../services/youtubeSearch';
import { formatRoomTimeRemaining, getOrCreatePersistentId } from '../lib/supabase';
import styles from './MusicRoomView.module.css';

interface MusicRoomViewProps {
  onRequestMusic: (url: string, title?: string, playNow?: boolean, requesterName?: string) => void;
  onRequestPlaylist: (payload: {
    urlOrPlaylistId?: string;
    tracks?: Array<{ videoId: string; title?: string }>;
    playlistTitle?: string;
    playNow?: boolean;
    shuffle?: boolean;
    clientRequestedBy?: string;
  }) => void;
  onMusicAction: (action: 'skip' | 'pause' | 'play' | 'clear') => void;
  onMusicSkipVote?: (vote: 'yes' | 'no', roomId?: string, token?: number) => void;
  onSendFloatingMessage?: (text: string, clientId?: string) => void;
  onMusicSeek: (time: number) => void;
  onRemoveFromQueue: (token: number) => void;
  onReorderQueue: (oldIndex: number, newIndex: number) => void;
  getYtCurrentTime: () => number;
  getYtDuration: () => number;
  onSetQuality: (quality: string) => void;
  getYtAvailableQualities: () => string[];
  getYtQuality: () => string;
  onUnlockAudio: () => void;
}

const QUICK_EMOJIS = ['🔥', '❤️', '🎵', '😂', '👏', '🤩'];

function getFloatingLaneStyle(id: string): React.CSSProperties {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0;
  }
  const lanes = [6, 20, 36, 52, 12, 28, 44, 58];
  const leftPct = lanes[Math.abs(hash) % lanes.length];
  return { left: `${leftPct}%` };
}

function extractVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const patterns = [
    /(?:v=)([a-zA-Z0-9_-]{11})/,
    /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    /(?:embed\/)([a-zA-Z0-9_-]{11})/,
    /(?:shorts\/)([a-zA-Z0-9_-]{11})/,
    /(?:live\/)([a-zA-Z0-9_-]{11})/,
    /(?:v\/)([a-zA-Z0-9_-]{11})/,
  ];
  for (const p of patterns) {
    const match = trimmed.match(p);
    if (match) return match[1];
  }
  return null;
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '0:00';
  const total = Math.floor(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const QUALITY_LABELS: Record<string, string> = {
  auto: 'Automático',
  highres: '4K+',
  hd2880: '2880p',
  hd2160: '2160p (4K)',
  hd1440: '1440p',
  hd1080: '1080p HD',
  hd720: '720p HD',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
};

export const MusicRoomView: React.FC<MusicRoomViewProps> = ({
  onRequestMusic,
  onRequestPlaylist,
  onMusicAction,
  onMusicSkipVote,
  onSendFloatingMessage,
  onMusicSeek,
  onRemoveFromQueue,
  onReorderQueue,
  getYtCurrentTime,
  getYtDuration,
  onSetQuality,
  getYtAvailableQualities,
  getYtQuality,
  onUnlockAudio,
}) => {
  const {
    room,
    users,
    myName,
    myAvatarUrl,
    musicQueue,
    currentVideoId,
    currentTrackTitle,
    currentRequestedBy,
    trackMetaCache,
    cacheTrackMeta,
    isPlaying,
    isBuffering,
    musicStartTime,
    ytAvailableQualities,
    musicSkipVote,
    musicFloatingMessages,
    addMusicFloatingMessage,
    removeMusicFloatingMessage,
  } = useAppStore();

  const { ytVol, setYtVol } = useAudioStore();

  const [viewMode, setViewMode] = useState<'cover' | 'video'>('cover');
  const [rightTab, setRightTab] = useState<'queue' | 'search'>('queue');

  // Search panel state
  const [searchType, setSearchType] = useState<'videos' | 'playlists'>('videos');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<YouTubeSearchResult[]>([]);
  const [playlistSearchResults, setPlaylistSearchResults] = useState<YouTubePlaylistSearchResult[]>([]);
  const [resolvedPlaylist, setResolvedPlaylist] = useState<YouTubePlaylistResult | null>(null);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [loadingPlaylistId, setLoadingPlaylistId] = useState<string | null>(null);
  const [playlistAddedFeedbackId, setPlaylistAddedFeedbackId] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [addedFeedbackIds, setAddedFeedbackIds] = useState<Set<string>>(new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  // Playback progress & volume
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isDraggingSeek, setIsDraggingSeek] = useState(false);
  const [seekValue, setSeekValue] = useState(0);
  const seekLockRef = useRef<number>(0);
  const lastNonZeroVolRef = useRef<number>(ytVol > 0 ? ytVol : 75);

  // Drag & drop queue reorder
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // Quality selector & Fullscreen
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [selectedQuality, setSelectedQuality] = useState<string>(() => getYtQuality() || 'auto');
  const stageRef = useRef<HTMLDivElement>(null);

  // Resolved track title fallback (keyed by videoId to avoid synchronous state reset)
  const [fetchedTitleEntry, setFetchedTitleEntry] = useState<{ videoId: string; title: string } | null>(null);

  // Floating chat / emoji composer state
  const [floatingInput, setFloatingInput] = useState('');
  const [showFloatingEmojiPicker, setShowFloatingEmojiPicker] = useState(false);
  const emojiPickerRef = useRef<HTMLDivElement>(null);

  // Vote-skip live countdown (updates every 500ms while a vote is active)
  const [voteClockMs, setVoteClockMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!musicSkipVote) return;
    setVoteClockMs(Date.now());
    const id = setInterval(() => setVoteClockMs(Date.now()), 500);
    return () => clearInterval(id);
  }, [musicSkipVote]);

  // Close floating emoji picker on outside click
  useEffect(() => {
    if (!showFloatingEmojiPicker) return;
    const handleOutside = (e: MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowFloatingEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showFloatingEmojiPicker]);

  const handleDispatchFloatingMessage = useCallback(
    (rawText: string) => {
      const text = rawText.trim().slice(0, 100);
      if (!text || !onSendFloatingMessage) return;
      onUnlockAudio();

      const now = Date.now();
      const clientId = `opt-fl-${now}-${Math.random().toString(36).slice(2, 7)}`;
      const stripped = text.replace(/\s+/g, '');
      const hasAlphaNum = /[a-zA-Z0-9\u00C0-\u024F]/.test(stripped);
      const isEmojiOnly = !hasAlphaNum && Array.from(stripped).length <= 8;

      // Feedback otimista instantâneo na tela
      addMusicFloatingMessage({
        id: clientId,
        roomId: room?.id || '',
        senderId: (window as any).__concord_socket?.id || 'me',
        senderName: myName || 'Você',
        senderAvatarUrl: myAvatarUrl || null,
        text,
        isEmojiOnly,
        createdAt: now,
      });
      setTimeout(() => {
        removeMusicFloatingMessage(clientId);
      }, 9000);

      onSendFloatingMessage(text, clientId);
    },
    [onSendFloatingMessage, onUnlockAudio, addMusicFloatingMessage, removeMusicFloatingMessage, room?.id, myName, myAvatarUrl]
  );

  const handleFloatingFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!floatingInput.trim()) return;
    handleDispatchFloatingMessage(floatingInput);
    setFloatingInput('');
    setShowFloatingEmojiPicker(false);
  };

  // Live 14h countdown timestamp
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (ytVol > 0) {
      lastNonZeroVolRef.current = ytVol;
    }
  }, [ytVol]);

  // Fetch title from noembed if missing
  useEffect(() => {
    if (!currentVideoId) return;
    const cached = trackMetaCache[currentVideoId]?.title;
    if (currentTrackTitle || cached) return;
    let cancelled = false;
    fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${currentVideoId}`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.title) {
          setFetchedTitleEntry({ videoId: currentVideoId, title: d.title });
          cacheTrackMeta(currentVideoId, { title: d.title });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentVideoId, currentTrackTitle, trackMetaCache, cacheTrackMeta]);

  // Sync current time / duration from YouTube player
  useEffect(() => {
    if (!currentVideoId) return;
    const interval = setInterval(() => {
      if (!isActiveMusicRoomState(useAppStore.getState())) return;
      if (isDraggingSeek || Date.now() < seekLockRef.current) return;
      const ytCur = getYtCurrentTime();
      const ytDur = getYtDuration();
      if (ytDur > 0) {
        setDuration(ytDur);
      }
      if (ytCur > 0) {
        setCurrentTime(ytCur);
      } else if (isPlaying && musicStartTime) {
        const estimated = Math.max(0, (Date.now() - musicStartTime) / 1000);
        setCurrentTime(ytDur > 0 ? Math.min(estimated, ytDur) : estimated);
      }
    }, 300);
    return () => clearInterval(interval);
  }, [currentVideoId, isPlaying, musicStartTime, isDraggingSeek, getYtCurrentTime, getYtDuration]);

  // Cleanup search timers on unmount
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      if (searchAbortRef.current) searchAbortRef.current.abort();
    };
  }, []);

  const executeSearch = useCallback(
    async (text: string, modeOverride?: 'videos' | 'playlists') => {
      const q = text.trim();
      const activeMode = modeOverride ?? searchType;

      if (!q) {
        if (searchAbortRef.current) searchAbortRef.current.abort();
        setSearchResults([]);
        setPlaylistSearchResults([]);
        setResolvedPlaylist(null);
        setPlaylistError(null);
        setIsSearching(false);
        setHasSearched(false);
        return;
      }

      if (searchAbortRef.current) searchAbortRef.current.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setIsSearching(true);
      setHasSearched(true);
      setPlaylistError(null);

      try {
        // Detecta automaticamente links de playlist do YouTube / YouTube Music em qualquer aba
        const detectedPlaylistId = extractPlaylistId(q);
        if (detectedPlaylistId) {
          setSearchResults([]);
          setPlaylistSearchResults([]);
          const pl = await fetchYouTubePlaylist(q, controller.signal);
          setResolvedPlaylist(pl);
          return;
        }

        setResolvedPlaylist(null);

        if (activeMode === 'playlists') {
          setSearchResults([]);
          const pls = await searchYouTubePlaylists(q, controller.signal);
          setPlaylistSearchResults(pls);
        } else {
          setPlaylistSearchResults([]);
          const items = await searchYouTube(q, undefined, controller.signal);
          setSearchResults(items);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.error('[MusicRoom] YouTube search/playlist error:', err);
          if (extractPlaylistId(q)) {
            setResolvedPlaylist(null);
            setPlaylistError(
              err?.message ||
                'Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.'
            );
          } else {
            setSearchResults([]);
            setPlaylistSearchResults([]);
          }
        }
      } finally {
        if (searchAbortRef.current === controller) {
          setIsSearching(false);
        }
      }
    },
    [searchType]
  );

  const handleSearchInputChange = (val: string) => {
    setSearchQuery(val);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (!val.trim()) {
      setSearchResults([]);
      setPlaylistSearchResults([]);
      setResolvedPlaylist(null);
      setPlaylistError(null);
      setIsSearching(false);
      setHasSearched(false);
      return;
    }
    // Se o usuário colou um link de playlist, resolve mais rápido
    const delay = extractPlaylistId(val) ? 180 : 420;
    searchDebounceRef.current = setTimeout(() => {
      executeSearch(val);
    }, delay);
  };

  const handleSwitchSearchType = (nextType: 'videos' | 'playlists') => {
    if (nextType === searchType) return;
    setSearchType(nextType);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    const trimmed = searchQuery.trim();
    if (trimmed && !extractPlaylistId(trimmed)) {
      executeSearch(trimmed, nextType);
    } else if (!trimmed) {
      setSearchResults([]);
      setPlaylistSearchResults([]);
      setResolvedPlaylist(null);
      setPlaylistError(null);
      setHasSearched(false);
    }
  };

  const handleOpenPlaylistPreview = useCallback(async (playlistId: string) => {
    if (searchAbortRef.current) searchAbortRef.current.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setIsSearching(true);
    setPlaylistError(null);
    try {
      const pl = await fetchYouTubePlaylist(playlistId, controller.signal);
      setResolvedPlaylist(pl);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setPlaylistError(
          err?.message ||
            'Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.'
        );
      }
    } finally {
      if (searchAbortRef.current === controller) {
        setIsSearching(false);
      }
    }
  }, []);

  const handleAddPlaylistTracks = useCallback(
    (playlist: YouTubePlaylistResult, playNow = false, shuffle = false) => {
      if (!playlist.tracks.length) return;
      onUnlockAudio();
      const requester = myName || 'Ouvinte';

      for (const track of playlist.tracks) {
        cacheTrackMeta(track.videoId, { title: track.title, requestedBy: requester });
      }
      if (!shuffle && (playNow || !currentVideoId || !isPlaying)) {
        const first = playlist.tracks[0];
        useAppStore.getState().setCurrentRequestedBy(requester);
        if (first?.title) useAppStore.getState().setCurrentTrackTitle(first.title);
      }

      onRequestPlaylist({
        tracks: playlist.tracks.map((t) => ({ videoId: t.videoId, title: t.title })),
        playlistTitle: playlist.title,
        playNow,
        shuffle,
        clientRequestedBy: requester,
      });

      setPlaylistAddedFeedbackId(playlist.playlistId);
      setTimeout(() => {
        setPlaylistAddedFeedbackId((prev) => (prev === playlist.playlistId ? null : prev));
      }, 2600);
    },
    [onUnlockAudio, myName, cacheTrackMeta, currentVideoId, isPlaying, onRequestPlaylist]
  );

  const handleQuickAddPlaylistById = useCallback(
    async (pl: YouTubePlaylistSearchResult, playNow = false) => {
      onUnlockAudio();
      setLoadingPlaylistId(pl.playlistId);
      setPlaylistError(null);
      try {
        const resolved = await fetchYouTubePlaylist(pl.playlistId);
        handleAddPlaylistTracks(resolved, playNow, false);
      } catch (err: any) {
        setPlaylistError(
          err?.message ||
            'Não foi possível carregar essa playlist. Verifique se ela é pública ou não listada.'
        );
      } finally {
        setLoadingPlaylistId((prev) => (prev === pl.playlistId ? null : prev));
      }
    },
    [onUnlockAudio, handleAddPlaylistTracks]
  );

  const handleAddTrack = useCallback(
    (urlOrId: string, title?: string, playNow = false) => {
      onUnlockAudio();
      const vId = extractVideoId(urlOrId);
      const requester = myName || 'Ouvinte';
      if (vId) {
        cacheTrackMeta(vId, { title, requestedBy: requester });
        if (playNow || !currentVideoId || !isPlaying) {
          useAppStore.getState().setCurrentRequestedBy(requester);
          if (title) useAppStore.getState().setCurrentTrackTitle(title);
        }
        setAddedFeedbackIds((prev) => {
          const next = new Set(prev);
          next.add(vId);
          return next;
        });
        setTimeout(() => {
          setAddedFeedbackIds((prev) => {
            const next = new Set(prev);
            next.delete(vId);
            return next;
          });
        }, 2000);
      }
      const normalizedUrl = vId ? `https://www.youtube.com/watch?v=${vId}` : urlOrId.trim();
      onRequestMusic(normalizedUrl, title, playNow, requester);
    },
    [onUnlockAudio, myName, cacheTrackMeta, currentVideoId, isPlaying, onRequestMusic]
  );

  // Atalho de teclado Ctrl+K / Cmd+K para abrir e focar a busca de músicas rapidamente
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isActiveMusicRoomState(useAppStore.getState())) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setRightTab('search');
        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 40);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleToggleMute = () => {
    onUnlockAudio();
    if (ytVol > 0) {
      lastNonZeroVolRef.current = ytVol;
      setYtVol(0);
    } else {
      setYtVol(lastNonZeroVolRef.current > 0 ? lastNonZeroVolRef.current : 75);
    }
  };

  const handleToggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  const openSearchTabAndFocus = (mode?: 'videos' | 'playlists') => {
    if (mode) setSearchType(mode);
    setRightTab('search');
    setTimeout(() => searchInputRef.current?.focus(), 60);
  };

  const cachedMeta = currentVideoId ? trackMetaCache[currentVideoId] : null;
  const fetchedTitle =
    currentVideoId && fetchedTitleEntry?.videoId === currentVideoId
      ? fetchedTitleEntry.title
      : null;
  const activeTitle =
    currentTrackTitle ||
    fetchedTitle ||
    cachedMeta?.title ||
    (currentVideoId ? 'Música do YouTube' : null);
  const activeRequestedBy = currentRequestedBy || cachedMeta?.requestedBy || null;
  const expiresAt =
    room?.expiresAt && Number.isFinite(room.expiresAt)
      ? room.expiresAt
      : (room?.createdAt || nowMs) + 14 * 60 * 60 * 1000;
  const remainingLabel = formatRoomTimeRemaining(expiresAt).replace(/\s*restantes$/i, '');

  const qualities = ytAvailableQualities.length > 0 ? ytAvailableQualities : getYtAvailableQualities();
  const effectiveDuration = currentVideoId ? duration : 0;
  const effectiveCurrentTime = currentVideoId ? currentTime : 0;
  const displayTime = isDraggingSeek ? seekValue : effectiveCurrentTime;
  const progressPct = effectiveDuration > 0 ? Math.min(100, Math.max(0, (displayTime / effectiveDuration) * 100)) : 0;

  // Identidade para estado do voto e permissão de dono da Sala de Música
  const mySocketId = typeof window !== 'undefined' ? (window as any).__concord_socket?.id || '' : '';
  const myPersistentId = getOrCreatePersistentId();
  const myUserId = typeof window !== 'undefined' ? localStorage.getItem('concord_user_id') || '' : '';
  const amRoomOwner = Boolean(
    room &&
      ((room.adminIds || []).includes(mySocketId) ||
        (room.ownerId &&
          (room.ownerId === mySocketId || room.ownerId === myPersistentId || (myUserId && room.ownerId === myUserId))))
  );
  const activeSkipVote =
    musicSkipVote && (!room?.id || musicSkipVote.roomId === room.id) ? musicSkipVote : null;
  const mySkipVoteChoice: 'yes' | 'no' | null = activeSkipVote
    ? activeSkipVote.yesVoterIds.some(
        (id) => id && (id === mySocketId || id === myPersistentId || (myUserId && id === myUserId))
      )
      ? 'yes'
      : activeSkipVote.noVoterIds.some(
            (id) => id && (id === mySocketId || id === myPersistentId || (myUserId && id === myUserId))
          )
        ? 'no'
        : null
    : null;
  const skipVoteSecondsLeft = activeSkipVote
    ? Math.max(0, Math.ceil((activeSkipVote.expiresAt - voteClockMs) / 1000))
    : 0;
  const skipVoteBarPct = activeSkipVote
    ? Math.min(100, Math.round((activeSkipVote.yesCount / Math.max(1, activeSkipVote.requiredVotes)) * 100))
    : 0;
  const isLightTheme =
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light';

  return (
    <div className={styles.container} onPointerDown={onUnlockAudio}>
      {/* ── TOP BAR ── */}
      <header className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <h1 className={styles.roomTitle} title={room?.name || 'Sala de Música'}>
            {room?.name || 'Sala de Música'}
          </h1>
          <span className={styles.timerChip} title="Duração temporária de 14 horas">
            <i className="fa-regular fa-hourglass-half" />
            <span>{remainingLabel}</span>
          </span>
        </div>

        <div className={styles.topBarRight}>
          <span className={styles.listenersPill} title="Pessoas ouvindo sincronizadas nesta sala">
            <i className="fa-solid fa-headphones" />
            <span>
              {Math.max(1, users.length)} {Math.max(1, users.length) === 1 ? 'ouvinte' : 'ouvintes'}
            </span>
          </span>
        </div>
      </header>

      {/* ── MAIN WORKSPACE ── */}
      <div className={styles.workspace}>
        {/* LEFT COLUMN: STAGE + PLAYER DOCK */}
        <section className={styles.stageColumn}>
          <div ref={stageRef} className={styles.stageArea}>
            {/* Dynamic blurred backdrop */}
            {currentVideoId && (
              <>
                <img
                  src={`https://i.ytimg.com/vi/${currentVideoId}/hqdefault.jpg`}
                  alt=""
                  className={styles.backdropImg}
                />
                <div className={styles.backdropVignette} />
              </>
            )}

            {/* Floating Mode Controls */}
            {currentVideoId && (
              <div className={styles.stageControlsBar}>
                <div className={styles.stageControlsGroup}>
                  <div className={styles.modeToggleGroup} role="tablist" aria-label="Modo de visualização">
                    <button
                      type="button"
                      className={`${styles.modeToggleBtn} ${viewMode === 'cover' ? styles.modeToggleBtnActive : ''}`}
                      onClick={() => setViewMode('cover')}
                    >
                      <i className="fa-solid fa-compact-disc" />
                      <span>Capa</span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.modeToggleBtn} ${viewMode === 'video' ? styles.modeToggleBtnActive : ''}`}
                      onClick={() => setViewMode('video')}
                    >
                      <i className="fa-brands fa-youtube" />
                      <span>Vídeo</span>
                    </button>
                  </div>
                </div>

                {viewMode === 'video' && (
                  <div className={styles.stageControlsGroup}>
                    <div className={styles.qualityWrapper}>
                      <button
                        type="button"
                        className={styles.stageIconBtn}
                        onClick={() => setShowQualityMenu((v) => !v)}
                        title="Qualidade do vídeo"
                      >
                        <i className="fa-solid fa-sliders" />
                        <span>{QUALITY_LABELS[selectedQuality] || selectedQuality}</span>
                      </button>
                      {showQualityMenu && (
                        <div className={styles.qualityMenu}>
                          {qualities.map((q) => (
                            <button
                              key={q}
                              type="button"
                              className={`${styles.qualityItem} ${selectedQuality === q ? styles.qualityItemActive : ''}`}
                              onClick={() => {
                                setSelectedQuality(q);
                                onSetQuality(q);
                                setShowQualityMenu(false);
                              }}
                            >
                              <span>{QUALITY_LABELS[q] || q}</span>
                              {selectedQuality === q && <i className="fa-solid fa-check" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={styles.stageIconBtn}
                      onClick={handleToggleFullscreen}
                      title="Alternar tela cheia"
                    >
                      <i className="fa-solid fa-expand" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Global YouTube IFrame Host — ALWAYS mounted without display:none */}
            <div
              className={styles.ytHostLayer}
              style={{
                opacity: currentVideoId && viewMode === 'video' ? 1 : 0,
                pointerEvents: currentVideoId && viewMode === 'video' ? 'auto' : 'none',
                zIndex: currentVideoId && viewMode === 'video' ? 4 : 0,
              }}
            >
              <div id="yt-host" className={styles.ytHostInner} />
            </div>

            {/* Cover / Music Showcase Mode */}
            {currentVideoId && viewMode === 'cover' && (
              <div className={styles.artworkShowcase}>
                <div className={styles.vinylStage}>
                  <div
                    className={`${styles.vinylDisc} ${isPlaying && !isBuffering ? styles.vinylDiscSpinning : ''}`}
                  />
                  <div className={styles.coverFrame}>
                    <img
                      src={`https://i.ytimg.com/vi/${currentVideoId}/hqdefault.jpg`}
                      alt={activeTitle || 'Capa da música'}
                      className={styles.coverImg}
                    />
                  </div>
                </div>

                <div className={styles.statusPill}>
                  <div className={styles.equalizer}>
                    <span className={`${styles.eqBar} ${isPlaying && !isBuffering ? styles.eqBarActive : ''}`} />
                    <span className={`${styles.eqBar} ${isPlaying && !isBuffering ? styles.eqBarActive : ''}`} />
                    <span className={`${styles.eqBar} ${isPlaying && !isBuffering ? styles.eqBarActive : ''}`} />
                    <span className={`${styles.eqBar} ${isPlaying && !isBuffering ? styles.eqBarActive : ''}`} />
                  </div>
                  <span>
                    {isBuffering ? 'Carregando...' : isPlaying ? 'Tocando Agora' : 'Pausada'}
                  </span>
                </div>

                <h2 className={styles.nowPlayingTitle}>{activeTitle}</h2>

                {activeRequestedBy && (
                  <div className={styles.nowPlayingMeta}>
                    <i className="fa-solid fa-user-music" />
                    <span>
                      Adicionada por <strong>{activeRequestedBy}</strong>
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Vote-Skip Interactive Card */}
            {activeSkipVote && (
              <div className={styles.skipVoteCard} role="region" aria-label="Votação para pular música">
                <div className={styles.skipVoteHeader}>
                  <div className={styles.skipVoteTitleRow}>
                    <span className={styles.skipVoteBadge}>
                      <i className="fa-solid fa-forward-step" />
                      <span>Votação para Pular</span>
                    </span>
                    <span className={styles.skipVoteTimer}>
                      <i className="fa-regular fa-clock" />
                      <span>{skipVoteSecondsLeft}s</span>
                    </span>
                  </div>
                  <p className={styles.skipVoteDesc}>
                    <strong>{activeSkipVote.initiatedBy}</strong> pediu para pular{' '}
                    <span className={styles.skipVoteTrack}>"{activeSkipVote.trackTitle}"</span>
                  </p>
                </div>

                <div className={styles.skipVoteProgressWrap}>
                  <div className={styles.skipVoteProgressBar}>
                    <div
                      className={styles.skipVoteProgressFill}
                      style={{ width: `${skipVoteBarPct}%` }}
                    />
                  </div>
                  <div className={styles.skipVoteMeta}>
                    <span>
                      Sim: <strong>{activeSkipVote.yesCount}</strong>/{activeSkipVote.requiredVotes} ({activeSkipVote.percent}%)
                      {activeSkipVote.noCount > 0 ? ` • Não: ${activeSkipVote.noCount}` : ''}
                    </span>
                    <span>{amRoomOwner ? '👑 Seu "Sim" pula na hora' : 'Meta: ≥30% ou dono'}</span>
                  </div>
                </div>

                <div className={styles.skipVoteActions}>
                  <button
                    type="button"
                    className={`${styles.skipVoteBtn} ${styles.skipVoteYesBtn} ${mySkipVoteChoice === 'yes' ? styles.skipVoteBtnSelected : ''}`}
                    onClick={() => onMusicSkipVote?.('yes', activeSkipVote.roomId, activeSkipVote.token)}
                  >
                    <i className="fa-solid fa-check" />
                    <span>{mySkipVoteChoice === 'yes' ? 'Votou Sim' : amRoomOwner ? 'Sim (Pular agora)' : 'Sim, pular'}</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.skipVoteBtn} ${styles.skipVoteNoBtn} ${mySkipVoteChoice === 'no' ? styles.skipVoteBtnSelected : ''}`}
                    onClick={() => onMusicSkipVote?.('no', activeSkipVote.roomId, activeSkipVote.token)}
                  >
                    <i className="fa-solid fa-xmark" />
                    <span>{mySkipVoteChoice === 'no' ? 'Votou Não' : 'Não'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Floating Short Chat Messages & Emojis Overlay */}
            <div className={styles.floatingMessagesLayer} aria-live="polite">
              {musicFloatingMessages
                .filter((m) => !room?.id || !m.roomId || m.roomId === room.id)
                .map((msg) => (
                  <div
                    key={msg.id}
                    className={`${styles.floatingBubble} ${msg.isEmojiOnly ? styles.floatingBubbleEmoji : ''}`}
                    style={getFloatingLaneStyle(msg.id)}
                  >
                    <div className={styles.floatingAvatar}>
                      {msg.senderAvatarUrl ? (
                        <img src={msg.senderAvatarUrl} alt={msg.senderName} className={styles.floatingAvatarImg} />
                      ) : (
                        <span className={styles.floatingAvatarFallback}>
                          {(msg.senderName || '?').charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className={styles.floatingContent}>
                      <span className={styles.floatingAuthor}>{msg.senderName}</span>
                      <span className={msg.isEmojiOnly ? styles.floatingEmojiText : styles.floatingText}>
                        {msg.text}
                      </span>
                    </div>
                  </div>
                ))}
            </div>

            {/* Empty State when no track is playing */}
            {!currentVideoId && (
              <div className={styles.emptyStage}>
                <div className={styles.emptyStageIcon}>
                  <i className="fa-solid fa-record-vinyl" />
                </div>
                <h2 className={styles.emptyStageTitle}>A pista está pronta para tocar</h2>
                <p className={styles.emptyStageDesc}>
                  Pesquise músicas ou importe playlists do YouTube ao lado (ou pressione Ctrl+K) para ouvir em sincronia com todos na sala, sem distrações de call ou chat.
                </p>
                <div className={styles.emptyStageActions}>
                  <button
                    type="button"
                    className={styles.emptyStageCta}
                    onClick={() => openSearchTabAndFocus('videos')}
                  >
                    <i className="fa-brands fa-youtube" />
                    <span>Buscar Músicas</span>
                  </button>
                  <button
                    type="button"
                    className={styles.emptyStageSecondaryCta}
                    onClick={() => openSearchTabAndFocus('playlists')}
                  >
                    <i className="fa-solid fa-list-ul" />
                    <span>Importar Playlist</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* FLOATING MESSAGES & QUICK EMOJIS COMPOSER BAR */}
          <div className={styles.floatingComposerBar}>
            <div className={styles.quickEmojiRow}>
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className={styles.quickEmojiBtn}
                  onClick={() => handleDispatchFloatingMessage(emoji)}
                  title={`Enviar reação ${emoji} flutuante`}
                >
                  {emoji}
                </button>
              ))}
              <div className={styles.emojiPickerWrap} ref={emojiPickerRef}>
                <button
                  type="button"
                  className={`${styles.quickEmojiBtn} ${styles.emojiPickerToggleBtn} ${showFloatingEmojiPicker ? styles.emojiPickerToggleActive : ''}`}
                  onClick={() => setShowFloatingEmojiPicker((v) => !v)}
                  title="Mais emojis"
                  aria-label="Abrir seletor de emojis"
                >
                  <i className="fa-regular fa-face-smile" />
                </button>
                {showFloatingEmojiPicker && (
                  <div className={styles.floatingEmojiPopover}>
                    <EmojiPicker
                      theme={isLightTheme ? EmojiTheme.LIGHT : EmojiTheme.DARK}
                      width={310}
                      height={360}
                      searchPlaceHolder="Buscar emoji..."
                      previewConfig={{ showPreview: false }}
                      onEmojiClick={(emojiData) => {
                        if (floatingInput.trim()) {
                          setFloatingInput((prev) => `${prev}${emojiData.emoji}`.slice(0, 100));
                        } else {
                          handleDispatchFloatingMessage(emojiData.emoji);
                          setShowFloatingEmojiPicker(false);
                        }
                      }}
                    />
                  </div>
                )}
              </div>
            </div>

            <form className={styles.floatingForm} onSubmit={handleFloatingFormSubmit}>
              <input
                type="text"
                value={floatingInput}
                onChange={(e) => setFloatingInput(e.target.value.slice(0, 100))}
                maxLength={100}
                placeholder="Mensagem curta flutuante..."
                className={styles.floatingInput}
                aria-label="Mensagem flutuante"
              />
              <button
                type="submit"
                className={styles.floatingSendBtn}
                disabled={!floatingInput.trim()}
                title="Enviar mensagem flutuante"
              >
                <i className="fa-solid fa-paper-plane" />
              </button>
            </form>
          </div>

          {/* BOTTOM PLAYER DOCK */}
          <div className={styles.playerDock}>
            {/* Progress / Seek Bar */}
            <div className={styles.progressRow}>
              <span className={styles.timeLabel}>{formatTime(displayTime)}</span>
              <div className={styles.seekWrapper}>
                <div className={styles.seekTrack}>
                  <div className={styles.seekFill} style={{ width: `${progressPct}%` }} />
                </div>
                <input
                  type="range"
                  min={0}
                  max={effectiveDuration > 0 ? effectiveDuration : 100}
                  step={0.5}
                  value={Math.min(displayTime, effectiveDuration > 0 ? effectiveDuration : 100)}
                  disabled={!currentVideoId}
                  className={styles.seekInput}
                  onMouseDown={() => {
                    setIsDraggingSeek(true);
                    setSeekValue(effectiveCurrentTime);
                  }}
                  onTouchStart={() => {
                    setIsDraggingSeek(true);
                    setSeekValue(effectiveCurrentTime);
                  }}
                  onChange={(e) => setSeekValue(parseFloat(e.target.value))}
                  onMouseUp={(e) => {
                    setIsDraggingSeek(false);
                    const target = parseFloat((e.target as HTMLInputElement).value);
                    seekLockRef.current = Date.now() + 900;
                    setCurrentTime(target);
                    onMusicSeek(target);
                  }}
                  onTouchEnd={(e) => {
                    setIsDraggingSeek(false);
                    const target = parseFloat((e.target as HTMLInputElement).value);
                    seekLockRef.current = Date.now() + 900;
                    setCurrentTime(target);
                    onMusicSeek(target);
                  }}
                />
              </div>
              <span className={styles.timeLabel}>{formatTime(effectiveDuration)}</span>
            </div>

            {/* Controls Row */}
            <div className={styles.controlsRow}>
              <div className={styles.dockTrackMini}>
                {currentVideoId ? (
                  <>
                    <img
                      src={`https://i.ytimg.com/vi/${currentVideoId}/default.jpg`}
                      alt=""
                      className={styles.dockMiniThumb}
                    />
                    <div className={styles.dockMiniInfo}>
                      <span className={styles.dockMiniTitle} title={activeTitle || undefined}>
                        {activeTitle}
                      </span>
                      <span className={styles.dockMiniSub}>
                        {activeRequestedBy ? `por ${activeRequestedBy}` : 'YouTube Sincronizado'}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className={styles.dockMiniInfo}>
                    <span className={styles.dockMiniTitle}>Nenhuma música ativa</span>
                    <span className={styles.dockMiniSub}>Aguardando faixa do YouTube</span>
                  </div>
                )}
              </div>

              <div className={styles.transportButtons}>
                <button
                  type="button"
                  className={styles.transportBtn}
                  onClick={() => {
                    seekLockRef.current = Date.now() + 900;
                    setCurrentTime(0);
                    onMusicSeek(0);
                  }}
                  disabled={!currentVideoId}
                  title="Reiniciar música"
                >
                  <i className="fa-solid fa-backward-step" />
                </button>

                <button
                  type="button"
                  className={styles.playPauseBtn}
                  onClick={() => {
                    onUnlockAudio();
                    onMusicAction(isPlaying ? 'pause' : 'play');
                  }}
                  disabled={!currentVideoId}
                  title={isPlaying ? 'Pausar para todos' : 'Retomar para todos'}
                >
                  <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'}`} />
                </button>

                <button
                  type="button"
                  className={`${styles.transportBtn} ${activeSkipVote ? styles.transportBtnVoting : ''}`}
                  onClick={() => onMusicAction('skip')}
                  disabled={!currentVideoId}
                  title={
                    amRoomOwner
                      ? musicQueue[0]?.title
                        ? `Pular agora para: ${musicQueue[0].title}`
                        : 'Pular faixa atual (Dono da sala)'
                      : activeSkipVote
                        ? `Votar para pular (${activeSkipVote.yesCount}/${activeSkipVote.requiredVotes})`
                        : 'Iniciar votação para pular música (30% ou dono)'
                  }
                >
                  <i className="fa-solid fa-forward-step" />
                </button>

                <button
                  type="button"
                  className={`${styles.transportBtn} ${styles.transportBtnDanger}`}
                  onClick={() => onMusicAction('clear')}
                  disabled={!currentVideoId && musicQueue.length === 0}
                  title="Parar reprodução e limpar fila"
                >
                  <i className="fa-solid fa-stop" />
                </button>
              </div>

              <div className={styles.volumeSection}>
                <button
                  type="button"
                  className={styles.volumeMuteBtn}
                  onClick={handleToggleMute}
                  title={ytVol === 0 ? 'Ativar som da música' : 'Silenciar música localmente'}
                >
                  <i
                    className={`fa-solid ${
                      ytVol === 0
                        ? 'fa-volume-xmark'
                        : ytVol < 50
                        ? 'fa-volume-low'
                        : 'fa-volume-high'
                    }`}
                  />
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={ytVol}
                  onChange={(e) => setYtVol(Number(e.target.value))}
                  className={styles.volumeSlider}
                  aria-label="Volume da música"
                />
                <span className={styles.volumeValue}>{ytVol}%</span>
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: QUEUE & YOUTUBE SEARCH */}
        <aside className={styles.rightColumn}>
          <div className={styles.rightTabs} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'queue'}
              className={`${styles.rightTabBtn} ${rightTab === 'queue' ? styles.rightTabBtnActive : ''}`}
              onClick={() => setRightTab('queue')}
            >
              <i className="fa-solid fa-list-ol" />
              <span>Fila</span>
              {musicQueue.length > 0 && <span className={styles.tabBadge}>{musicQueue.length}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'search'}
              className={`${styles.rightTabBtn} ${rightTab === 'search' ? styles.rightTabBtnActive : ''}`}
              onClick={() => openSearchTabAndFocus()}
              title="Buscar músicas ou playlists no YouTube (Ctrl+K)"
            >
              <i className="fa-brands fa-youtube" style={{ color: '#ef4444' }} />
              <span>Buscar</span>
              <kbd className={styles.shortcutHint}>Ctrl+K</kbd>
            </button>
          </div>

          <div className={styles.rightPanelBody}>
            {rightTab === 'queue' ? (
              <div className={styles.queueScroll}>
                {currentVideoId && (
                  <>
                    <div className={styles.sectionHeadingRow}>
                      <span>Tocando Agora</span>
                    </div>
                    <div className={styles.nowPlayingCard}>
                      <img
                        src={`https://i.ytimg.com/vi/${currentVideoId}/mqdefault.jpg`}
                        alt=""
                        className={styles.nowPlayingCardThumb}
                      />
                      <div className={styles.queueInfo}>
                        <span className={styles.queueTitle} title={activeTitle || undefined}>
                          {activeTitle}
                        </span>
                        {activeRequestedBy && (
                          <span className={styles.queueBy}>por {activeRequestedBy}</span>
                        )}
                      </div>
                      <div className={styles.equalizer}>
                        <span className={`${styles.eqBar} ${isPlaying ? styles.eqBarActive : ''}`} />
                        <span className={`${styles.eqBar} ${isPlaying ? styles.eqBarActive : ''}`} />
                        <span className={`${styles.eqBar} ${isPlaying ? styles.eqBarActive : ''}`} />
                      </div>
                    </div>
                  </>
                )}

                <div className={styles.sectionHeadingRow}>
                  <span>A Seguir ({musicQueue.length})</span>
                  {musicQueue.length > 0 && (
                    <button
                      type="button"
                      className={styles.clearQueueBtn}
                      onClick={() => onMusicAction('clear')}
                      title="Limpar todas as músicas"
                    >
                      Limpar tudo
                    </button>
                  )}
                </div>

                {musicQueue.length === 0 ? (
                  <div className={styles.emptyQueueBox}>
                    <i className="fa-solid fa-music" />
                    <span>
                      {currentVideoId
                        ? 'Nenhuma música na fila a seguir.'
                        : 'A fila está vazia. Adicione músicas do YouTube para começar!'}
                    </span>
                    <div className={styles.emptyQueueActions}>
                      <button
                        type="button"
                        className={styles.emptyQueueBtn}
                        onClick={() => openSearchTabAndFocus('videos')}
                      >
                        <i className="fa-solid fa-plus" />
                        <span>Adicionar Músicas</span>
                      </button>
                      <button
                        type="button"
                        className={styles.emptyQueueBtn}
                        onClick={() => openSearchTabAndFocus('playlists')}
                      >
                        <i className="fa-solid fa-list-ul" />
                        <span>Adicionar Playlist</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className={styles.queueList}>
                    {musicQueue.map((item, idx) => (
                      <div
                        key={item.token}
                        className={`${styles.queueItem} ${
                          draggedIndex === idx ? styles.queueItemDragging : ''
                        } ${
                          dragOverIndex === idx && draggedIndex !== idx ? styles.queueItemDragOver : ''
                        }`}
                        draggable
                        onDragStart={(e) => {
                          setDraggedIndex(idx);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (idx !== dragOverIndex) setDragOverIndex(idx);
                        }}
                        onDragLeave={() => setDragOverIndex(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggedIndex !== null && draggedIndex !== idx) {
                            onReorderQueue(draggedIndex, idx);
                          }
                          setDraggedIndex(null);
                          setDragOverIndex(null);
                        }}
                        onDragEnd={() => {
                          setDraggedIndex(null);
                          setDragOverIndex(null);
                        }}
                      >
                        <span className={styles.dragHandle} title="Arraste para reordenar">
                          ⋮⋮
                        </span>
                        <img
                          src={`https://i.ytimg.com/vi/${item.videoId}/default.jpg`}
                          alt=""
                          className={styles.queueThumb}
                        />
                        <div className={styles.queueInfo}>
                          <span className={styles.queueTitle} title={item.title || item.videoId}>
                            {item.title || item.videoId}
                          </span>
                          {item.requestedBy && (
                            <span className={styles.queueBy}>por {item.requestedBy}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          className={styles.removeBtn}
                          onClick={() => onRemoveFromQueue(item.token)}
                          title="Remover da fila"
                          aria-label="Remover da fila"
                        >
                          <i className="fa-solid fa-xmark" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className={styles.searchPane}>
                <div className={styles.searchInputBox}>
                  <form
                    className={styles.searchForm}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
                      executeSearch(searchQuery);
                    }}
                  >
                    <i className="fa-solid fa-magnifying-glass" style={{ color: 'var(--text-muted)', fontSize: '12px' }} />
                    <input
                      ref={searchInputRef}
                      type="text"
                      className={styles.searchInput}
                      placeholder={
                        searchType === 'playlists'
                          ? 'Cole o link da playlist ou busque por nome...'
                          : 'Música, artista ou link de vídeo/playlist...'
                      }
                      value={searchQuery}
                      onChange={(e) => handleSearchInputChange(e.target.value)}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className={styles.searchClearBtn}
                        onClick={() => {
                          setSearchQuery('');
                          setSearchResults([]);
                          setPlaylistSearchResults([]);
                          setResolvedPlaylist(null);
                          setPlaylistError(null);
                          setHasSearched(false);
                          searchInputRef.current?.focus();
                        }}
                        title="Limpar busca"
                      >
                        ✕
                      </button>
                    )}
                  </form>

                  <div className={styles.searchModeRow} role="tablist" aria-label="Tipo de busca">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={searchType === 'videos'}
                      className={`${styles.searchModeBtn} ${searchType === 'videos' ? styles.searchModeBtnActive : ''}`}
                      onClick={() => handleSwitchSearchType('videos')}
                    >
                      <i className="fa-solid fa-music" />
                      <span>Músicas</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={searchType === 'playlists'}
                      className={`${styles.searchModeBtn} ${searchType === 'playlists' ? styles.searchModeBtnActive : ''}`}
                      onClick={() => handleSwitchSearchType('playlists')}
                    >
                      <i className="fa-solid fa-list-ul" />
                      <span>Playlists</span>
                    </button>
                  </div>
                </div>

                <div className={styles.searchResults}>
                  {isSearching ? (
                    <div className={styles.searchState}>
                      <div className={styles.spinner} />
                      <span>
                        {extractPlaylistId(searchQuery)
                          ? 'Carregando playlist do YouTube...'
                          : searchType === 'playlists'
                          ? 'Buscando playlists no YouTube...'
                          : 'Buscando no YouTube...'}
                      </span>
                    </div>
                  ) : playlistError ? (
                    <div className={styles.searchState}>
                      <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: '24px', color: '#f59e0b' }} />
                      <span>{playlistError}</span>
                    </div>
                  ) : resolvedPlaylist ? (
                    <>
                      {playlistSearchResults.length > 0 && (
                        <button
                          type="button"
                          className={styles.playlistBackBtn}
                          onClick={() => setResolvedPlaylist(null)}
                        >
                          <i className="fa-solid fa-arrow-left" />
                          <span>Voltar às playlists</span>
                        </button>
                      )}

                      <div className={styles.playlistPreviewCard}>
                        <div className={styles.playlistPreviewTop}>
                          <div className={styles.playlistThumbWrap}>
                            <img
                              src={resolvedPlaylist.thumbnailUrl}
                              alt={resolvedPlaylist.title}
                              className={styles.searchThumb}
                            />
                            <span className={styles.playlistCountBadge}>
                              <i className="fa-solid fa-list-ul" />
                              <span>{resolvedPlaylist.tracks.length}</span>
                            </span>
                          </div>
                          <div className={styles.searchCardDetails}>
                            <span className={styles.playlistBadgeLabel}>Playlist do YouTube</span>
                            <span className={styles.playlistPreviewTitle} title={resolvedPlaylist.title}>
                              {resolvedPlaylist.title}
                            </span>
                            <span className={styles.searchCardChannel}>
                              {resolvedPlaylist.author} • {resolvedPlaylist.tracks.length}{' '}
                              {resolvedPlaylist.tracks.length === 1 ? 'música' : 'músicas'}
                            </span>
                          </div>
                        </div>

                        <div className={styles.playlistPreviewActions}>
                          <button
                            type="button"
                            className={`${styles.searchActionBtn} ${styles.searchActionBtnPrimary}`}
                            onClick={() => handleAddPlaylistTracks(resolvedPlaylist, false, false)}
                          >
                            {playlistAddedFeedbackId === resolvedPlaylist.playlistId ? (
                              <>
                                <i className="fa-solid fa-check" />
                                <span>Adicionada!</span>
                              </>
                            ) : (
                              <>
                                <i className="fa-solid fa-plus" />
                                <span>Adicionar Todas</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            className={styles.searchActionBtn}
                            onClick={() => handleAddPlaylistTracks(resolvedPlaylist, true, false)}
                            title="Tocar a primeira música agora e colocar o restante no topo da fila"
                          >
                            <i className="fa-solid fa-play" />
                            <span>Tocar Agora</span>
                          </button>
                          <button
                            type="button"
                            className={styles.playlistShuffleBtn}
                            onClick={() => handleAddPlaylistTracks(resolvedPlaylist, !currentVideoId, true)}
                            title="Adicionar playlist em ordem aleatória"
                            aria-label="Adicionar playlist embaralhada"
                          >
                            <i className="fa-solid fa-shuffle" />
                          </button>
                        </div>
                      </div>

                      <div className={styles.sectionHeadingRow} style={{ marginTop: '4px' }}>
                        <span>Faixas da Playlist ({resolvedPlaylist.tracks.length})</span>
                      </div>

                      {resolvedPlaylist.tracks.map((item, idx) => {
                        const wasAdded = addedFeedbackIds.has(item.videoId);
                        return (
                          <div key={`${item.videoId}-${idx}`} className={styles.searchCard}>
                            <div className={styles.searchCardTop}>
                              <div className={styles.searchThumbWrap}>
                                <img
                                  src={item.thumbnailUrl}
                                  alt={item.title}
                                  className={styles.searchThumb}
                                  loading="lazy"
                                  onError={(e) => {
                                    e.currentTarget.src = `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
                                  }}
                                />
                                {item.duration && (
                                  <span className={styles.durationTag}>{item.duration}</span>
                                )}
                              </div>
                              <div className={styles.searchCardDetails}>
                                <span className={styles.searchCardTitle} title={item.title}>
                                  {idx + 1}. {item.title}
                                </span>
                                <span className={styles.searchCardChannel}>{item.channelTitle}</span>
                              </div>
                            </div>

                            <div className={styles.searchCardActions}>
                              <button
                                type="button"
                                className={styles.searchActionBtn}
                                onClick={() => handleAddTrack(item.videoId, item.title, false)}
                              >
                                {wasAdded ? (
                                  <>
                                    <i className="fa-solid fa-check" style={{ color: '#22c55e' }} />
                                    <span>Adicionada</span>
                                  </>
                                ) : (
                                  <>
                                    <i className="fa-solid fa-plus" />
                                    <span>Na Fila</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                className={`${styles.searchActionBtn} ${styles.searchActionBtnPrimary}`}
                                onClick={() => handleAddTrack(item.videoId, item.title, true)}
                              >
                                <i className="fa-solid fa-play" />
                                <span>Tocar Agora</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </>
                  ) : searchType === 'playlists' && playlistSearchResults.length > 0 ? (
                    playlistSearchResults.map((pl) => {
                      const isAdding = loadingPlaylistId === pl.playlistId;
                      const wasAdded = playlistAddedFeedbackId === pl.playlistId;
                      return (
                        <div key={pl.playlistId} className={styles.searchCard}>
                          <div className={styles.searchCardTop}>
                            <div className={styles.searchThumbWrap}>
                              {pl.thumbnailUrl ? (
                                <img
                                  src={pl.thumbnailUrl}
                                  alt={pl.title}
                                  className={styles.searchThumb}
                                  loading="lazy"
                                />
                              ) : (
                                <div className={styles.playlistFallbackThumb}>
                                  <i className="fa-solid fa-list-ul" />
                                </div>
                              )}
                              {pl.videoCount && (
                                <span className={styles.durationTag}>{pl.videoCount}</span>
                              )}
                            </div>
                            <div className={styles.searchCardDetails}>
                              <span className={styles.searchCardTitle} title={pl.title}>
                                {pl.title}
                              </span>
                              <span className={styles.searchCardChannel}>{pl.channelTitle}</span>
                            </div>
                          </div>

                          <div className={styles.searchCardActions}>
                            <button
                              type="button"
                              className={styles.searchActionBtn}
                              onClick={() => handleOpenPlaylistPreview(pl.playlistId)}
                              disabled={isAdding}
                            >
                              <i className="fa-solid fa-eye" />
                              <span>Ver Faixas</span>
                            </button>
                            <button
                              type="button"
                              className={`${styles.searchActionBtn} ${styles.searchActionBtnPrimary}`}
                              onClick={() => handleQuickAddPlaylistById(pl, false)}
                              disabled={isAdding}
                            >
                              {isAdding ? (
                                <>
                                  <i className="fa-solid fa-spinner fa-spin" />
                                  <span>Carregando...</span>
                                </>
                              ) : wasAdded ? (
                                <>
                                  <i className="fa-solid fa-check" />
                                  <span>Adicionada!</span>
                                </>
                              ) : (
                                <>
                                  <i className="fa-solid fa-plus" />
                                  <span>Adicionar</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : searchResults.length > 0 ? (
                    searchResults.map((item) => {
                      const wasAdded = addedFeedbackIds.has(item.videoId);
                      return (
                        <div key={item.videoId} className={styles.searchCard}>
                          <div className={styles.searchCardTop}>
                            <div className={styles.searchThumbWrap}>
                              <img
                                src={item.thumbnailUrl}
                                alt={item.title}
                                className={styles.searchThumb}
                                loading="lazy"
                                onError={(e) => {
                                  e.currentTarget.src = `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
                                }}
                              />
                              {item.duration && (
                                <span className={styles.durationTag}>{item.duration}</span>
                              )}
                            </div>
                            <div className={styles.searchCardDetails}>
                              <span className={styles.searchCardTitle} title={item.title}>
                                {item.title}
                              </span>
                              <span className={styles.searchCardChannel}>
                                {item.channelTitle}
                              </span>
                            </div>
                          </div>

                          <div className={styles.searchCardActions}>
                            <button
                              type="button"
                              className={styles.searchActionBtn}
                              onClick={() => handleAddTrack(item.videoId, item.title, false)}
                            >
                              {wasAdded ? (
                                <>
                                  <i className="fa-solid fa-check" style={{ color: '#22c55e' }} />
                                  <span>Adicionada</span>
                                </>
                              ) : (
                                <>
                                  <i className="fa-solid fa-plus" />
                                  <span>Na Fila</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className={`${styles.searchActionBtn} ${styles.searchActionBtnPrimary}`}
                              onClick={() => handleAddTrack(item.videoId, item.title, true)}
                            >
                              <i className="fa-solid fa-play" />
                              <span>Tocar Agora</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : hasSearched ? (
                    <div className={styles.searchState}>
                      <i className="fa-solid fa-magnifying-glass" style={{ fontSize: '22px' }} />
                      <span>Nenhum resultado para &quot;{searchQuery}&quot;.</span>
                    </div>
                  ) : (
                    <div className={styles.searchState}>
                      <i
                        className={searchType === 'playlists' ? 'fa-solid fa-list-ul' : 'fa-brands fa-youtube'}
                        style={{ fontSize: '28px', color: searchType === 'playlists' ? 'var(--accent-bright)' : '#ef4444' }}
                      />
                      <span>
                        {searchType === 'playlists'
                          ? 'Cole o link de qualquer playlist do YouTube ou YouTube Music, ou pesquise pelo nome para adicionar todas as músicas de uma vez.'
                          : 'Pesquise qualquer música, álbum ou cole um link de vídeo ou playlist do YouTube para ouvir junto com a sala.'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
