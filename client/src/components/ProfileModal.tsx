import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import styles from './ProfileModal.module.css';
import { 
  supabase, 
  savePrefsToElectron, 
  leaveServerFromSupabase, 
  removeMyServer,
  markServerAsLeft,
  updateServerNameInSupabase,
  updateServerLogoInSupabase,
  removeLocalServerMember,
  saveUserSettingsToCloud,
  isSupabaseTableUnavailable,
  markSupabaseTableUnavailable,
  isMissingTableError
} from '../lib/supabase';
import { useAppStore } from '../stores/useAppStore';
import { useAudioStore } from '../stores/useAudioStore';
import { CustomSelect } from './CustomSelect';
import { LoginModal } from './LoginModal';
import toast from 'react-hot-toast';
import { useThemePreferences } from '../themes';
import { ThemeSettingsPanel } from './ThemeSettingsPanel';
import { buildMusicRoomInviteText } from '../utils/inviteMessage';

interface Props {
  onClose: () => void;
  onUpdate: (newName: string, newAvatar?: string) => void;
  onUpdateServer?: (serverId: string, newName?: string, newIconUrl?: string) => void;
  initialTab?: 'server' | 'profile' | 'audio';
}

export const ProfileModal: React.FC<Props> = ({ onClose, onUpdate, onUpdateServer, initialTab }) => {
  const navigate = useNavigate();
  const { 
    room, 
    isServer, 
    serverName, 
    setServerName, 
    serverIconUrl, 
    setServerIconUrl, 
    serverMembers,
    myId,
    myName, 
    myAvatarUrl,
    myRole,
    users,
    systemNotificationsEnabled,
    setSystemNotificationsEnabled
  } = useAppStore();

  const [systemNotifications, setSystemNotifications] = useState<boolean>(systemNotificationsEnabled);

  useEffect(() => {
    setSystemNotifications(systemNotificationsEnabled);
  }, [systemNotificationsEnabled]);

  const handleToggleSystemNotifications = async (enabled: boolean) => {
    setSystemNotifications(enabled);
    setSystemNotificationsEnabled(enabled);
    await saveUserSettingsToCloud({ systemNotifications: enabled, systemNotificationsExplicit: true });
    toast.success(
      enabled ? 'Notificações de sistema ativadas.' : 'Notificações de sistema desativadas.',
      { icon: enabled ? '🔔' : '🔕' }
    );
  };

  const handleToggleAutoLaunch = async (enabled: boolean) => {
    setAutoLaunch(enabled);
    if (typeof window !== 'undefined' && (window as any).electron?.setAutoLaunch) {
      try {
        await (window as any).electron.setAutoLaunch(enabled);
      } catch {}
    }
    toast.success(
      enabled ? 'Inicialização automática com o Windows ativada.' : 'Inicialização automática com o Windows desativada.',
      { icon: enabled ? '🚀' : '⏸️' }
    );
  };

  const cleanMyName = (myName || '').trim().toLowerCase();
  const myMember = serverMembers.find(m => (m.username || '').trim().toLowerCase() === cleanMyName);
  const isOwner = 
    (room?.adminIds?.includes(myId) && !room?.subOwnerIds?.includes(myId)) || 
    myMember?.role === 'owner' || 
    myRole === 'owner' || 
    users.find(u => u.id === myId)?.role === 'owner' || 
    (Boolean(room?.ownerId) && room?.ownerId === myId);

  const isSubOwner = 
    !isOwner && (
      Boolean(room?.subOwnerIds?.includes(myId)) || 
      myMember?.role === 'sub_owner' || 
      myRole === 'sub_owner' || 
      users.find(u => u.id === myId)?.role === 'sub_owner' ||
      Boolean(myMember?.customRole?.isAdmin) ||
      Boolean(users.find(u => u.id === myId)?.customRole?.isAdmin)
    );

  const canEditServer = isOwner || isSubOwner;

  const [serverEditName, setServerEditName] = useState(room?.name || serverName || '');
  const [serverEditLogo, setServerEditLogo] = useState(serverIconUrl || room?.iconUrl || '');
  const [savingServer, setSavingServer] = useState(false);
  const serverLogoInputRef = useRef<HTMLInputElement>(null);

  const initialName = myName || localStorage.getItem('concord_username') || localStorage.getItem('concord_username_v1') || '';
  const initialAvatar = myAvatarUrl || localStorage.getItem('concord_avatar_url') || '';

  const [activeTab, setActiveTab] = useState<'server' | 'profile' | 'audio'>(initialTab || (room ? 'server' : 'profile'));
  const [username, setUsername] = useState(initialName);
  const [avatarUrl, setAvatarUrl] = useState(initialAvatar);
  const [saving, setSaving] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [showLeaveConfirmModal, setShowLeaveConfirmModal] = useState(false);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [nativeVersion, setNativeVersion] = useState<string | null>(null);
  const [isWindowsStore, setIsWindowsStore] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateDownloaded, setUpdateDownloaded] = useState(false);
  const [updateKind, setUpdateKind] = useState<'ota' | 'native' | 'store' | undefined>(undefined);
  const [storeUpdateAvailable, setStoreUpdateAvailable] = useState(false);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [autoLaunch, setAutoLaunch] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Autenticação & Feedback de Convite
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const inviteTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Preferências de Tema (Preset + Modo Claro / Escuro) — estado global reativo
  const { mode: theme, preset: themePreset } = useThemePreferences();

  useEffect(() => {
    const isElectron = /electron/i.test(navigator.userAgent) || !!(window as any).electron;
    if (isElectron && (window as any).electron) {
      if ((window as any).electron.setModalActive) {
        (window as any).electron.setModalActive(true);
      }
      if ((window as any).electron.getVersionInfo) {
        (window as any).electron.getVersionInfo().then((info: any) => {
          if (!info) return;
          setAppVersion(info.webVersion || null);
          setNativeVersion(info.nativeVersion || null);
          setIsWindowsStore(Boolean(info.isWindowsStore));
        }).catch(() => {});
      } else {
        (window as any).electron.getAppVersion?.().then((v: string) => setAppVersion(v));
        (window as any).electron.isWindowsStore?.().then((isStore: boolean) => setIsWindowsStore(Boolean(isStore)));
      }
      const applyUpdateStatus = (st: { status?: string; message?: string; updateKind?: 'ota' | 'native' | 'store' }) => {
        if (!st) return;
        if (st.message) setUpdateMessage(st.message);
        if (st.updateKind) setUpdateKind(st.updateKind);
        if (st.status === 'checking') {
          setIsCheckingUpdates(true);
        } else if (st.status === 'downloaded') {
          setUpdateDownloaded(true);
          setUpdateAvailable(false);
          setStoreUpdateAvailable(false);
          setIsCheckingUpdates(false);
        } else if (st.status === 'available' || st.status === 'downloading') {
          setUpdateAvailable(true);
          setUpdateDownloaded(false);
          setStoreUpdateAvailable(false);
          setIsCheckingUpdates(false);
        } else if (st.status === 'store-update-available' || st.status === 'store-update-required') {
          setStoreUpdateAvailable(true);
          setUpdateAvailable(false);
          setUpdateDownloaded(false);
          setIsCheckingUpdates(false);
        } else if (st.status === 'not-available' || st.status === 'error' || st.status === 'disabled') {
          setUpdateAvailable(false);
          setUpdateDownloaded(false);
          setStoreUpdateAvailable(false);
          setIsCheckingUpdates(false);
        }
      };
      (window as any).electron.getUpdateStatus?.().then(applyUpdateStatus).catch(() => {});
      (window as any).electron.getAutoLaunch?.().then((enabled: boolean) => setAutoLaunch(Boolean(enabled))).catch(() => {});
      const unsubStatus = (window as any).electron.onUpdateStatus?.(applyUpdateStatus);
      const unsub = (window as any).electron.onUpdateMessage?.((msg: string) => {
        setUpdateMessage(msg);
      });
      const unsubDownloaded = (window as any).electron.onUpdateDownloaded?.((_ver: string) => {
        setUpdateDownloaded(true);
        setUpdateAvailable(false);
        setStoreUpdateAvailable(false);
        setIsCheckingUpdates(false);
      });
      return () => {
        if ((window as any).electron.setModalActive) {
          (window as any).electron.setModalActive(false);
        }
        unsubStatus?.();
        unsub?.();
        unsubDownloaded?.();
      };
    }
  }, []);

  // ── Áudio & Dispositivos ──
  const audioStore = useAudioStore();
  const {
    selectedAudioInputId,
    selectedAudioOutputId,
    setSelectedAudioInputId,
    setSelectedAudioOutputId,
    noiseSuppression,
    setNoiseSuppression,
  } = audioStore;

  // Supressão de Ruído e VAD (acesso defensivo com suporte a RNNoise e Auto VAD)
  const noiseSuppressionMode: 'rnnoise' | 'standard' | 'off' =
    (audioStore as any).noiseSuppressionMode ?? (noiseSuppression ? 'rnnoise' : 'off');

  const setNoiseSuppressionMode = (mode: 'rnnoise' | 'standard' | 'off') => {
    if (typeof (audioStore as any).setNoiseSuppressionMode === 'function') {
      (audioStore as any).setNoiseSuppressionMode(mode);
    }
    setNoiseSuppression(mode !== 'off');
    try {
      localStorage.setItem('concord_noise_mode', mode);
    } catch {}
  };

  const [localAutoSensitivity, setLocalAutoSensitivity] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('concord_auto_sensitivity');
      if (saved !== null) return saved === 'true';
      return true;
    } catch {
      return true;
    }
  });

  const autoSensitivity: boolean = (audioStore as any).autoSensitivity ?? localAutoSensitivity;

  const setAutoSensitivity = (val: boolean) => {
    if (typeof (audioStore as any).setAutoSensitivity === 'function') {
      (audioStore as any).setAutoSensitivity(val);
    }
    setLocalAutoSensitivity(val);
    try {
      localStorage.setItem('concord_auto_sensitivity', String(val));
    } catch {}
  };

  const noiseGateThreshold: number = typeof (audioStore as any).noiseGateThreshold === 'number'
    ? (audioStore as any).noiseGateThreshold
    : -45;

  const setNoiseGateThreshold = (val: number) => {
    if (typeof (audioStore as any).setNoiseGateThreshold === 'function') {
      (audioStore as any).setNoiseGateThreshold(val);
    }
  };

  // ── Qualidade Padrão de Transmissão de Tela (Discord-style) ──
  const screenShareResolution: '720p' | '1080p' | '1440p' =
    (audioStore as any).screenShareResolution ?? '1080p';
  const screenShareFps: 30 | 60 =
    (audioStore as any).screenShareFps ?? 60;
  const screenShareContentHint: 'motion' | 'detail' =
    (audioStore as any).screenShareContentHint ?? 'motion';

  const setResolution = (res: '720p' | '1080p' | '1440p') => {
    if (typeof (audioStore as any).setScreenShareResolution === 'function') {
      (audioStore as any).setScreenShareResolution(res);
    }
    try {
      localStorage.setItem('concord_screenshare_res', res);
    } catch {}
  };

  const setFps = (fps: 30 | 60) => {
    if (typeof (audioStore as any).setScreenShareFps === 'function') {
      (audioStore as any).setScreenShareFps(fps);
    }
    try {
      localStorage.setItem('concord_screenshare_fps', String(fps));
    } catch {}
  };

  const setContentHint = (hint: 'motion' | 'detail') => {
    if (typeof (audioStore as any).setScreenShareContentHint === 'function') {
      (audioStore as any).setScreenShareContentHint(hint);
    }
    try {
      localStorage.setItem('concord_screenshare_hint', hint);
    } catch {}
  };

  // ── Teclas de Atalho Globais (Keybinds) ──
  const keybindsEnabled: boolean = (audioStore as any).keybindsEnabled ?? true;
  const keybindMicMute: string = (audioStore as any).keybindMicMute || 'CommandOrControl+Shift+M';
  const keybindDeafen: string = (audioStore as any).keybindDeafen || 'CommandOrControl+Shift+D';

  const [recordingKeybind, setRecordingKeybind] = useState<'mic' | 'deafen' | null>(null);

  const formatKeybindDisplay = (acc: string): string => {
    if (!acc) return 'Nenhum';
    return acc
      .replace(/CommandOrControl/g, 'Ctrl')
      .replace(/Control/g, 'Ctrl')
      .split('+')
      .map((s) => s.trim())
      .join(' + ');
  };

  const handleToggleKeybinds = (enabled: boolean) => {
    if (typeof (audioStore as any).setKeybindsEnabled === 'function') {
      (audioStore as any).setKeybindsEnabled(enabled);
    }
    try {
      localStorage.setItem('concord_keybinds_enabled', String(enabled));
    } catch {}
    if (typeof window !== 'undefined' && (window as any).electron?.setKeybinds) {
      (window as any).electron.setKeybinds({ keybindsEnabled: enabled });
    }
    toast.success(enabled ? 'Atalhos globais ativados.' : 'Atalhos globais desativados.');
  };

  const handleResetKeybinds = () => {
    const defaultMic = 'CommandOrControl+Shift+M';
    const defaultDeafen = 'CommandOrControl+Shift+D';

    if (typeof (audioStore as any).setKeybindMicMute === 'function') {
      (audioStore as any).setKeybindMicMute(defaultMic);
    }
    if (typeof (audioStore as any).setKeybindDeafen === 'function') {
      (audioStore as any).setKeybindDeafen(defaultDeafen);
    }
    try {
      localStorage.setItem('concord_keybind_mute', defaultMic);
      localStorage.setItem('concord_keybind_deafen', defaultDeafen);
    } catch {}
    if (typeof window !== 'undefined' && (window as any).electron?.setKeybinds) {
      (window as any).electron.setKeybinds({
        keybindMicMute: defaultMic,
        keybindDeafen: defaultDeafen,
      });
    }
    toast.success('Atalhos restaurados para o padrão.');
  };

  // Carrega atalhos persistidos no Electron no mount
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).electron?.getKeybinds) {
      (window as any).electron.getKeybinds().then((res: any) => {
        if (res) {
          if (res.keybindMicMute && typeof (audioStore as any).setKeybindMicMute === 'function') {
            (audioStore as any).setKeybindMicMute(res.keybindMicMute);
          }
          if (res.keybindDeafen && typeof (audioStore as any).setKeybindDeafen === 'function') {
            (audioStore as any).setKeybindDeafen(res.keybindDeafen);
          }
          if (typeof res.keybindsEnabled === 'boolean' && typeof (audioStore as any).setKeybindsEnabled === 'function') {
            (audioStore as any).setKeybindsEnabled(res.keybindsEnabled);
          }
        }
      }).catch(() => {});
    }
  }, []);

  // Gravação de atalhos por teclado
  useEffect(() => {
    if (!recordingKeybind) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setRecordingKeybind(null);
        return;
      }

      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
        return;
      }

      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');

      let keyName = '';
      if (e.code.startsWith('Key')) {
        keyName = e.code.replace('Key', '').toUpperCase();
      } else if (e.code.startsWith('Digit')) {
        keyName = e.code.replace('Digit', '');
      } else if (/^F\d{1,2}$/i.test(e.code)) {
        keyName = e.code.toUpperCase();
      } else if (e.code === 'Space') {
        keyName = 'Space';
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        keyName = e.code.replace('Arrow', '');
      } else if (['Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.code)) {
        keyName = e.code;
      } else if (e.key.length === 1) {
        keyName = e.key.toUpperCase();
      } else {
        keyName = e.key;
      }

      if (!keyName) return;
      parts.push(keyName);

      const accelerator = parts.join('+');

      if (recordingKeybind === 'mic') {
        if (typeof (audioStore as any).setKeybindMicMute === 'function') {
          (audioStore as any).setKeybindMicMute(accelerator);
        }
        try {
          localStorage.setItem('concord_keybind_mute', accelerator);
        } catch {}
        if (typeof window !== 'undefined' && (window as any).electron?.setKeybinds) {
          (window as any).electron.setKeybinds({ keybindMicMute: accelerator });
        }
        toast.success(`Atalho do Microfone definido: ${formatKeybindDisplay(accelerator)}`);
      } else if (recordingKeybind === 'deafen') {
        if (typeof (audioStore as any).setKeybindDeafen === 'function') {
          (audioStore as any).setKeybindDeafen(accelerator);
        }
        try {
          localStorage.setItem('concord_keybind_deafen', accelerator);
        } catch {}
        if (typeof window !== 'undefined' && (window as any).electron?.setKeybinds) {
          (window as any).electron.setKeybinds({ keybindDeafen: accelerator });
        }
        toast.success(`Atalho de Ensurdecer definido: ${formatKeybindDisplay(accelerator)}`);
      }

      setRecordingKeybind(null);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [recordingKeybind, audioStore]);

  const [inputDevices, setInputDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [outputDevices, setOutputDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [isTestingMic, setIsTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);

  const loadDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      let devs = await navigator.mediaDevices.enumerateDevices();
      if (!devs.some(d => d.label)) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach(t => t.stop());
          devs = await navigator.mediaDevices.enumerateDevices();
        } catch {
          // Permissão não concedida
        }
      }

      const inputs = devs
        .filter(d => d.kind === 'audioinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Microfone ${i + 1}`,
        }));

      const outputs = devs
        .filter(d => d.kind === 'audiooutput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Dispositivo de Saída ${i + 1}`,
        }));

      setInputDevices(inputs);
      setOutputDevices(outputs);
    } catch (err) {
      console.warn('Erro ao enumerar dispositivos de áudio:', err);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'audio') {
      loadDevices();
    }
  }, [activeTab, loadDevices]);

  const stopMicTest = useCallback(() => {
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach(t => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setIsTestingMic(false);
    setMicLevel(0);
  }, []);

  const startMicTest = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: (selectedAudioInputId && selectedAudioInputId !== 'default') ? { exact: selectedAudioInputId } : undefined,
        }
      });
      micStreamRef.current = stream;

      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      setIsTestingMic(true);

      const updateMeter = () => {
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += dataArray[i];
        }
        const avg = sum / bufferLength;
        const normalized = Math.min(100, Math.round((avg / 128) * 100));
        setMicLevel(normalized);
        animFrameRef.current = requestAnimationFrame(updateMeter);
      };

      updateMeter();
    } catch (err) {
      console.error('Erro ao testar microfone:', err);
      toast.error('Não foi possível acessar o microfone.');
    }
  };

  const handleMicChange = (id: string) => {
    setSelectedAudioInputId(id);
    savePrefsToElectron({ concord_audio_input: id });
    if (isTestingMic) {
      stopMicTest();
    }
  };

  const handleHeadsetChange = (id: string) => {
    setSelectedAudioOutputId(id);
    savePrefsToElectron({ concord_audio_output: id });
  };

  const testHeadset = async () => {
    try {
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, audioCtx.currentTime);
      osc.frequency.setValueAtTime(880, audioCtx.currentTime + 0.12);

      gain.gain.setValueAtTime(0.25, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.45);

      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (selectedAudioOutputId && selectedAudioOutputId !== 'default' && typeof (audioCtx as any).setSinkId === 'function') {
        await (audioCtx as any).setSinkId(selectedAudioOutputId);
      }

      osc.start();
      osc.stop(audioCtx.currentTime + 0.5);
      toast.success('Tocando som de teste no headset...');
    } catch (err) {
      console.warn('Erro ao testar headset:', err);
    }
  };

  const handleClose = useCallback(() => {
    stopMicTest();
    onClose();
  }, [stopMicTest, onClose]);

  // Fechar modal ao pressionar a tecla ESC
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showLeaveConfirmModal) {
          setShowLeaveConfirmModal(false);
          return;
        }
        if (showSignOutConfirm) {
          setShowSignOutConfirm(false);
          return;
        }
        if (showAuthModal) {
          setShowAuthModal(false);
          return;
        }
        handleClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showLeaveConfirmModal, showSignOutConfirm, showAuthModal, handleClose]);

  useEffect(() => {
    return () => {
      stopMicTest();
    };
  }, [stopMicTest]);

  // Carregar dados de autenticação e perfil
  const checkAuthAndProfile = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      setCurrentUser(user);
      if (user) {
        const meta = user.user_metadata || {};
        const localAvatar = localStorage.getItem('concord_avatar_url');

        const { data } = await supabase
          .from('profiles')
          .select('username, avatar_url')
          .eq('id', user.id)
          .maybeSingle();

        const resolvedUsername = data?.username || meta.display_name || meta.username;
        if (resolvedUsername) {
          setUsername(resolvedUsername);
        }

        const resolvedAvatar = data?.avatar_url || meta.avatar_url || localAvatar || null;
        if (resolvedAvatar) {
          setAvatarUrl(resolvedAvatar);
          localStorage.setItem('concord_avatar_url', resolvedAvatar);
          useAppStore.getState().setMyAvatarUrl(resolvedAvatar);
          savePrefsToElectron({ concord_avatar_url: resolvedAvatar });

          // Sincroniza consistentemente em background caso alguma fonte remota esteja desatualizada
          if (!data?.avatar_url && resolvedAvatar) {
            try {
              await supabase
                .from('profiles')
                .upsert({
                  id: user.id,
                  username: resolvedUsername || cleanMyName || 'Usuário',
                  avatar_url: resolvedAvatar,
                  updated_at: new Date().toISOString(),
                });
            } catch (err) {
              console.warn('[ProfileModal] Erro ao sincronizar avatar em public.profiles:', err);
            }
          }

          if (!meta.avatar_url && resolvedAvatar) {
            try {
              await supabase.auth.updateUser({
                data: { avatar_url: resolvedAvatar },
              });
            } catch (err) {
              console.warn('[ProfileModal] Erro ao sincronizar avatar em user_metadata:', err);
            }
          }
        }
      }
    } catch (err) {
      console.warn('Erro ao carregar perfil/sessão:', err);
    }
  }, [cleanMyName]);

  useEffect(() => {
    checkAuthAndProfile();
  }, [checkAuthAndProfile]);

  // Limpeza de timeout de convite
  useEffect(() => {
    return () => {
      if (inviteTimeoutRef.current) {
        clearTimeout(inviteTimeoutRef.current);
      }
    };
  }, []);

  const handleSignOut = async () => {
    try {
      await supabase.auth.signOut();
      setCurrentUser(null);
      toast.success('Desconectado com sucesso! Você agora está em modo visitante.');
    } catch (err) {
      console.warn('Erro ao desconectar:', err);
      toast.error('Erro ao desconectar.');
    }
  };

  const handleAfterLogin = (loggedInName: string) => {
    setShowAuthModal(false);
    setUsername(loggedInName);
    const updatedAvatar = localStorage.getItem('concord_avatar_url');
    if (updatedAvatar) {
      setAvatarUrl(updatedAvatar);
    }
    checkAuthAndProfile();
    onUpdate(loggedInName, updatedAvatar || undefined);
    toast.success(`Conta permanente vinculada como ${loggedInName}!`);
  };

  // ── AÇÕES DO SERVIDOR (PROTÓTIPO) ──
  const handleCopyInvite = () => {
    if (!room) return;
    const isMusic = Boolean(room.isMusicRoom || room.code?.toUpperCase().startsWith('MUS-'));
    const isElectron = /electron/i.test(navigator.userAgent) || !!(window as any).electron;
    const baseUrl = isElectron ? 'https://concord-repo.pages.dev' : window.location.origin;
    const inviteMessage = isMusic
      ? buildMusicRoomInviteText({ id: room.id, code: room.code, name: room.name })
      : `Você foi convidado para ${(room.isServer || isServer) ? 'um servidor' : 'uma sala'} no Concord! Acesse o link abaixo para entrar:\n${baseUrl}\nCódigo de convite: ${room.code}`;

    const triggerSuccess = () => {
      setInviteCopied(true);
      toast.success('Link de convite copiado!');
      if (inviteTimeoutRef.current) clearTimeout(inviteTimeoutRef.current);
      inviteTimeoutRef.current = setTimeout(() => {
        setInviteCopied(false);
      }, 2500);
    };

    if ((window as any).electron?.copyToClipboard) {
      (window as any).electron.copyToClipboard(inviteMessage);
      triggerSuccess();
    } else {
      navigator.clipboard.writeText(inviteMessage).then(triggerSuccess).catch(() => {
        toast.error('Erro ao copiar link');
      });
    }
  };

  const handleCopyCode = () => {
    if (!room?.code) return;
    if ((window as any).electron?.copyToClipboard) {
      (window as any).electron.copyToClipboard(room.code);
      toast.success('Código copiado!');
    } else {
      navigator.clipboard.writeText(room.code).then(() => {
        toast.success('Código copiado!');
      });
    }
  };

  const handleBackToMenu = () => {
    handleClose();
    useAppStore.getState().setRoom(null);
    navigate('/');
    toast.success('Voltando ao Menu Principal...');
  };

  const handleConfirmLeave = () => {
    if (!room) return;
    setIsLeaving(true);
    const roomId = room.id;
    const roomCode = room.code;
    const wasServer = room.isServer || isServer;

    // 1. Ação otimista instantânea (0ms)
    if (wasServer) {
      removeMyServer(roomId);
      if (roomCode) removeMyServer(roomCode);
      markServerAsLeft(roomId, roomCode);
    }
    setShowLeaveConfirmModal(false);
    handleClose();
    useAppStore.getState().setRoom(null);
    useAppStore.getState().setActiveRailContext('home');
    navigate('/');
    toast.success(wasServer ? 'Você saiu do servidor.' : 'Você saiu da sala.');

    // 2. Limpeza no Supabase em segundo plano
    if (wasServer) {
      leaveServerFromSupabase(roomId, myName, myId, roomCode).catch((err) => {
        console.warn('Erro ao sair do servidor em segundo plano:', err);
      });
    }
  };

  // ── SALVAR PERFIL ──
  const handleAvatarFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      toast.error('A imagem deve ter no máximo 8MB!');
      return;
    }

    const reader = new FileReader();
    reader.onload = (loadEvent) => {
      const src = loadEvent.target?.result as string;
      if (!src) return;

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 256;
        let w = img.width;
        let h = img.height;
        if (w > h) {
          if (w > maxDim) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          }
        } else {
          if (h > maxDim) {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const compressed = canvas.toDataURL('image/jpeg', 0.88);
          setAvatarUrl(compressed);
        } else {
          setAvatarUrl(src);
        }
        toast.success('Imagem selecionada! Clique em "Salvar Alterações" para confirmar.');
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = username.trim();
    if (!cleanName || cleanName.length < 2) {
      toast.error('O apelido deve ter pelo menos 2 caracteres.');
      return;
    }

    // Capturar nome antigo ANTES de salvar, para poder limpar entradas anônimas no Supabase
    const oldName = myName?.trim() || '';

    setSaving(true);
    try {
      useAppStore.getState().setMyName(cleanName);
      useAppStore.getState().setMyAvatarUrl(avatarUrl || null);

      localStorage.setItem('concord_username', cleanName);
      localStorage.setItem('concord_username_v1', cleanName);
      localStorage.setItem('concord_is_custom_profile', 'true');
      if (avatarUrl) {
        localStorage.setItem('concord_avatar_url', avatarUrl);
      } else {
        localStorage.removeItem('concord_avatar_url');
      }

      await savePrefsToElectron({
        concord_username: cleanName,
        concord_avatar_url: avatarUrl || '',
      });

      // Gravação no Supabase: persiste diretamente na tabela profiles para usuários autenticados
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { error: profileError } = await supabase
            .from('profiles')
            .upsert({
              id: user.id,
              username: cleanName,
              avatar_url: avatarUrl || null,
              updated_at: new Date().toISOString(),
            });

          if (profileError) {
            console.error('[Supabase] Erro ao persistir perfil no banco:', profileError);
          }

          // Sincroniza consistentemente em auth.users.user_metadata
          try {
            await supabase.auth.updateUser({
              data: {
                username: cleanName,
                display_name: cleanName,
                avatar_url: avatarUrl || null,
              },
            });
          } catch (metaErr) {
            console.warn('[Supabase] Erro ao sincronizar user_metadata:', metaErr);
          }

          // Se estiver conectado em um servidor, atualiza o nome e avatar de membro pelo user_id
          if (room?.id && (room.isServer || isServer) && !isSupabaseTableUnavailable('server_members')) {
            const { error: memUpErr } = await supabase
              .from('server_members')
              .update({
                username: cleanName,
                avatar_url: avatarUrl || null,
              })
              .eq('server_id', room.id)
              .eq('user_id', user.id);

            if (memUpErr && isMissingTableError(memUpErr)) {
              markSupabaseTableUnavailable('server_members');
            } else if (oldName && oldName.toLowerCase() !== cleanName.toLowerCase()) {
              // Limpar linhas com o nome antigo para eliminar o "membro offline fantasma"
              try {
                await supabase
                  .from('server_members')
                  .delete()
                  .eq('server_id', room.id)
                  .ilike('username', oldName);
                console.log(`[ProfileModal] Removidas entradas com nome antigo "${oldName}" do servidor.`);
              } catch (ghostErr) {
                console.warn('[ProfileModal] Erro ao limpar membro fantasma:', ghostErr);
              }
            }
          }
        } else {
          // Usuário sem login: limpar membro antigo anônimo no Supabase
          if (room?.id && (room.isServer || isServer) && oldName && oldName.toLowerCase() !== cleanName.toLowerCase() && !isSupabaseTableUnavailable('server_members')) {
            try {
              const { error: delErr } = await supabase
                .from('server_members')
                .delete()
                .eq('server_id', room.id)
                .ilike('username', oldName)
                .is('user_id', null);
              if (delErr && isMissingTableError(delErr)) {
                markSupabaseTableUnavailable('server_members');
              }
            } catch (ghostErr) {
              console.warn('[ProfileModal] Erro ao limpar membro fantasma anônimo:', ghostErr);
            }
          }
        }
      } catch (dbErr) {
        console.warn('[Supabase] Erro na sincronização remota do perfil:', dbErr);
      }

      // Remover do cache local e atualizar lista de membros no store imediatamente
      if (oldName && oldName.toLowerCase() !== cleanName.toLowerCase()) {
        if (room?.id) {
          removeLocalServerMember(room.id, oldName);
        }
        useAppStore.getState().setServerMembers((prev) =>
          prev.map((m) =>
            m.username.toLowerCase() === oldName.toLowerCase()
              ? { ...m, username: cleanName, avatarUrl: avatarUrl ?? m.avatarUrl }
              : m
          )
        );
      }

      await saveUserSettingsToCloud({ systemNotifications, theme, themePreset });
      onUpdate(cleanName, avatarUrl);
      toast.success('Perfil atualizado e salvo com sucesso!');
      handleClose();
    } catch (err) {
      console.error('Save profile error:', err);
      toast.error('Erro ao salvar o perfil.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckUpdates = () => {
    if (isCheckingUpdates) return;
    setIsCheckingUpdates(true);
    setUpdateMessage('Verificando atualizações...');
    (window as any).electron?.checkForUpdates?.();
    setTimeout(() => {
      setIsCheckingUpdates(false);
    }, 6000);
  };

  return createPortal(
    <>
      <div className={styles.overlay} onClick={handleClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Modal Header matching prototype */}
        <div className={styles.modalHeader}>
          <div className={styles.modalHeaderLeft}>
            <div className={styles.modalHeaderIcon}>
              <i className="fa-solid fa-gear"></i>
            </div>
            <div className={styles.modalHeaderTitles}>
              <h3 className={styles.modalTitle}>Configurações</h3>
              <p className={styles.modalSubtitle}>Opções do servidor e conta</p>
            </div>
          </div>
          <button type="button" className={styles.closeBtn} onClick={handleClose}>
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Tab Selector */}
        <div className={styles.tabContainer}>
          {room && (
            <button
              type="button"
              className={`${styles.tabBtn} ${activeTab === 'server' ? styles.tabBtnActive : ''}`}
              onClick={() => {
                stopMicTest();
                setActiveTab('server');
              }}
            >
              <i className="fa-solid fa-server"></i>
              <span>Servidor</span>
            </button>
          )}
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === 'profile' ? styles.tabBtnActive : ''}`}
            onClick={() => {
              stopMicTest();
              setActiveTab('profile');
            }}
          >
            <i className="fa-solid fa-user"></i>
            <span>Meu Perfil</span>
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === 'audio' ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab('audio')}
          >
            <i className="fa-solid fa-headphones"></i>
            <span>Voz e Áudio</span>
          </button>
        </div>

        {/* ══ ABA 1: SERVIDOR (PROTÓTIPO EXATO) ══ */}
        {activeTab === 'server' && room && (
          <div className={styles.serverSection}>
            {/* Server Info Box */}
            <div className={styles.serverInfoBox}>
              <div>
                <p className={styles.serverInfoLabel}>Identificador do Servidor</p>
                <p className={styles.serverInfoCode} onClick={handleCopyCode} title="Clique para copiar">
                  <span>{room.code}</span>
                  <i className="fa-solid fa-copy" style={{ fontSize: '11px', color: 'var(--text-muted)' }}></i>
                </p>
              </div>
              <span className={styles.serverBadge}>
                {room.name || serverName || 'Concord'}
              </span>
            </div>

            {/* Personalização do Servidor (Nome e Foto) */}
            <form onSubmit={async (e) => {
              e.preventDefault();
              if (!room?.id) return;
              const cleanName = serverEditName.trim();
              if (isOwner && (!cleanName || cleanName.length < 2)) {
                toast.error('O nome do servidor deve ter pelo menos 2 caracteres.');
                return;
              }
              setSavingServer(true);
              try {
                if (isOwner && cleanName && cleanName !== (room.name || serverName)) {
                  await updateServerNameInSupabase(room.id, cleanName);
                  setServerName(cleanName);
                }
                if (serverEditLogo && serverEditLogo !== (room.iconUrl || serverIconUrl)) {
                  await updateServerLogoInSupabase(room.id, serverEditLogo);
                  setServerIconUrl(serverEditLogo);
                }
                if (onUpdateServer) {
                  onUpdateServer(room.id, isOwner ? (cleanName || undefined) : undefined, serverEditLogo || undefined);
                }
                toast.success('Servidor atualizado com sucesso!');
              } catch (err) {
                console.error('Update server error:', err);
                toast.error('Erro ao atualizar servidor.');
              } finally {
                setSavingServer(false);
              }
            }} className={styles.serverCustomizationBox}>
              <p className={styles.serverInfoLabel}>Personalização do Servidor</p>
              <div className={styles.serverLogoRow}>
                <input 
                  type="file" 
                  ref={serverLogoInputRef} 
                  style={{ display: 'none' }} 
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 8 * 1024 * 1024) {
                      toast.error('A imagem deve ter no máximo 8MB!');
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = (loadEvent) => {
                      const src = loadEvent.target?.result as string;
                      if (!src) return;
                      const img = new Image();
                      img.onload = () => {
                        const canvas = document.createElement('canvas');
                        const maxDim = 256;
                        let w = img.width;
                        let h = img.height;
                        if (w > h) {
                          if (w > maxDim) { h = Math.round((h * maxDim) / w); w = maxDim; }
                        } else {
                          if (h > maxDim) { w = Math.round((w * maxDim) / h); h = maxDim; }
                        }
                        canvas.width = w;
                        canvas.height = h;
                        const ctx = canvas.getContext('2d');
                        if (ctx) {
                          ctx.drawImage(img, 0, 0, w, h);
                          setServerEditLogo(canvas.toDataURL('image/jpeg', 0.88));
                        } else {
                          setServerEditLogo(src);
                        }
                        toast.success('Imagem da logo selecionada! Clique em "Salvar Alterações" para confirmar.');
                      };
                      img.src = src;
                    };
                    reader.readAsDataURL(file);
                  }}
                  disabled={!canEditServer}
                />
                <div 
                  className={styles.serverLogoCircle}
                  onClick={() => canEditServer && serverLogoInputRef.current?.click()}
                  title={canEditServer ? "Clique para alterar a foto do servidor" : "Apenas Donos ou Sub Donos podem alterar a foto"}
                  style={{ cursor: canEditServer ? 'pointer' : 'default' }}
                >
                  {serverEditLogo ? (
                    <img src={serverEditLogo} alt="Logo" className={styles.serverLogoImg} />
                  ) : (
                    <span className={styles.serverLogoFallback}>
                      {(serverEditName || room.name || 'S').charAt(0).toUpperCase()}
                    </span>
                  )}
                  {canEditServer && (
                    <div className={styles.avatarHoverOverlay}>
                      <i className="fa-solid fa-camera" style={{ fontSize: '16px' }} />
                    </div>
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <input
                    type="text"
                    className={styles.serverNameInput}
                    value={serverEditName}
                    onChange={(e) => setServerEditName(e.target.value)}
                    maxLength={40}
                    disabled={!isOwner}
                    placeholder={isOwner ? "Nome do Servidor" : "Nome do Servidor (Apenas Dono)"}
                    title={isOwner ? "Nome do Servidor" : "Apenas o Dono pode alterar o nome do servidor"}
                  />
                </div>
              </div>

              {canEditServer && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4px' }}>
                  <button 
                    type="submit" 
                    className={styles.serverSaveBtn}
                    disabled={savingServer || (isOwner && !serverEditName.trim())}
                  >
                    {savingServer ? 'Salvando...' : 'Salvar Alterações'}
                  </button>
                </div>
              )}
            </form>

            {/* Actions List */}
            <div className={styles.actionsGroup}>
              <p className={styles.actionsTitle}>Ações do Servidor</p>

              {/* Convidar Amigos com feedback dinâmico */}
              <button
                type="button"
                onClick={handleCopyInvite}
                className={`${styles.actionBtn} ${inviteCopied ? styles.actionBtnSuccess : ''}`}
                title="Copiar link e código de convite"
              >
                <span className={styles.actionBtnContent}>
                  <i 
                    className={`fa-solid ${inviteCopied ? 'fa-check' : 'fa-link'}`} 
                    style={{ 
                      color: inviteCopied ? 'var(--success-color)' : 'var(--accent-primary)',
                      transition: 'all 0.2s ease',
                      transform: inviteCopied ? 'scale(1.1)' : 'scale(1)'
                    }}
                  />
                  <span style={{ color: inviteCopied ? 'var(--success-text)' : undefined, fontWeight: inviteCopied ? 600 : undefined }}>
                    {inviteCopied ? 'Convite Copiado!' : 'Convidar Amigos'}
                  </span>
                </span>
                <i 
                  className={`fa-solid ${inviteCopied ? 'fa-circle-check' : 'fa-chevron-right'}`} 
                  style={{ 
                    fontSize: '11px', 
                    color: inviteCopied ? 'var(--success-color)' : 'var(--text-muted)',
                    transition: 'all 0.2s ease'
                  }} 
                />
              </button>

              {/* Voltar ao Menu */}
              <button
                type="button"
                onClick={handleBackToMenu}
                className={styles.actionBtn}
              >
                <span className={styles.actionBtnContent}>
                  <i className="fa-solid fa-house" style={{ color: 'var(--text-muted)' }}></i>
                  <span>Voltar ao Menu</span>
                </span>
                <i className="fa-solid fa-chevron-right" style={{ fontSize: '11px', color: 'var(--text-faint)' }}></i>
              </button>

              {/* Sair do Servidor */}
              <button
                type="button"
                onClick={() => setShowLeaveConfirmModal(true)}
                className={styles.actionBtnDanger}
                disabled={isLeaving}
              >
                <span className={styles.actionBtnContent}>
                  <i className="fa-solid fa-arrow-right-from-bracket"></i>
                  <span>{isLeaving ? 'Saindo...' : (room.isServer || isServer ? 'Sair do Servidor' : 'Sair da Sala')}</span>
                </span>
                <i className="fa-solid fa-chevron-right" style={{ fontSize: '11px', opacity: 0.7 }}></i>
              </button>
            </div>
          </div>
        )}

        {/* ══ ABA 2: MEU PERFIL ══ */}
        {activeTab === 'profile' && (
          <form onSubmit={handleSaveProfile} className={styles.form}>
            {/* Status de Conexão / Autenticação */}
            <div className={styles.authStatusCard}>
              {currentUser ? (
                <div className={styles.authStatusConnected}>
                  <div className={styles.authStatusHeader}>
                    <div className={styles.authBadgeSuccess}>
                      <i className="fa-solid fa-circle-check" />
                      <span>Conta Permanente Conectada</span>
                    </div>
                    <button
                      type="button"
                      className={styles.authSignOutBtn}
                      onClick={() => setShowSignOutConfirm(true)}
                      title="Desconectar conta e voltar para modo visitante"
                    >
                      <i className="fa-solid fa-arrow-right-from-bracket" />
                      <span>Sair</span>
                    </button>
                  </div>
                  <p className={styles.authStatusEmail}>
                    Vinculado ao e-mail: <strong>{currentUser.email || 'Conta permanente'}</strong>
                  </p>
                </div>
              ) : (
                <div className={styles.authStatusGuest}>
                  <div className={styles.authStatusHeader}>
                    <div className={styles.authBadgeWarning}>
                      <i className="fa-solid fa-shield-halved" />
                      <span>Modo Visitante / Convidado</span>
                    </div>
                    <span className={styles.authStatusHint}>Não Logado</span>
                  </div>
                  <p className={styles.authStatusDesc}>
                    Você está navegando com uma sessão temporária. Seu apelido e servidores estão salvos apenas no armazenamento local deste computador.
                  </p>
                  <button
                    type="button"
                    className={styles.authLoginBtn}
                    onClick={() => setShowAuthModal(true)}
                  >
                    <i className="fa-solid fa-arrow-right-to-bracket" />
                    <span>Entrar com conta permanente</span>
                  </button>
                </div>
              )}
            </div>

            <div className={styles.avatarPreviewArea}>
              <div
                className={styles.avatarCircle}
                onClick={() => fileInputRef.current?.click()}
                title="Clique para alterar a foto de perfil"
              >
                {avatarUrl ? (
                  <img src={avatarUrl} alt="Avatar" className={styles.avatarImg} />
                ) : (
                  <span className={styles.avatarInitial}>{username.charAt(0).toUpperCase() || '?'}</span>
                )}
                <div className={styles.avatarHoverOverlay}>
                  <i className="fa-solid fa-camera" style={{ fontSize: '18px', marginBottom: '4px' }}></i>
                  <span>Alterar</span>
                </div>
              </div>
            </div>

            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleAvatarFileChange}
            />

            <div className={styles.inputGroup}>
              <label className={styles.label}>Seu Apelido / Nome de Usuário</label>
              <input
                type="text"
                className={styles.input}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Digite seu nome..."
                maxLength={32}
              />
            </div>

            {/* Tema e Aparência — Preset de Tema + Modo (Escuro / Claro) */}
            <ThemeSettingsPanel />

            {/* Notificações do Sistema no Chat */}
            <div className={styles.notificationSection}>
              <label className={styles.label}>Notificações do Sistema</label>
              <div
                className={`${styles.checkboxCard} ${systemNotifications ? styles.checkboxCardActive : ''}`}
                onClick={() => handleToggleSystemNotifications(!systemNotifications)}
                role="button"
                tabIndex={0}
              >
                <div className={styles.checkboxInfo}>
                  <div className={styles.checkboxTitleRow}>
                    <i className={`fa-solid ${systemNotifications ? 'fa-bell' : 'fa-bell-slash'} ${styles.notificationIcon}`} />
                    <span className={styles.checkboxTitle}>Mensagens do Sistema no Chat</span>
                  </div>
                  <span className={styles.checkboxDescription}>
                    Exibir alertas e avisos automáticos do sistema no chat (como alterações de cargos e avisos operacionais).
                  </span>
                </div>
                <div className={`${styles.switch} ${systemNotifications ? styles.switchOn : ''}`}>
                  <div className={styles.switchHandle} />
                </div>
              </div>
            </div>

            {/* Inicialização com o Windows (Desktop) */}
            {appVersion && (
              <div className={styles.notificationSection}>
                <label className={styles.label}>Inicialização do Sistema</label>
                <div
                  className={`${styles.checkboxCard} ${autoLaunch ? styles.checkboxCardActive : ''}`}
                  onClick={() => handleToggleAutoLaunch(!autoLaunch)}
                  role="button"
                  tabIndex={0}
                >
                  <div className={styles.checkboxInfo}>
                    <div className={styles.checkboxTitleRow}>
                      <i className={`fa-brands fa-windows ${styles.notificationIcon}`} />
                      <span className={styles.checkboxTitle}>Iniciar com o Windows</span>
                    </div>
                    <span className={styles.checkboxDescription}>
                      Abrir o Concord automaticamente em segundo plano ao ligar o computador.
                    </span>
                  </div>
                  <div className={`${styles.switch} ${autoLaunch ? styles.switchOn : ''}`}>
                    <div className={styles.switchHandle} />
                  </div>
                </div>
              </div>
            )}

            <button type="submit" className={styles.saveBtn} disabled={saving || !username.trim()}>
              {saving ? 'Salvando...' : 'Salvar Alterações'}
            </button>

            {appVersion && (
              <div className={styles.systemSection}>
                <div className={styles.systemInfo}>
                  <span className={styles.systemLabel}>
                    Concord Desktop v{appVersion}
                    {nativeVersion && nativeVersion !== appVersion ? ` · Core v${nativeVersion}` : ''}
                    {isWindowsStore ? ' (Microsoft Store)' : ''}
                  </span>
                  <span className={styles.systemStatusText}>
                    {updateMessage ||
                      (updateDownloaded
                        ? 'Atualização pronta para aplicar!'
                        : updateAvailable
                          ? 'Baixando atualização...'
                          : storeUpdateAvailable
                            ? 'Atualização disponível na Microsoft Store'
                            : 'Aplicativo atualizado')}
                  </span>
                </div>
                {updateDownloaded ? (
                  <button
                    type="button"
                    className={styles.updateAppBtn}
                    onClick={() => {
                      useAppStore.getState().setIsApplyingUpdate(true);
                      handleClose();
                      setTimeout(() => {
                        (window as any).electron?.installUpdate?.();
                      }, updateKind === 'ota' ? 350 : 1200);
                    }}
                    title="Aplicar a nova versão do Concord"
                  >
                    <i className="fa-solid fa-rotate-right"></i>
                    <span>{updateKind === 'ota' ? 'Atualizar Agora' : 'Reiniciar para Atualizar'}</span>
                  </button>
                ) : storeUpdateAvailable ? (
                  <button
                    type="button"
                    className={styles.updateAppBtn}
                    onClick={() => {
                      (window as any).electron?.openStoreUpdate?.();
                    }}
                    title="Abrir a página do Concord na Microsoft Store para atualizar"
                  >
                    <i className="fa-brands fa-microsoft"></i>
                    <span>Atualizar na Store</span>
                  </button>
                ) : updateAvailable ? (
                  <button
                    type="button"
                    className={styles.updateAppBtn}
                    disabled
                    style={{ opacity: 0.7, cursor: 'not-allowed' }}
                  >
                    <i className="fa-solid fa-circle-notch fa-spin"></i>
                    <span>Baixando atualização...</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.checkUpdateBtn}
                    onClick={handleCheckUpdates}
                    disabled={isCheckingUpdates}
                    title="Verificar atualizações do Concord"
                  >
                    <i className={`fa-solid ${isCheckingUpdates ? 'fa-arrows-rotate fa-spin' : 'fa-rotate-right'}`}></i>
                    <span>{isCheckingUpdates ? 'Verificando...' : 'Verificar atualizações'}</span>
                  </button>
                )}
              </div>
            )}
          </form>
        )}

        {/* ══ ABA 3: VOZ E ÁUDIO ══ */}
        {activeTab === 'audio' && (
          <div className={styles.audioSection}>
            <div className={styles.inputGroup}>
              <label className={styles.label}>Dispositivo de Microfone</label>
              <CustomSelect
                value={selectedAudioInputId || 'default'}
                options={[
                  { value: 'default', label: 'Padrão do Sistema' },
                  ...inputDevices.map((d) => ({ value: d.deviceId, label: d.label }))
                ]}
                onChange={handleMicChange}
                icon="microphone"
                placeholder="Selecione o microfone..."
              />
            </div>

            <div className={styles.inputGroup}>
              <label className={styles.label}>Teste de Microfone</label>
              <div className={styles.micMeterContainer}>
                <div className={styles.micMeterFill} style={{ width: `${micLevel}%` }} />
              </div>
              <button
                type="button"
                className={styles.audioActionBtn}
                onClick={isTestingMic ? stopMicTest : startMicTest}
              >
                <i className={`fa-solid ${isTestingMic ? 'fa-stop' : 'fa-microphone'}`}></i>
                <span>{isTestingMic ? 'Parar Teste' : 'Iniciar Teste de Microfone'}</span>
              </button>
            </div>

            <div className={styles.inputGroup}>
              <label className={styles.label}>Dispositivo de Saída (Headset / Alto-falante)</label>
              <CustomSelect
                value={selectedAudioOutputId || 'default'}
                options={[
                  { value: 'default', label: 'Padrão do Sistema' },
                  ...outputDevices.map((d) => ({ value: d.deviceId, label: d.label }))
                ]}
                onChange={handleHeadsetChange}
                icon="headphones"
                placeholder="Selecione a saída de áudio..."
              />
              <button
                type="button"
                className={styles.audioActionBtn}
                onClick={testHeadset}
                style={{ marginTop: '4px' }}
              >
                <i className="fa-solid fa-volume-high"></i>
                <span>Testar Saída de Som</span>
              </button>
            </div>

            {/* ── Supressão de Ruído (Padrão Discord / Krisp RNNoise) ── */}
            <div className={styles.noiseSection}>
              <div className={styles.sectionHeader}>
                <label className={styles.label} style={{ margin: 0 }}>
                  <i className="fa-solid fa-wand-magic-sparkles" style={{ color: 'var(--accent-bright)', marginRight: '6px' }} />
                  Supressão de Ruído
                </label>
                <span className={styles.sectionHelp}>
                  Remove sons de fundo indesejados como teclado, ventilador e eco.
                </span>
              </div>

              {/* Seletor de Modo em 3 opções (cards estilo Discord) */}
              <div className={styles.noiseModeGrid}>
                {/* 1. Krisp / RNNoise IA (Recomendado) */}
                <div
                  className={`${styles.noiseModeCard} ${noiseSuppressionMode === 'rnnoise' ? styles.noiseModeCardActive : ''}`}
                  onClick={() => setNoiseSuppressionMode('rnnoise')}
                  role="button"
                  tabIndex={0}
                >
                  <div className={styles.noiseModeCardTop}>
                    <div className={styles.noiseModeRadio}>
                      <span className={styles.noiseModeRadioDot} />
                    </div>
                    <div className={styles.noiseModeTitleGroup}>
                      <span className={styles.noiseModeTitle}>Krisp / RNNoise IA</span>
                      <span className={styles.noiseModeBadgeRecommended}>Recomendado</span>
                    </div>
                  </div>
                  <p className={styles.noiseModeDescription}>
                    Rede neural que elimina teclado, ventilador e ruídos de fundo mantendo a voz natural.
                  </p>
                </div>

                {/* 2. Padrão (Gate DSP) */}
                <div
                  className={`${styles.noiseModeCard} ${noiseSuppressionMode === 'standard' ? styles.noiseModeCardActive : ''}`}
                  onClick={() => setNoiseSuppressionMode('standard')}
                  role="button"
                  tabIndex={0}
                >
                  <div className={styles.noiseModeCardTop}>
                    <div className={styles.noiseModeRadio}>
                      <span className={styles.noiseModeRadioDot} />
                    </div>
                    <div className={styles.noiseModeTitleGroup}>
                      <span className={styles.noiseModeTitle}>Padrão (Gate DSP)</span>
                    </div>
                  </div>
                  <p className={styles.noiseModeDescription}>
                    Filtro de voz e noise gate adaptativo leve.
                  </p>
                </div>

                {/* 3. Desativado */}
                <div
                  className={`${styles.noiseModeCard} ${noiseSuppressionMode === 'off' ? styles.noiseModeCardActive : ''}`}
                  onClick={() => setNoiseSuppressionMode('off')}
                  role="button"
                  tabIndex={0}
                >
                  <div className={styles.noiseModeCardTop}>
                    <div className={styles.noiseModeRadio}>
                      <span className={styles.noiseModeRadioDot} />
                    </div>
                    <div className={styles.noiseModeTitleGroup}>
                      <span className={styles.noiseModeTitle}>Desativado</span>
                    </div>
                  </div>
                  <p className={styles.noiseModeDescription}>
                    Áudio puro sem filtragem de ruído.
                  </p>
                </div>
              </div>

              {/* ── Sensibilidade Automática de Voz (VAD Inteligente) ── */}
              <div className={styles.vadContainer}>
                <div className={styles.vadHeaderRow}>
                  <div>
                    <label className={styles.label} style={{ margin: 0 }}>
                      Sensibilidade Automática de Voz (VAD Inteligente)
                    </label>
                    <span className={styles.sectionHelp}>
                      Ajusta dinamicamente a ativação por voz para cortar ruídos quando você não estiver falando.
                    </span>
                  </div>
                  <label className={styles.toggleSwitch}>
                    <input
                      type="checkbox"
                      checked={autoSensitivity}
                      onChange={(e) => setAutoSensitivity(e.target.checked)}
                    />
                    <span className={styles.toggleSlider} />
                  </label>
                </div>

                {/* Slider de Limiar de Sensibilidade (-70 dB a -15 dB) quando modo manual */}
                {!autoSensitivity && (
                  <div className={styles.manualSensitivityWrapper}>
                    <div className={styles.sliderHeader}>
                      <span className={styles.sliderLabel}>
                        <i className="fa-solid fa-sliders" style={{ color: 'var(--accent-bright)', marginRight: '6px' }} />
                        Limiar de Sensibilidade
                      </span>
                      <span className={styles.sliderValue}>{noiseGateThreshold} dB</span>
                    </div>
                    <input
                      type="range"
                      min="-70"
                      max="-15"
                      step="1"
                      value={noiseGateThreshold}
                      onChange={(e) => setNoiseGateThreshold(Number(e.target.value))}
                      className={styles.rangeInput}
                    />
                    <div className={styles.sensitivityScale}>
                      <span>Mais sensível / Capta voz baixa (-70 dB)</span>
                      <span>Mais rigoroso / Corta ruído alto (-15 dB)</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* ── Teclas de Atalho Globais (Keybinds em Jogos) ── */}
            <div className={styles.keybindsSection}>
              <div className={styles.keybindHeaderRow}>
                <div>
                  <label className={styles.label} style={{ margin: 0 }}>
                    <i className="fa-solid fa-keyboard" style={{ color: 'var(--accent-bright)', marginRight: '6px' }} />
                    Teclas de Atalho (Keybinds Globais em Jogos)
                  </label>
                  <span className={styles.sectionHelp}>
                    Controle o microfone e o áudio da chamada mesmo jogando em tela cheia.
                  </span>
                </div>
                <label className={styles.toggleSwitch} title="Ativar ou desativar atalhos globais">
                  <input
                    type="checkbox"
                    checked={keybindsEnabled}
                    onChange={(e) => handleToggleKeybinds(e.target.checked)}
                  />
                  <span className={styles.toggleSlider} />
                </label>
              </div>

              {keybindsEnabled && (
                <div className={styles.keybindList}>
                  {/* Mutar / Desmutar Microfone */}
                  <div className={`${styles.keybindItem} ${recordingKeybind === 'mic' ? styles.keybindItemRecording : ''}`}>
                    <div className={styles.keybindInfo}>
                      <div className={styles.keybindTitle}>
                        <i className="fa-solid fa-microphone-slash" style={{ color: 'var(--danger-color)' }} />
                        <span>Mutar / Desmutar Microfone</span>
                      </div>
                      <span className={styles.keybindDesc}>
                        Alterna o estado do seu microfone globalmente.
                      </span>
                    </div>
                    <div className={styles.keybindRight}>
                      <span className={`${styles.keybindBadge} ${recordingKeybind === 'mic' ? styles.keybindBadgeRecording : ''}`}>
                        {recordingKeybind === 'mic' ? 'Pressione as teclas...' : formatKeybindDisplay(keybindMicMute)}
                      </span>
                      <button
                        type="button"
                        className={`${styles.keybindRecordBtn} ${recordingKeybind === 'mic' ? styles.keybindRecordBtnActive : ''}`}
                        onClick={() => setRecordingKeybind(recordingKeybind === 'mic' ? null : 'mic')}
                        title={recordingKeybind === 'mic' ? 'Cancelar gravação (ou pressione Esc)' : 'Gravar nova combinação'}
                      >
                        <i className={`fa-solid ${recordingKeybind === 'mic' ? 'fa-xmark' : 'fa-pen-to-square'}`} />
                        <span>{recordingKeybind === 'mic' ? 'Cancelar' : 'Editar Atalho'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Ensurdecer / Mutar Áudio da Call */}
                  <div className={`${styles.keybindItem} ${recordingKeybind === 'deafen' ? styles.keybindItemRecording : ''}`}>
                    <div className={styles.keybindInfo}>
                      <div className={styles.keybindTitle}>
                        <i className="fa-solid fa-volume-xmark" style={{ color: 'var(--warning-color)' }} />
                        <span>Ensurdecer / Mutar Áudio da Call</span>
                      </div>
                      <span className={styles.keybindDesc}>
                        Corta todo o som da chamada e muta seu microfone.
                      </span>
                    </div>
                    <div className={styles.keybindRight}>
                      <span className={`${styles.keybindBadge} ${recordingKeybind === 'deafen' ? styles.keybindBadgeRecording : ''}`}>
                        {recordingKeybind === 'deafen' ? 'Pressione as teclas...' : formatKeybindDisplay(keybindDeafen)}
                      </span>
                      <button
                        type="button"
                        className={`${styles.keybindRecordBtn} ${recordingKeybind === 'deafen' ? styles.keybindRecordBtnActive : ''}`}
                        onClick={() => setRecordingKeybind(recordingKeybind === 'deafen' ? null : 'deafen')}
                        title={recordingKeybind === 'deafen' ? 'Cancelar gravação (ou pressione Esc)' : 'Gravar nova combinação'}
                      >
                        <i className={`fa-solid ${recordingKeybind === 'deafen' ? 'fa-xmark' : 'fa-pen-to-square'}`} />
                        <span>{recordingKeybind === 'deafen' ? 'Cancelar' : 'Editar Atalho'}</span>
                      </button>
                    </div>
                  </div>

                  <div className={styles.keybindResetRow}>
                    <button
                      type="button"
                      className={styles.keybindResetBtn}
                      onClick={handleResetKeybinds}
                      title="Restaurar combinações originais (Ctrl + Shift + M / Ctrl + Shift + D)"
                    >
                      <i className="fa-solid fa-rotate-left" style={{ marginRight: '4px' }} />
                      Restaurar Atalhos Padrão
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* ── Qualidade Padrão de Transmissão de Tela ── */}
            <div className={styles.screenQualitySection}>
              <div className={styles.sectionHeader}>
                <label className={styles.label} style={{ margin: 0 }}>
                  <i className="fa-solid fa-desktop" style={{ color: 'var(--accent-bright)', marginRight: '6px' }} />
                  Qualidade Padrão de Transmissão de Tela
                </label>
                <span className={styles.sectionHelp}>
                  Configurações padrão aplicadas automaticamente ao compartilhar tela ou jogos.
                </span>
              </div>

              {/* Resolução */}
              <div className={styles.qualityRow}>
                <span className={styles.qualityRowLabel}>Resolução</span>
                <div className={styles.pillGroup}>
                  {(['720p', '1080p', '1440p'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`${styles.pillBtn} ${screenShareResolution === r ? styles.pillBtnActive : ''}`}
                      onClick={() => setResolution(r)}
                    >
                      {r === '1080p' ? '1080p (Full HD)' : r === '1440p' ? '1440p (Fonte)' : '720p (HD)'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Taxa de Quadros */}
              <div className={styles.qualityRow}>
                <span className={styles.qualityRowLabel}>Taxa de Quadros</span>
                <div className={styles.pillGroup}>
                  {([30, 60] as const).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      className={`${styles.pillBtn} ${screenShareFps === fps ? styles.pillBtnActive : ''}`}
                      onClick={() => setFps(fps)}
                    >
                      {fps} FPS
                    </button>
                  ))}
                </div>
              </div>

              {/* Otimização */}
              <div className={styles.qualityRow}>
                <span className={styles.qualityRowLabel}>Otimização</span>
                <div className={styles.pillGroup}>
                  <button
                    type="button"
                    className={`${styles.pillBtn} ${screenShareContentHint === 'motion' ? styles.pillBtnActive : ''}`}
                    onClick={() => setContentHint('motion')}
                  >
                    <i className="fa-solid fa-gamepad" />
                    <span>Fluidez (Jogos/Vídeo)</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.pillBtn} ${screenShareContentHint === 'detail' ? styles.pillBtnActive : ''}`}
                    onClick={() => setContentHint('detail')}
                  >
                    <i className="fa-solid fa-font" />
                    <span>Nitidez (Texto/Trabalho)</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>

    {/* Confirmation Modal matching modern dark design */}
    {showLeaveConfirmModal && (
      <div 
        className={styles.leaveModalOverlay} 
        onClick={() => !isLeaving && setShowLeaveConfirmModal(false)}
      >
        <div className={styles.leaveModalCard} onClick={(e) => e.stopPropagation()}>
          <div className={styles.leaveModalHeader}>
            <i className={`fa-solid fa-triangle-exclamation ${styles.leaveModalWarningIcon}`}></i>
            <h3 className={styles.leaveModalTitle}>
              {room?.isServer || isServer ? 'Sair do Servidor?' : 'Sair da Sala?'}
            </h3>
          </div>
          <p className={styles.leaveModalDescription}>
            {room?.isServer || isServer
              ? 'Tem certeza de que deseja sair deste servidor? Você deixará de ser membro e precisará de um código ou link de convite para entrar novamente.'
              : 'Tem certeza de que deseja sair desta sala temporária?'}
          </p>
          <div className={styles.leaveModalActions}>
            <button
              type="button"
              className={styles.leaveModalCancelBtn}
              onClick={() => setShowLeaveConfirmModal(false)}
              disabled={isLeaving}
            >
              Cancelar
            </button>
            <button
              type="button"
              className={styles.leaveModalConfirmBtn}
              onClick={handleConfirmLeave}
              disabled={isLeaving}
            >
              {isLeaving ? 'Saindo...' : (room?.isServer || isServer ? 'Sair do Servidor' : 'Sair da Sala')}
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Modal de Confirmação: Desvincular conta Google/Supabase */}
    {showSignOutConfirm && (
      <div
        className={styles.leaveModalOverlay}
        onClick={() => setShowSignOutConfirm(false)}
      >
        <div className={styles.leaveModalCard} onClick={(e) => e.stopPropagation()}>
          <div className={styles.leaveModalHeader}>
            <i className={`fa-solid fa-arrow-right-from-bracket ${styles.leaveModalWarningIcon}`} />
            <h3 className={styles.leaveModalTitle}>Desvincular conta?</h3>
          </div>
          <p className={styles.leaveModalDescription}>
            Deseja realmente desvincular sua conta permanente? Você será desconectado e
            passará a navegar como visitante. Seus dados no Concord permanecerão salvos
            e você poderá fazer login novamente a qualquer momento.
          </p>
          <div className={styles.leaveModalActions}>
            <button
              type="button"
              className={styles.leaveModalCancelBtn}
              onClick={() => setShowSignOutConfirm(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className={styles.leaveModalConfirmBtn}
              onClick={() => { setShowSignOutConfirm(false); handleSignOut(); }}
            >
              Desvincular conta
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Modal de Autenticação / Login para converter sessão anônima em definitiva */}
    {showAuthModal && (
      <LoginModal
        onClose={() => setShowAuthModal(false)}
        onLogin={handleAfterLogin}
        initialMode="login"
      />
    )}
  </>,
  document.body
);
};
