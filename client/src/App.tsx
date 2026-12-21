import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { notifyInChat } from './utils/systemMessage';
import { useSocket } from './hooks/useSocket';
import { useWebRTC } from './hooks/useWebRTC';
import { useAudio, monitorSpeaking, stopSpeaking, playChimeSound } from './hooks/useAudio';
import { playMuteSound, playUnmuteSound } from './utils/soundEffects';
import { useYouTube } from './hooks/useYouTube';
import { useScreenShare } from './hooks/useScreenShare';
import { useAppStore, canListenYouTube, isActiveMusicRoomState } from './stores/useAppStore';
import { useAudioStore } from './stores/useAudioStore';
import { supabase, saveMyServer, saveRecentRoom, findRoomInSupabase, isUuid, syncProfileAfterAuth, syncCloudUserData, getOrCreatePersistentId, getSavedUsername, saveUsername, fetchDirectChatsFromSupabase, joinServerInSupabase, ensureSupabaseSessionRestored, isSupabaseTableUnavailable, markSupabaseTableUnavailable, isMissingTableError } from './lib/supabase';
import { initSocialRealtime } from './lib/socialRealtime';
import { applyThemePreferences } from './utils/theme';
import { CUSTOM_THEMES_KEY, ensureKnownThemePreset, isThemePresetId, mergeStoredCustomThemes } from './themes/registry';
import { clearPurchasedThemeCache, syncPurchasedThemesToLibrary } from './themes/purchasedSync';
import type { UserInfo } from './types';
import toast, { Toaster } from 'react-hot-toast';

import { LoginModal } from './components/LoginModal';
import { Sidebar } from './components/Sidebar';
import { ChatPanel } from './components/ChatPanel';
import { PiPPlayer } from './components/PiPPlayer';

import { MusicPanel } from './components/MusicPanel';
import { MusicRoomView } from './components/MusicRoomView';
import { AudioControls } from './components/AudioControls';
import { BroadcasterScreenPanel } from './components/BroadcasterScreenPanel';
import { ScreenSharePanel } from './components/ScreenSharePanel';
import { ScreenPickerModal } from './components/ScreenPickerModal';
import { AccountModals } from './components/AccountModals';
import { UserProfileModal } from './components/UserProfileModal';
import { ServerRail } from './components/ServerRail';
import { HomeHub } from './components/HomeHub';
import { ServerActionModal } from './components/ServerActionModal';
import { FloatingCallBar } from './components/FloatingCallBar';
import { DiscordLoadingScreen } from './components/DiscordLoadingScreen';
import { ConfirmModal } from './components/ConfirmModal';
import { ModernUpdateOverlay } from './components/ModernUpdateOverlay';
import { UpdateBanner } from './components/UpdateBanner';

import styles from './App.module.css';

const LAST_LAUNCH_DAY_KEY = 'concord_last_launch_day_v1';

// Deduplica callbacks de OAuth entregues por múltiplos canais (janela de 60s)
const handledAuthCallbacks = new Map<string, number>();
function shouldHandleAuthCallback(key: string): boolean {
  const now = Date.now();
  handledAuthCallbacks.forEach((ts, k) => {
    if (now - ts > 60_000) handledAuthCallbacks.delete(k);
  });
  if (handledAuthCallbacks.has(key)) return false;
  handledAuthCallbacks.set(key, now);
  return true;
}

export default function App() {
  const { roomId: paramRoomId } = useParams<{ roomId?: string }>();
  const location = useLocation();
  const roomMatch = location.pathname.match(/^\/room\/([^/?#]+)/);
  const dmMatch = location.pathname.match(/^\/dm\/([^/?#]+)/);
  const roomId = paramRoomId || (roomMatch ? roomMatch[1] : undefined);
  const dmChatId = dmMatch ? dmMatch[1] : undefined;

  const navigate = useNavigate();
  const store = useAppStore();
  const isPiPActive = useAppStore(s => s.isPiPActive);
  const [showLogin, setShowLogin] = useState(true);
  const [loginError, setLoginError] = useState('');
  const rawMicStreamRef = useRef<MediaStream | null>(null);
  const activeRoomMetaRef = useRef<{ id: string; isMusicRoom: boolean } | null>(null);
  const lastMusicVolRef = useRef<number>(Math.max(1, useAudioStore.getState().ytVol || 75));
  const lastMusicMuteToggleAtRef = useRef<number>(0);

  const toggleMusicRoomAudioMute = useCallback(() => {
    const now = Date.now();
    if (now - lastMusicMuteToggleAtRef.current < 220) return;
    lastMusicMuteToggleAtRef.current = now;

    const audioState = useAudioStore.getState();
    if (audioState.ytVol > 0) {
      lastMusicVolRef.current = audioState.ytVol;
      audioState.setYtVol(0);
      playMuteSound();
    } else {
      const restoreVol = lastMusicVolRef.current > 0 ? lastMusicVolRef.current : 75;
      audioState.setYtVol(restoreVol);
      playUnmuteSound();
    }
  }, []);

  // Tela de abertura: no Electron exibe sempre ao abrir (verificando atualizações); na Web, uma vez ao dia
  const [showDailyLoading, setShowDailyLoading] = useState(() => {
    if (typeof window !== 'undefined' && (/electron/i.test(navigator.userAgent) || !!(window as any).electron)) {
      return true;
    }
    try {
      const today = new Date().toISOString().split('T')[0];
      const last = localStorage.getItem(LAST_LAUNCH_DAY_KEY);
      return last !== today;
    } catch {
      return false;
    }
  });
  const [isAppLoaded, setIsAppLoaded] = useState(false);

  const handleLoadingFinished = () => {
    try {
      const today = new Date().toISOString().split('T')[0];
      localStorage.setItem(LAST_LAUNCH_DAY_KEY, today);
    } catch {}
    setShowDailyLoading(false);
  };

  // ─── AUDIO SYSTEM ────────────────────────────────────────────────
  const audio = useAudio();

  // ─── YOUTUBE SYSTEM ──────────────────────────────────────────────
  const yt = useYouTube(
    useCallback((token) => {
      socket.emit('music_ended', token);
    }, [])
  );

  // Confirma saúde do boot OTA para o processo principal do Electron (desarma watchdog de rollback)
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).electronAPI?.notifyOtaHealthy) {
      (window as any).electronAPI.notifyOtaHealthy();
    }
  }, []);

  // Auto-unlock audio on any user interaction anywhere on screen.
  // On the web, the browser's autoplay policy keeps freshly-created <audio>
  // elements (remote mics, screen-share audio) and the YouTube player paused
  // until the tab has seen a user gesture — so on the first gesture we both
  // unlock the YT player and (re)start any remote audio that got blocked.
  useEffect(() => {
    const handleGlobalInteraction = () => {
      yt.unlock();
      document.querySelectorAll<HTMLAudioElement>('audio[id^="remote-"]').forEach((el) => {
        if (el.paused && el.srcObject) {
          el.play().catch(() => { });
        }
      });
    };
    window.addEventListener('pointerdown', handleGlobalInteraction);
    window.addEventListener('click', handleGlobalInteraction);
    window.addEventListener('keydown', handleGlobalInteraction);
    return () => {
      window.removeEventListener('pointerdown', handleGlobalInteraction);
      window.removeEventListener('click', handleGlobalInteraction);
      window.removeEventListener('keydown', handleGlobalInteraction);
    };
  }, [yt]);

  // Build the hidden YouTube player eagerly (once #yt-host is mounted) so the
  // first click can start playback within the browser's user-activation window.
  useEffect(() => {
    const t = setTimeout(() => yt.prewarm(), 800);
    return () => clearTimeout(t);
  }, [yt]);

  // ─── DEEP LINKING (Electron) ─────────────────────────────────────
  useEffect(() => {
    const electron = (window as any).electron;
    if (electron && electron.onDeepLink) {
      const unsubscribe = electron.onDeepLink(async (url: string) => {
        try {
          const rawUrl = url || '';
          const normalized = rawUrl.startsWith('concord://') 
            ? rawUrl.replace('concord://', 'https://concord.internal/') 
            : rawUrl;
          const parsed = new URL(normalized);

          const isAuth = 
            parsed.hostname === 'auth' || 
            parsed.hostname === 'concord.internal' ||
            parsed.hostname === '127.0.0.1' ||
            parsed.pathname.includes('callback') ||
            rawUrl.includes('access_token=') ||
            rawUrl.includes('code=');

          if (isAuth) {
            const hashParams = new URLSearchParams(parsed.hash.startsWith('#') ? parsed.hash.substring(1) : parsed.hash);
            const searchParams = parsed.searchParams;
            const access_token = hashParams.get('access_token') || searchParams.get('access_token');
            const refresh_token = hashParams.get('refresh_token') || searchParams.get('refresh_token');
            const code = searchParams.get('code') || hashParams.get('code');
            const authError = hashParams.get('error') || searchParams.get('error');
            const authErrorDescription = hashParams.get('error_description') || searchParams.get('error_description');

            // O mesmo callback pode chegar por múltiplos canais (HTTP, POST e protocolo concord://).
            // Processa apenas uma vez para evitar toasts/erros duplicados.
            const callbackKey = authError || authErrorDescription
              ? `error:${authError || ''}:${authErrorDescription || ''}`
              : `ok:${code || access_token || ''}`;
            if (!shouldHandleAuthCallback(callbackKey)) return;

            // Cancelamento/erro do OAuth: nenhum feedback de sucesso, apenas sai do estado de carregamento
            if (authError || authErrorDescription) {
              window.dispatchEvent(new CustomEvent('concord:google-auth-cancelled'));
              if (authError === 'access_denied') {
                toast('Login com Google cancelado.', { icon: 'ℹ️', id: 'google-auth-cancelled' });
              } else {
                console.warn('[Auth] Erro no callback OAuth:', authError, authErrorDescription);
                toast.error('Não foi possível concluir o login com o Google.', { id: 'google-auth-error' });
              }
              return;
            }

            // Nada a processar (callback sem tokens/código) -> não dispara feedback algum
            if (!(access_token && refresh_token) && !code) return;

            const handleAuthenticatedUser = async (user: any) => {
              try {
                localStorage.setItem('concord_user_id', user.id);
              } catch {}
              const { username: finalName, avatarUrl: finalAvatar } = await syncProfileAfterAuth(user);
              await syncCloudUserData(user.id);
              const pid = getOrCreatePersistentId();
              const tag = store.myTag || localStorage.getItem('concord_user_tag') || '0000';
              socket.emit('set_username', finalName, finalAvatar || null, tag, pid, user.id);
              setShowLogin(false);
              setLoginError('');
              toast.success(`Autenticado com sucesso como ${finalName}!`, { id: 'auth-success' });
            };

            const handleAuthFailure = (err?: { message?: string } | null) => {
              console.warn('[Auth] Falha ao concluir sessão OAuth:', err?.message);
              window.dispatchEvent(new CustomEvent('concord:google-auth-cancelled'));
              toast.error('Não foi possível concluir o login com o Google.', { id: 'google-auth-error' });
            };

            if (access_token && refresh_token) {
              const { data, error } = await supabase.auth.setSession({ access_token, refresh_token });
              if (!error && data?.user) {
                await handleAuthenticatedUser(data.user);
              } else {
                handleAuthFailure(error);
              }
            } else if (code) {
              const { data, error } = await supabase.auth.exchangeCodeForSession(code);
              if (!error && data?.user) {
                await handleAuthenticatedUser(data.user);
              } else {
                handleAuthFailure(error);
              }
            }
          } else if (parsed.hostname === 'join') {
            const code = parsed.searchParams.get('code');
            if (code) {
              const upper = code.toUpperCase();
              const modeParam = upper.startsWith('MUS-') ? '?music=1' : upper.startsWith('SRV-') ? '?server=1' : '';
              navigate(`/room/${code}${modeParam}`);
              window.location.reload();
            }
          }
        } catch (err) {
          console.error("Deep link parsing error", err);
        }
      });
      return unsubscribe;
    }
  }, [navigate]);



  // Initial sync of streaming volume to/from Electron preferences
  useEffect(() => {
    const electron = (window as any).electron;
    if (electron?.loadPreferences) {
      electron.loadPreferences().then((prefs: Record<string, any>) => {
        if (prefs && prefs.streamingVolume !== undefined) {
          const parsed = Number(prefs.streamingVolume);
          if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) {
            useAudioStore.getState().setYtVol(parsed);
            return;
          }
        }
        if (electron?.setStreamingVolume) {
          const { ytVol, callMuted } = useAudioStore.getState();
          electron.setStreamingVolume(callMuted ? 0 : ytVol);
        }
      }).catch(() => {
        if (electron?.setStreamingVolume) {
          const { ytVol, callMuted } = useAudioStore.getState();
          electron.setStreamingVolume(callMuted ? 0 : ytVol);
        }
      });
    } else if (electron?.setStreamingVolume) {
      const { ytVol, callMuted } = useAudioStore.getState();
      electron.setStreamingVolume(callMuted ? 0 : ytVol);
    }
  }, []);

  // Inicializa o canal de presenca e notificacoes sociais em tempo real (Supabase + Socket)
  useEffect(() => {
    initSocialRealtime();
  }, []);

  // Sync YT mute when PiP toggles
  useEffect(() => {
    yt.applyYTVolume();
  }, [isPiPActive, yt]);

  // ─── WEBRTC SYSTEM ───────────────────────────────────────────────
  const rtc = useWebRTC(
    (event, ...args) => socket.emit(event as any, ...args),
    audio.attachRemoteStream,
    audio.attachRemoteScreenAudio
  );

  let handleLeaveVoice = () => { };

  // ─── SOCKET CONNECTION ───────────────────────────────────────────
  const socket = useSocket({
    onExistingVoiceUsers: rtc.onExistingVoiceUsers,
    onUserJoinedVoice: rtc.onUserJoinedVoice,
    onUserLeftVoice: (userId) => {
      rtc.onUserLeftVoice(userId);
      audio.removeRemoteGain(userId);
    },
    onReceiveOffer: rtc.onReceiveOffer,
    onReceiveAnswer: rtc.onReceiveAnswer,
    onReceiveIce: rtc.onReceiveIce,
    onPlayYouTube: (videoId, startSeconds, token) => {
      if (!canListenYouTube(useAppStore.getState())) return;
      yt.playYouTube(videoId, startSeconds, token);
    },
    onStopYouTube: yt.stopYouTube,
    onPauseYouTube: () => {
      yt.pauseYouTube();
    },
    onResumeYouTube: () => {
      if (!canListenYouTube(useAppStore.getState())) return;
      yt.resumeYouTube();
    },
    onMusicSeek: (time) => {
      if (canListenYouTube(useAppStore.getState())) {
        yt.seekTo(time);
      }
      store.setMusicStartTime(Date.now() - (time * 1000));
    },
    onCheckMusicStillPlaying: (token) => yt.isActivelyPlayingTrack(token),
    onRoomJoined: (roomInfo) => {
      store.setRoom(roomInfo);
      if (roomInfo.isMusicRoom) {
        store.setIsMusicRoom(true);
        store.setIsServer(false);
        store.setActiveMusicRoomInfo({
          roomId: roomInfo.id,
          roomName: roomInfo.name || `Sala de Música ${roomInfo.code}`,
          code: roomInfo.code,
        });
        activeRoomMetaRef.current = { id: roomInfo.id, isMusicRoom: true };
      } else if (roomInfo.isServer) {
        store.setIsMusicRoom(false);
        store.setIsServer(true);
        if (roomInfo.name) store.setServerName(roomInfo.name);
        if (roomInfo.iconUrl) store.setServerIconUrl(roomInfo.iconUrl);
        activeRoomMetaRef.current = { id: roomInfo.id, isMusicRoom: false };
      } else {
        store.setIsMusicRoom(false);
        activeRoomMetaRef.current = { id: roomInfo.id, isMusicRoom: false };
      }
    },
    onScreenViewerJoined: (viewer) => {
      playChimeSound();
      notifyInChat(`👁️ ${viewer.name} começou a assistir sua transmissão!`);
    },
    onScreenShareStarted: (userId) => {
      rtc.ensureRemoteScreenStream(userId);
    },
    onScreenShareStopped: (userId) => {
      rtc.clearRemoteScreen(userId);
    },
    onRoomError: (msg) => {
      console.warn('[Room] Error:', msg);
      if (useAppStore.getState().activeMusicRoomInfo) {
        yt.leaveVoiceLocally();
        store.setActiveMusicRoomInfo(null);
        store.setCurrentVideoId(null);
        store.setCurrentTrackTitle(null);
        store.setCurrentRequestedBy(null);
        store.setIsPlaying(false);
        store.setMusicQueue([]);
        store.setIsMusicRoom(false);
      }
      store.setRoom(null);
      navigate('/');
    },
    onKickedFromVoice: () => handleLeaveVoice(),
    onKickedFromRoom: () => {
      if (useAppStore.getState().activeMusicRoomInfo) {
        yt.leaveVoiceLocally();
        store.setActiveMusicRoomInfo(null);
        store.setCurrentVideoId(null);
        store.setCurrentTrackTitle(null);
        store.setCurrentRequestedBy(null);
        store.setIsPlaying(false);
        store.setMusicQueue([]);
        store.setIsMusicRoom(false);
      }
      store.setRoom(null);
      navigate('/');
    }
  });

  // Sync audio volumes and screen share audio when stores change
  useEffect(() => {
    const unsubAudio = useAudioStore.subscribe((state, prevState) => {
      if (state.ytVol > 0) {
        lastMusicVolRef.current = state.ytVol;
      }
      audio.applyMicSettings();
      audio.applyRemoteSettings();
      audio.applyNoiseSuppressionSettings();
      yt.applyYTVolume();

      if (state.micMuted !== prevState.micMuted || state.callMuted !== prevState.callMuted) {
        socket.emit('update_media_state', state.micMuted, state.callMuted);
      }

      const electron = (window as any).electron;
      if (electron?.sendPipSync && useAppStore.getState().isPiPActive) {
        const targetVol = state.callMuted ? 0 : state.ytVol;
        electron.sendPipSync({ volume: targetVol });
      }

      if (electron?.setStreamingVolume) {
        const targetVol = state.callMuted ? 0 : state.ytVol;
        electron.setStreamingVolume(targetVol);
      }
    });

    const unsubApp = useAppStore.subscribe((state, prevState) => {
      if (state.screenShareUserId !== prevState.screenShareUserId) {
        if (state.screenShareUserId) {
          rtc.ensureRemoteScreenStream(state.screenShareUserId);
        }
        audio.applyRemoteSettings();
      }
    });

    return () => {
      unsubAudio();
      unsubApp();
    };
  }, [audio, yt, rtc, socket]);

  // Listener de ações de votação de música vindas diretamente da notificação nativa do Windows (Sim / Não)
  useEffect(() => {
    const electron = typeof window !== 'undefined' ? (window as any).electronAPI || (window as any).electron : null;
    if (!electron?.onMusicSkipVoteAction) return;

    const unsub = electron.onMusicSkipVoteAction((data: { roomId: string; token: number; vote: 'yes' | 'no' }) => {
      if (!data || (data.vote !== 'yes' && data.vote !== 'no')) return;
      socket.emit('music_skip_vote', {
        vote: data.vote,
        roomId: data.roomId || useAppStore.getState().activeMusicRoomInfo?.roomId || useAppStore.getState().room?.id,
        token: data.token,
      });
      toast.success(
        data.vote === 'yes' ? 'Voto "Sim, pular" registrado!' : 'Voto "Não pular" registrado!',
        { id: 'music-vote-feedback' }
      );
    });

    return () => {
      unsub?.();
    };
  }, [socket]);

  // ─── GLOBAL SHORTCUTS (ELECTRON) ─────────────────────────────────
  useEffect(() => {
    const electron = (window as any).electron;
    if (!electron) return;

    electron.getKeybinds?.().then((kb: any) => {
      if (kb) {
        if (kb.keybindMicMute) useAudioStore.getState().setKeybindMicMute(kb.keybindMicMute);
        if (kb.keybindDeafen) useAudioStore.getState().setKeybindDeafen(kb.keybindDeafen);
        if (typeof kb.keybindsEnabled === 'boolean') useAudioStore.getState().setKeybindsEnabled(kb.keybindsEnabled);
      }
    }).catch(() => {});

    if (electron.onGlobalShortcut) {
      const unsub = electron.onGlobalShortcut((action: 'toggle-mic' | 'toggle-deafen') => {
        const appState = useAppStore.getState();
        const inMusicMode =
          isActiveMusicRoomState(appState) ||
          (!appState.inVoice && Boolean(appState.activeMusicRoomInfo));

        if (inMusicMode) {
          if (action === 'toggle-deafen') {
            toggleMusicRoomAudioMute();
          }
          return;
        }

        if (action === 'toggle-mic') {
          const currentMuted = useAudioStore.getState().micMuted;
          const nextMuted = !currentMuted;
          useAudioStore.getState().setMicMuted(nextMuted);
          if (nextMuted) {
            playMuteSound();
          } else {
            playUnmuteSound();
          }
          socket.emit('update_media_state', nextMuted, useAudioStore.getState().callMuted);
        } else if (action === 'toggle-deafen') {
          const currentCallMuted = useAudioStore.getState().callMuted;
          const nextCallMuted = !currentCallMuted;
          useAudioStore.getState().setCallMuted(nextCallMuted);
          if (nextCallMuted) {
            playMuteSound();
          } else {
            playUnmuteSound();
          }
          socket.emit('update_media_state', useAudioStore.getState().micMuted, nextCallMuted);
        }
      });
      return unsub;
    }
  }, [socket, toggleMusicRoomAudioMute]);

  // Atalho Ctrl+Shift+D na Sala de Música para mutar/desmutar o áudio da música (Web + Desktop focado)
  useEffect(() => {
    const handleMusicMuteShortcut = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'd') return;

      const appState = useAppStore.getState();
      const inMusicMode =
        isActiveMusicRoomState(appState) ||
        (!appState.inVoice && Boolean(appState.activeMusicRoomInfo));
      if (!inMusicMode) return;

      e.preventDefault();
      e.stopPropagation();
      toggleMusicRoomAudioMute();
    };

    window.addEventListener('keydown', handleMusicMuteShortcut, true);
    return () => window.removeEventListener('keydown', handleMusicMuteShortcut, true);
  }, [toggleMusicRoomAudioMute]);

  // ─── SCREEN SHARE SYSTEM ─────────────────────────────────────────
  const screenShare = useScreenShare(
    (event, ...args) => socket.emit(event as any, ...args),
    rtc.addScreenShareTrack,
    rtc.removeScreenShareTrack,
    rtc.getRemoteAudioStreams
  );

  // ─── DIRECT CHAT ROUTE (/dm/:chatId) ──────────────────────────────
  useEffect(() => {
    if (!dmChatId) return;
    store.setRoom(null);
    store.setActiveRailContext('home');
    store.setHomeTab('dm');
    if (store.activeDmChat?.id === dmChatId) return;

    const existing = store.directChats.find((c) => c.id === dmChatId);
    if (existing) {
      store.setActiveDmChat(existing);
    } else {
      fetchDirectChatsFromSupabase().then((chats) => {
        store.setDirectChats(chats);
        const match = chats.find((c) => c.id === dmChatId);
        if (match) store.setActiveDmChat(match);
      });
    }
  }, [dmChatId]);

  // ─── JOIN ROOM on mount ───────────────────────────────────────────
  useEffect(() => {
    if (!roomId) {
      // Navegar para Home / Amigos / DMs / Loja mantém tanto a call de voz quanto a Sala de Música tocando em segundo plano
      store.setActiveRailContext('home');
      return;
    }

    const persistentId = getOrCreatePersistentId();
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = window.location.hash.includes('?')
      ? new URLSearchParams(window.location.hash.substring(window.location.hash.indexOf('?')))
      : new URLSearchParams();

    const codeParam = searchParams.get('code') || hashParams.get('code') || ((roomId.toUpperCase().startsWith('SRV-') || roomId.toUpperCase().startsWith('MUS-')) ? roomId : '');
    const isMusicParam = searchParams.get('music') === '1' || hashParams.get('music') === '1' || codeParam.toUpperCase().startsWith('MUS-') || roomId.toUpperCase().startsWith('MUS-');
    const isServerParam = !isMusicParam && (searchParams.get('server') === '1' || hashParams.get('server') === '1' || codeParam.toUpperCase().startsWith('SRV-') || roomId.toUpperCase().startsWith('SRV-'));

    // 1. Resolução instantânea via cache em memória (store.servers / local) para transição veloz (0ms)
    const cachedServer = (store.servers || []).find(
      s => s.id === roomId || (s.code && s.code.toUpperCase() === roomId.toUpperCase()) || (codeParam && s.code && s.code.toUpperCase() === codeParam.toUpperCase())
    );
    const cachedRecentRoom = (store.recentRooms || []).find(
      r => r.id === roomId || (codeParam && r.code && r.code.toUpperCase() === codeParam.toUpperCase())
    );

    const initialRoomId = cachedServer?.id || roomId;
    const initialCode = cachedServer?.code || cachedRecentRoom?.code || codeParam || (roomId.length <= 8 ? roomId.toUpperCase() : 'CONCORD');
    const initialIsMusicRoom = Boolean(
      isMusicParam ||
      cachedRecentRoom?.isMusicRoom ||
      initialCode.toUpperCase().startsWith('MUS-')
    );
    const initialIsServer = !initialIsMusicRoom && (cachedServer ? true : isServerParam);
    const initialName = cachedServer?.name || cachedRecentRoom?.name || (initialIsServer ? (store.serverName && store.serverName !== 'Sala Concord' ? store.serverName : 'Servidor Concord') : initialIsMusicRoom ? `Sala de Música ${initialCode}` : `Sala ${initialCode}`);
    const initialIconUrl = cachedServer?.icon_url || null;
    const initialIsOwner = cachedServer?.role === 'owner';

    // Se estava em uma Sala de Música diferente e navegou para outra sala/servidor, encerra o player anterior antes de trocar
    const existingMusicInfo = useAppStore.getState().activeMusicRoomInfo;
    const isSameActiveMusicRoom = Boolean(
      initialIsMusicRoom &&
      existingMusicInfo &&
      (existingMusicInfo.roomId === initialRoomId ||
        existingMusicInfo.roomId === roomId ||
        (existingMusicInfo.code && initialCode && existingMusicInfo.code.toUpperCase() === initialCode.toUpperCase()))
    );
    if (existingMusicInfo && !isSameActiveMusicRoom) {
      socket.emit('leave_room');
      yt.leaveVoiceLocally();
      store.setActiveMusicRoomInfo(null);
      store.setCurrentVideoId(null);
      store.setCurrentTrackTitle(null);
      store.setCurrentRequestedBy(null);
      store.setIsPlaying(false);
      store.setMusicQueue([]);
    }

    store.setActiveRailContext(roomId);
    store.clearMessages();
    store.setUsers([]);
    store.setServerMembers([]);

    // Se o usuário estava em call em outra sala/servidor diferente (ou entrando em Sala de Música, que não possui call), desconectar da call anterior
    if (store.inVoice && (initialIsMusicRoom || (store.activeCallInfo && store.activeCallInfo.roomId !== initialRoomId && store.activeCallInfo.roomId !== roomId))) {
      handleLeaveVoice();
    }

    if (initialIsMusicRoom) {
      const electron = (window as any).electron;
      if (electron?.setActiveMediaTab) {
        electron.setActiveMediaTab('youtube');
      }
      if (electron?.closeStreamingView) {
        electron.closeStreamingView('netflix');
        electron.closeStreamingView('prime');
        electron.closeStreamingView('crunchyroll');
      }
      store.setActiveMediaTab('youtube');
      store.setActiveStreaming(null);
      store.setShowVideoPlayer(false);
      store.setActiveMusicRoomInfo({
        roomId: initialRoomId,
        roomName: initialName,
        code: initialCode,
      });
    }

    if (initialIsServer) {
      store.setIsServer(true);
      store.setIsMusicRoom(false);
      if (initialName) store.setServerName(initialName);
      if (initialIconUrl) store.setServerIconUrl(initialIconUrl);
    } else {
      store.setIsServer(false);
      store.setIsMusicRoom(initialIsMusicRoom);
    }

    activeRoomMetaRef.current = { id: initialRoomId, isMusicRoom: initialIsMusicRoom };

    // Inicializa imediatamente o estado da sala para transição sem delay visual (0ms)
    store.setRoom({
      id: initialRoomId,
      code: initialCode,
      name: initialName,
      iconUrl: initialIconUrl || undefined,
      isServer: initialIsServer,
      isMusicRoom: initialIsMusicRoom,
      createdAt: cachedRecentRoom?.createdAt || Date.now(),
      expiresAt: initialIsServer ? Infinity : (cachedRecentRoom?.expiresAt || (Date.now() + 14 * 60 * 60 * 1000)),
      userCount: 1,
      adminIds: initialIsOwner ? [socket.socket?.id || 'admin'] : [],
      channels: initialIsServer ? [{ id: 'ch-geral', name: 'geral' }] : undefined,
    });

    const currentAvatar = store.myAvatarUrl || localStorage.getItem('concord_avatar_url') || null;
    socket.emit('join_room', initialRoomId, persistentId, initialCode, initialIsServer, initialName, currentAvatar, initialIsMusicRoom);

    // 2. Consulta de enriquecimento de metadados no Supabase em segundo plano (não bloqueia a navegação)
    (async () => {
      try {
        let dbRoom = await findRoomInSupabase(roomId);
        if (!dbRoom && codeParam) {
          dbRoom = await findRoomInSupabase(codeParam);
        }

        const targetRoomId = dbRoom?.id || initialRoomId;
        const targetCode = dbRoom?.code || initialCode;
        const isMusicRoom = Boolean(
          initialIsMusicRoom ||
          dbRoom?.is_music_room ||
          targetCode.toUpperCase().startsWith('MUS-')
        );
        const isServer = !isMusicRoom && (dbRoom?.is_server !== undefined ? dbRoom.is_server : initialIsServer);
        const targetName = dbRoom?.name || initialName;
        const targetIconUrl = dbRoom?.icon_url || initialIconUrl;

        let isOwner = initialIsOwner;
        const { data: { user } } = await supabase.auth.getUser();
        if (user && isServer) {
          if (dbRoom?.created_by && user.id === dbRoom.created_by) {
            isOwner = true;
          } else if (dbRoom?.id && isUuid(dbRoom.id) && !isSupabaseTableUnavailable('server_members')) {
            const { data: mem, error: memErr } = await supabase
              .from('server_members')
              .select('role')
              .eq('server_id', dbRoom.id)
              .eq('user_id', user.id)
              .maybeSingle();
            if (memErr && isMissingTableError(memErr)) {
              markSupabaseTableUnavailable('server_members');
            } else if (mem?.role === 'owner') {
              isOwner = true;
            }
          }
        }

        if (targetName !== initialName || targetIconUrl !== initialIconUrl || isMusicRoom !== initialIsMusicRoom) {
          if (isServer) {
            store.setServerName(targetName);
            if (targetIconUrl) store.setServerIconUrl(targetIconUrl);
          }
          const createdMs = dbRoom?.created_at ? new Date(dbRoom.created_at).getTime() : Date.now();
          store.setRoom({
            id: targetRoomId,
            code: targetCode,
            name: targetName,
            iconUrl: targetIconUrl || undefined,
            isServer,
            isMusicRoom,
            createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
            expiresAt: isServer ? Infinity : (Number.isFinite(createdMs) ? createdMs : Date.now()) + 14 * 60 * 60 * 1000,
            userCount: 1,
            adminIds: isServer ? (isOwner ? [socket.socket?.id || 'admin'] : []) : [socket.socket?.id || 'admin'],
            channels: isServer ? [{ id: 'ch-geral', name: 'geral' }] : undefined,
          });
          activeRoomMetaRef.current = { id: targetRoomId, isMusicRoom };
          if (isMusicRoom) {
            store.setActiveMusicRoomInfo({
              roomId: targetRoomId,
              roomName: targetName,
              code: targetCode,
            });
          }
        }

        if (isServer || (!isMusicRoom && (targetCode.toUpperCase().startsWith('SRV-') || targetRoomId.toLowerCase().startsWith('srv-') || dbRoom?.is_server))) {
          const srvData = {
            id: targetRoomId,
            code: targetCode,
            name: targetName,
            icon_url: targetIconUrl || undefined,
            role: (isOwner ? 'owner' : 'member') as ('owner' | 'member'),
          };
          saveMyServer(srvData);
          store.recordRecentServer(srvData);
          joinServerInSupabase(targetRoomId).catch(() => {});
        } else {
          saveRecentRoom({
            id: targetRoomId,
            code: targetCode,
            name: targetName,
            createdAt: dbRoom?.created_at ? new Date(dbRoom.created_at).getTime() : Date.now(),
            isMusicRoom,
          });
          store.refreshRecentRooms();
        }
      } catch (err) {
        console.warn('[Room] Enriquecimento assíncrono de sala:', err);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  // ─── LOGIN E NOME DE USUÁRIO ───────────────────────────────────────
  useEffect(() => {
    const syncUserProfile = async () => {
      // Hidratar localStorage a partir de electron.loadPreferences() para persistência resiliente em novas builds e reinstalações
      const isElectron = /electron/i.test(navigator.userAgent) || !!(window as any).electron;
      if (isElectron && (window as any).electron?.loadPreferences) {
        try {
          const prefs = await (window as any).electron.loadPreferences();
          if (prefs && typeof prefs === 'object') {
            for (const [k, v] of Object.entries(prefs)) {
              if (v && typeof v === 'string') {
                if (k === CUSTOM_THEMES_KEY) {
                  mergeStoredCustomThemes(v);
                  continue;
                }
                const current = localStorage.getItem(k);
                // Hidrata se chave não existir ou se a chave local estiver com array vazio '[]' enquanto prefs tem dados válidos
                if (!current || (current.trim() === '[]' && v.trim() !== '[]')) {
                  localStorage.setItem(k, v);
                }
              }
            }
            // Reaplica as duas dimensões do tema (modo + preset) após hidratar as preferências do Electron
            const storedMode = localStorage.getItem('concord_theme');
            const storedPreset = localStorage.getItem('concord_theme_preset');
            const candidatePreset = isThemePresetId(storedPreset)
              ? storedPreset
              : (storedPreset || (typeof prefs.concord_theme_preset === 'string' ? prefs.concord_theme_preset : undefined));
            if (candidatePreset) {
              ensureKnownThemePreset(candidatePreset);
            }
            applyThemePreferences({
              mode: storedMode === 'light' || storedMode === 'dark'
                ? storedMode
                : (prefs.concord_theme === 'light' ? 'light' : 'dark'),
              preset: isThemePresetId(storedPreset)
                ? storedPreset
                : (isThemePresetId(prefs.concord_theme_preset) ? prefs.concord_theme_preset : undefined),
            });
          }
        } catch {}
      }

      // Restaura a sessão segura do Supabase a partir do DPAPI do Electron antes de consultar getUser()
      await ensureSupabaseSessionRestored();

      // Carrega imediatamente os servidores restaurados do armazenamento local / Electron
      await store.refreshServers();

      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          try {
            localStorage.setItem('concord_user_id', user.id);
          } catch {}
          const { username: finalName, avatarUrl: finalAvatar } = await syncProfileAfterAuth(user);
          await syncCloudUserData(user.id);
          void syncPurchasedThemesToLibrary({ userId: user.id });
          await store.refreshServers();
          if (finalName && finalName.trim()) {
            store.setMyName(finalName.trim());
            const pid = getOrCreatePersistentId();
            const tag = store.myTag || localStorage.getItem('concord_user_tag') || '0000';
            socket.emit('set_username', finalName.trim(), finalAvatar || store.myAvatarUrl || null, tag, pid, user.id);
            setShowLogin(false);
            setLoginError('');
            setIsAppLoaded(true);
            return;
          }
        }
      } catch (err) {
        console.warn('Supabase getUser error:', err);
      }

      const savedName = getSavedUsername();
      const savedAvatar = localStorage.getItem('concord_avatar_url');
      if (savedAvatar) {
        store.setMyAvatarUrl(savedAvatar);
      }
      if (savedName && savedName.trim()) {
        store.setMyName(savedName.trim());
        setShowLogin(false);
      } else {
        setShowLogin(true);
      }
      await store.refreshServers();
      setIsAppLoaded(true);
    };

    syncUserProfile();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        clearPurchasedThemeCache();
        return;
      }
      if (session?.access_token && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
        void syncPurchasedThemesToLibrary({
          accessToken: session.access_token,
          userId: session.user?.id,
        });
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (store.myName) {
      const pid = getOrCreatePersistentId();
      const tag = store.myTag || localStorage.getItem('concord_user_tag') || '0000';
      const uid = localStorage.getItem('concord_user_id') || undefined;
      socket.emit('set_username', store.myName, store.myAvatarUrl || null, tag, pid, uid);
    }
  }, [store.myName, store.myAvatarUrl, store.myTag]);

  // ─── VALIDAÇÃO DE NOME DUPLICADO NA SALA/SERVIDOR ─────────────────
  useEffect(() => {
    if (!store.myName || !store.users || store.users.length === 0) return;

    const currentSocketId = socket.socket?.id;
    const myPersistentId = getOrCreatePersistentId();
    const lowerMyName = store.myName.trim().toLowerCase();

    const isDuplicate = store.users.some(
      (u: UserInfo) =>
        u.id !== currentSocketId &&
        (!myPersistentId || u.persistentId !== myPersistentId) &&
        u.name &&
        u.name.trim().toLowerCase() === lowerMyName
    );

    if (isDuplicate) {
      setLoginError(`O nome "${store.myName}" já está em uso nesta chamada/servidor por outro usuário. Escolha outro nome.`);
      setShowLogin(true);
    }
  }, [store.users, store.myName, socket.socket?.id]);

  const handleLogin = (name: string) => {
    store.setMyName(name);
    saveUsername(name);
    const pid = getOrCreatePersistentId();
    const tag = store.myTag || localStorage.getItem('concord_user_tag') || '0000';
    const uid = localStorage.getItem('concord_user_id') || undefined;
    socket.emit('set_username', name, store.myAvatarUrl || null, tag, pid, uid);
    setLoginError('');
    setShowLogin(false);
  };

  // ─── ACTIONS ─────────────────────────────────────────────────────
  const handleJoinVoice = async () => {
    if (isActiveMusicRoomState(useAppStore.getState())) {
      toast('Chamada de voz está desativada na Sala de Música.', { icon: '🎵' });
      return;
    }
    if (!store.myName || !store.myName.trim()) {
      setLoginError('Por favor, defina seu nome de usuário antes de entrar na chamada.');
      setShowLogin(true);
      return;
    }

    const currentSocketId = socket.socket?.id;
    const myPersistentId = localStorage.getItem('concord_pid');
    const lowerMyName = store.myName.trim().toLowerCase();
    const isDuplicate = store.users.some(
      (u: UserInfo) =>
        u.id !== currentSocketId &&
        (!myPersistentId || u.persistentId !== myPersistentId) &&
        u.name &&
        u.name.trim().toLowerCase() === lowerMyName
    );

    if (isDuplicate) {
      setLoginError(`O nome "${store.myName}" já está em uso nesta chamada por outro usuário.`);
      setShowLogin(true);
      return;
    }

    // Se já estiver em uma call de voz ao entrar em outra, encerra a chamada anterior e pausa o YouTube antigo
    if (store.inVoice) {
      handleLeaveVoice();
    }

    try {
      const inputDeviceId = useAudioStore.getState().selectedAudioInputId;
      const { noiseSuppression, noiseSuppressionMode } = useAudioStore.getState();
      const nsActive = noiseSuppression && noiseSuppressionMode !== 'off';
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: (inputDeviceId && inputDeviceId !== 'default') ? { exact: inputDeviceId } : undefined,
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: nsActive,
            autoGainControl: true,
            // @ts-ignore
            googNoiseSuppression: nsActive,
            googHighpassFilter: false,
          },
        });
      } catch (micErr) {
        console.warn('Microfone não encontrado ou permissão negada, entrando como ouvinte:', micErr);
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const dest = audioCtx.createMediaStreamDestination();
        stream = dest.stream;
        useAudioStore.getState().setMicMuted(true);
      }
      rawMicStreamRef.current = stream;
      const processedStream = await audio.processMicStream(stream);
      // Marcar inVoice=true ANTES de emitir join_voice para não descartar o play_youtube enviado imediatamente pelo servidor
      store.setInVoice(true);
      await rtc.joinVoice(store.myId, processedStream);
      const callRoomId = store.room?.id || roomId || 'concord';
      const callRoomName = store.room?.name || store.serverName || 'Chamada Concord';
      const callRoomCode = store.room?.code || '';
      store.setActiveCallInfo({
        roomId: callRoomId,
        roomName: callRoomName,
        code: callRoomCode,
        isServer: Boolean(store.isServer),
      });

      // Gravar servidor no histórico dos últimos servidores em que esteve em call
      if (store.isServer && (callRoomId || callRoomCode)) {
        store.recordRecentCallServer({
          id: callRoomId,
          code: callRoomCode || 'CONCORD',
          name: callRoomName,
          icon_url: store.serverIconUrl || store.room?.iconUrl,
          role: 'member',
        });
      }

      socket.emit('update_media_state', useAudioStore.getState().micMuted, useAudioStore.getState().callMuted);
      monitorSpeaking(processedStream, store.myId);

      // Fallback de segurança: o servidor já envia play_youtube ao processar join_voice com tempo exato e token.
      // Caso por algum motivo o evento não tenha iniciado o player em 900ms, dispara localmente no tempo sincronizado.
      setTimeout(() => {
        const appState = useAppStore.getState();
        if (appState.inVoice && appState.currentVideoId && appState.isPlaying && !yt.isPlayerHealthyForVideo(appState.currentVideoId)) {
          const startSecs = appState.musicStartTime
            ? Math.max(0, Math.floor((Date.now() - appState.musicStartTime) / 1000))
            : 0;
          yt.playYouTube(appState.currentVideoId, startSecs, 0, true);
        }
      }, 900);
    } catch (err) {
      store.setInVoice(false);
      console.error('Voice join error', err);
      alert('Erro ao entrar na chamada de voz. Verifique suas conexões e permissões.');
    }
  };

  handleLeaveVoice = () => {
    rtc.leaveVoice();
    audio.cleanup();
    store.setInVoice(false);
    store.setActiveCallInfo(null);
    store.setShowVideoPlayer(false);
    if (store.screenShareUserId) {
      store.setScreenShare(null);
    }
    if (store.amSharing) {
      screenShare.stopScreenShare();
    }
    // Ao sair da call, encerrar e recriar/limpar apenas o player local (sem apagar a música ativa da sala no store)
    yt.leaveVoiceLocally();
    stopSpeaking(store.myId);

    // Ensure the raw microphone stream is also stopped
    if (rawMicStreamRef.current) {
      rawMicStreamRef.current.getTracks().forEach((t: MediaStreamTrack) => t.stop());
      rawMicStreamRef.current = null;
    }
  };

  const handleLeaveMusicRoom = (options?: { skipNavigate?: boolean }) => {
    const wasViewingMusicRoom = !isHome && isActiveMusicRoomState(useAppStore.getState());
    socket.emit('leave_room');
    yt.leaveVoiceLocally();
    store.setActiveMusicRoomInfo(null);
    store.setCurrentVideoId(null);
    store.setCurrentTrackTitle(null);
    store.setCurrentRequestedBy(null);
    store.setIsPlaying(false);
    store.setMusicQueue([]);
    store.setIsMusicRoom(false);
    activeRoomMetaRef.current = null;
    if (!options?.skipNavigate && wasViewingMusicRoom) {
      store.setActiveRailContext('home');
      store.setHomeTab('hub');
      store.setActiveDmChat(null);
      store.setRoom(null);
      navigate('/');
    }
  };

  const isPipRoute = window.location.hash.startsWith('#/pip');
  const isHome = !roomId || store.activeRailContext === 'home';
  const isActiveMusicRoom = !isHome && isActiveMusicRoomState(store);
  const hasPersistentMusicRoom = Boolean(store.activeMusicRoomInfo);
  const mountMusicRoom = isActiveMusicRoom || hasPersistentMusicRoom;
  const isAwayFromVoiceCall =
    store.inVoice &&
    (isHome ||
      store.activeRailContext === 'home' ||
      (store.activeCallInfo &&
        store.activeCallInfo.roomId !== roomId &&
        store.activeCallInfo.roomId !== store.room?.id &&
        (!store.room?.code || store.activeCallInfo.code?.toUpperCase() !== store.room.code.toUpperCase())));
  const isAwayFromMusicRoom = hasPersistentMusicRoom && !isActiveMusicRoom;

  if (isPipRoute) {
    return <PiPPlayer />;
  }

  return (
    <div className={`${styles.appContainer}`}>
      {showDailyLoading && (
        <DiscordLoadingScreen 
          isReady={isAppLoaded} 
          onFinished={handleLoadingFinished} 
        />
      )}

      {showLogin && <LoginModal onLogin={handleLogin} initialError={loginError} />}

      {/* ── 1. PRIMARY SERVER RAIL (EXTREMA ESQUERDA ~72px) ── */}
      <ServerRail />

      <div className={styles.mainLayout}>
        <Sidebar
          onScreenShareClick={(id) => {
            const u = store.users.find(x => x.id === id);
            rtc.ensureRemoteScreenStream(id);
            store.setScreenShare(id, u?.name);
            audio.applyRemoteSettings();
            setTimeout(() => {
              document.querySelectorAll<HTMLAudioElement>('audio[id^="remote-screen-audio-"]').forEach((a) => {
                a.play().catch(() => {});
              });
            }, 50);
          }}
          onJoinVoice={handleJoinVoice}
          onLeaveVoice={handleLeaveVoice}
          onLeaveMusicRoom={() => handleLeaveMusicRoom()}
          onStartScreenShare={screenShare.startScreenShare}
          onStopScreenShare={screenShare.stopScreenShare}
          onCreateChannel={(name) => socket.emit('create_channel', name)}
          onEditChannel={(channelId, newName) => socket.emit('edit_channel', channelId, newName)}
          onDeleteChannel={(channelId) => socket.emit('delete_channel', channelId)}
          onUpdateServer={(serverId, newName, newIconUrl) => socket.emit('update_server', serverId, newName, newIconUrl)}
          onSetUserRole={(targetId, role) => socket.emit('set_user_role', targetId, role)}
          onSetCustomRole={(payload) => socket.emit('set_member_custom_role', payload)}
          onUpdateProfile={(name, avatarUrl) => {
            const pid = getOrCreatePersistentId();
            const tag = store.myTag || localStorage.getItem('concord_user_tag') || '0000';
            const uid = localStorage.getItem('concord_user_id') || undefined;
            socket.emit('set_username', name, avatarUrl, tag, pid, uid);
            socket.emit('update_avatar', avatarUrl);
          }}
          onAdminAction={(action, targetId) => {
            if (action === 'mute') socket.emit('admin_mute_user', targetId);
            else if (action === 'unmute') socket.emit('admin_unmute_user', targetId);
            else if (action === 'kick_voice') socket.emit('admin_kick_voice', targetId);
            else if (action === 'kick_room') socket.emit('admin_kick_room', targetId);
            else if (action === 'give_admin') socket.emit('admin_transfer_role', targetId);
            else if (action === 'local_mute') useAudioStore.getState().toggleLocalMuteUser(targetId);
          }}
        />

        {/* ── 2. VIEWPORT PRINCIPAL (HOME HUB OU CANAL/CALL) ── */}
        <div
          className={styles.homeSection}
          style={{ display: isHome && store.homeTab !== 'dm' ? 'flex' : 'none' }}
        >
          <HomeHub />
        </div>

        {mountMusicRoom && (
          <div
            className={styles.chatSection}
            style={
              isActiveMusicRoom
                ? { display: 'flex' }
                : { position: 'absolute', top: '-9999px', left: '-9999px', width: '1px', height: '1px', opacity: 0, pointerEvents: 'none', overflow: 'hidden' }
            }
          >
            <MusicRoomView
              onRequestMusic={(url, title, playNow, requesterName) => {
                const reqName = requesterName || store.myName || undefined;
                socket.emit('request_music', url, title, playNow, reqName);
              }}
              onRequestPlaylist={(payload) => {
                const reqName = payload.clientRequestedBy || store.myName || undefined;
                socket.emit('request_music_playlist', { ...payload, clientRequestedBy: reqName });
              }}
              onMusicAction={(action) => {
                socket.emit('music_action', action);
              }}
              onMusicSkipVote={(vote, roomIdOverride, tokenOverride) => {
                socket.emit('music_skip_vote', {
                  vote,
                  roomId: roomIdOverride || store.room?.id || store.activeMusicRoomInfo?.roomId,
                  token: tokenOverride,
                });
              }}
              onSendFloatingMessage={(text, clientId) => {
                socket.emit('send_music_floating_message', {
                  text,
                  roomId: store.room?.id || store.activeMusicRoomInfo?.roomId,
                  clientId,
                });
              }}
              onMusicSeek={(time) => {
                socket.emit('music_seek', time);
                yt.seekTo(time);
              }}
              onRemoveFromQueue={(token) => socket.emit('remove_from_queue', token)}
              onReorderQueue={(oldIndex, newIndex) => socket.emit('reorder_queue', oldIndex, newIndex)}
              getYtCurrentTime={yt.getCurrentTime}
              getYtDuration={yt.getDuration}
              onSetQuality={yt.setQuality}
              getYtAvailableQualities={yt.getAvailableQualities}
              getYtQuality={yt.getQuality}
              onUnlockAudio={yt.unlock}
            />
          </div>
        )}

        {!isActiveMusicRoom && (
          <>
            <div
              className={styles.chatSection}
              style={
                isHome && store.homeTab !== 'dm'
                  ? { position: 'absolute', top: '-9999px', left: '-9999px', width: '1px', height: '1px', opacity: 0, pointerEvents: 'none', overflow: 'hidden' }
                  : { display: 'flex' }
              }
            >
              <ChatPanel
                onSendMessage={(msg, type, url, filename, channelId, avatarUrl) => {
                  socket.emit('send_message', msg, type, url, filename, channelId || store.activeChannelId, avatarUrl ?? store.myAvatarUrl ?? null);
                }}
                onReaction={(messageId, emoji) => {
                  socket.emit('message_reaction' as any, messageId, emoji);
                }}
                onMusicAction={(action) => {
                  socket.emit('music_action', action);
                }}
                onMusicSeek={(time) => {
                  socket.emit('music_seek', time);
                  yt.seekTo(time);
                }}
                getYtCurrentTime={yt.getCurrentTime}
                getYtDuration={yt.getDuration}
                onSetCC={yt.setCC}
                onSetQuality={yt.setQuality}
                getYtAvailableQualities={yt.getAvailableQualities}
                getYtQuality={yt.getQuality}
                onWatchSessionStart={(data) => {
                  socket.emit('watch_session_start', data);
                }}
                onWatchSessionAction={(data) => {
                  socket.emit('watch_session_action', data);
                }}
                onWatchSessionHeartbeat={(data) => {
                  socket.emit('watch_session_heartbeat', data);
                }}
                onWatchSessionEnd={() => {
                  socket.emit('watch_session_end');
                }}
              />
            </div>

            {!isHome && (
              <div className={styles.sidePanels}>
                <MusicPanel
                  onRequestMusic={(url, title, playNow, requesterName) => {
                    if (!store.inVoice) {
                      notifyInChat('Você precisa estar em uma call de voz para colocar vídeos.');
                      return;
                    }
                    const reqName = requesterName || store.myName || undefined;
                    socket.emit('request_music', url, title, playNow, reqName);
                  }}
                  onRequestPlaylist={(payload) => {
                    if (!store.inVoice) {
                      notifyInChat('Você precisa estar em uma call de voz para adicionar playlists.');
                      return;
                    }
                    const reqName = payload.clientRequestedBy || store.myName || undefined;
                    socket.emit('request_music_playlist', { ...payload, clientRequestedBy: reqName });
                  }}
                  onRemoveFromQueue={(token) => socket.emit('remove_from_queue', token)}
                  onReorderQueue={(oldIndex, newIndex) => socket.emit('reorder_queue', oldIndex, newIndex)}
                  onWatchSessionStart={(data) => socket.emit('watch_session_start', data)}
                  inVoice={store.inVoice}
                />
                <AudioControls onUnlockAudio={yt.unlock} />
                <BroadcasterScreenPanel
                  onStopSharing={screenShare.stopScreenShare}
                  onChangeSharing={screenShare.changeScreenShare}
                  localStream={screenShare.streamRef.current}
                />
              </div>
            )}
          </>
        )}
      </div>

      <ServerActionModal />

      <ScreenSharePanel
        onClose={() => store.setScreenShare(null)}
        screenStream={store.screenShareUserId ? (rtc.remoteScreenStreams.get(store.screenShareUserId) || rtc.ensureRemoteScreenStream(store.screenShareUserId)) : null}
        onStartWatching={(broadcasterId) => socket.emit('start_watching_screen', broadcasterId)}
        onStopWatching={(broadcasterId) => socket.emit('stop_watching_screen', broadcasterId)}
      />

      <AccountModals />
      {store.viewingProfileUser && (
        <UserProfileModal
          user={store.viewingProfileUser}
          onClose={store.closeUserProfile}
        />
      )}

      <ScreenPickerModal
        isOpen={screenShare.isPickerOpen}
        onClose={screenShare.closePicker}
        onConfirm={screenShare.confirmPicker}
      />

      <ConfirmModal />
      <UpdateBanner isLoadingScreenVisible={showDailyLoading} />
      {store.isApplyingUpdate && <ModernUpdateOverlay />}

      {/* ── 3. FLOATING OVERLAY BAR (PERSISTENTE NA NAVEGAÇÃO FORA DA CALL OU SALA DE MÚSICA) ── */}
      {(isAwayFromVoiceCall || isAwayFromMusicRoom) && (
        <FloatingCallBar
          onLeaveVoice={handleLeaveVoice}
          onLeaveMusicRoom={() => handleLeaveMusicRoom()}
          onMusicAction={(action) => socket.emit('music_action', action)}
          onMusicSkipVote={(vote, roomIdOverride, tokenOverride) => {
            socket.emit('music_skip_vote', {
              vote,
              roomId: roomIdOverride || store.activeMusicRoomInfo?.roomId || store.room?.id,
              token: tokenOverride,
            });
          }}
          onToggleMic={() => {
            const next = !useAudioStore.getState().micMuted;
            useAudioStore.getState().setMicMuted(next);
            socket.emit('update_media_state', next, useAudioStore.getState().callMuted);
          }}
          onToggleDeafen={() => {
            const next = !useAudioStore.getState().callMuted;
            useAudioStore.getState().setCallMuted(next);
            socket.emit('update_media_state', useAudioStore.getState().micMuted, next);
          }}
        />
      )}

      {/* ── NOTIFICAÇÕES TOAST DO SISTEMA (QUE SOBEM DA PARTE INFERIOR) ── */}
      <Toaster
        position="bottom-center"
        toastOptions={{
          style: {
            background: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-default)',
            borderRadius: '10px',
            fontSize: '13.5px',
            boxShadow: 'var(--shadow-md)',
          },
          error: {
            style: {
              background: '#dc2626',
              color: '#ffffff',
              fontWeight: 600,
              border: '1px solid #b91c1c',
              boxShadow: 'var(--shadow-md)',
            },
            iconTheme: {
              primary: '#ffffff',
              secondary: '#dc2626',
            },
          },
        }}
      />
    </div>
  );
}
