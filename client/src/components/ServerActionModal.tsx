import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '../stores/useAppStore';
import { 
  checkServerNameAvailable, 
  createServerInSupabase, 
  createRoomInSupabase,
  findRoomInSupabase,
  saveRecentRoom,
  saveMyServer,
  joinServerInSupabase,
  getOrCreatePersistentId 
} from '../lib/supabase';
import { findLiveRoomInHub } from '../lib/roomLookup';
import { buildMusicRoomInviteText, copyTextToClipboard } from '../utils/inviteMessage';
import toast from 'react-hot-toast';
import styles from './ServerActionModal.module.css';
import { SERVER_URL } from '../config';

export const ServerActionModal: React.FC = () => {
  const navigate = useNavigate();
  const { 
    isActionModalOpen, 
    actionModalTab, 
    closeActionModal, 
    setActiveRailContext,
    setIsServer,
    setIsMusicRoom,
    setServerName,
    refreshRecentRooms,
    refreshServers,
    recordRecentServer,
    myName
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<'create-server' | 'join-server' | 'create-room' | 'create-music-room'>(actionModalTab);
  const [lastCreateTab, setLastCreateTab] = useState<'create-server' | 'create-room' | 'create-music-room'>(
    actionModalTab === 'join-server' ? 'create-server' : actionModalTab
  );
  const [serverNameInput, setServerNameInput] = useState('');
  const [serverLogoUrl, setServerLogoUrl] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [roomNameInput, setRoomNameInput] = useState('');
  const [musicRoomNameInput, setMusicRoomNameInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const overlayMouseDownRef = useRef(false);

  // Sync tab with store when modal opens
  React.useEffect(() => {
    setActiveTab(actionModalTab);
    if (actionModalTab !== 'join-server') {
      setLastCreateTab(actionModalTab);
    }
    setError('');
  }, [actionModalTab, isActionModalOpen]);

  const isJoinMode = activeTab === 'join-server';
  const selectCreateType = (tab: 'create-server' | 'create-room' | 'create-music-room') => {
    setLastCreateTab(tab);
    setActiveTab(tab);
    setError('');
  };

  if (!isActionModalOpen) return null;

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError('Por favor, selecione um arquivo de imagem válido.');
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setError('A imagem do servidor deve ter no máximo 2MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setServerLogoUrl(reader.result as string);
      setError('');
    };
    reader.readAsDataURL(file);
  };

  // ─── 1. CRIAR SERVIDOR PERMANENTE ────────────────────────────────
  const handleCreateServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = serverNameInput.trim();
    if (!trimmed) {
      setError('Digite um nome para o servidor.');
      return;
    }
    if (trimmed.length < 2 || trimmed.length > 40) {
      setError('O nome do servidor deve ter entre 2 e 40 caracteres.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const check = await checkServerNameAvailable(trimmed);
      if (!check.available) {
        setError(check.message || 'Um servidor com este nome já existe.');
        setLoading(false);
        return;
      }

      const persistentId = getOrCreatePersistentId();
      const generatedCode = 'SRV-' + Math.random().toString(36).substring(2, 7).toUpperCase();
      const serverId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);

      const createdServer = await createServerInSupabase(trimmed, generatedCode, serverId);

      // Registrar servidor no backend Node.js antes de navegar
      await fetch(`${SERVER_URL}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          persistentId,
          code: generatedCode,
          id: createdServer?.id || serverId,
          isServer: true,
          name: trimmed,
        }),
      }).catch((err) => console.warn('Server room creation background ping:', err));

      const isElectron = /electron/i.test(navigator.userAgent) || !!(window as any).electron;
      const baseUrl = isElectron ? 'https://concord-repo.pages.dev' : window.location.origin;
      const inviteUrl = `${baseUrl}/#/room/${createdServer?.id || serverId}?code=${generatedCode}&server=1`;
      const inviteMessage = `Você foi convidado para o servidor ${trimmed} no Concord! Acesse:\n${inviteUrl}`;

      try {
        if ((window as any).electron?.copyToClipboard) {
          (window as any).electron.copyToClipboard(inviteMessage);
        } else {
          await navigator.clipboard.writeText(inviteMessage);
        }
        toast.success('Servidor criado e link copiado!');
      } catch {
        toast.success('Servidor criado com sucesso!');
      }

      const newServerData = {
        id: createdServer?.id || serverId,
        code: generatedCode,
        name: trimmed,
        icon_url: createdServer?.icon_url || null,
        role: 'owner' as const,
      };
      recordRecentServer(newServerData);
      await refreshServers();

      useAppStore.getState().setServerMembers([]);
      useAppStore.getState().setUsers([]);
      setIsServer(true);
      setServerName(trimmed);
      setActiveRailContext(createdServer?.id || serverId);
      closeActionModal();
      navigate(`/room/${createdServer?.id || serverId}?code=${generatedCode}&server=1`);
    } catch (err) {
      console.error('Erro ao criar servidor:', err);
      setError('Não foi possível criar o servidor. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  // ─── 2. ENTRAR EM SERVIDOR / SALA ─────────────────────────────────
  const handleJoinServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = joinCodeInput.trim();
    if (!raw) {
      setError('Digite o código ou link de convite do servidor.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      let targetCode = raw;
      let targetId: string | null = null;

      const codeMatch = raw.match(/[?&]code=([a-zA-Z0-9_-]+)/i);
      if (codeMatch) {
        targetCode = codeMatch[1].toUpperCase();
      } else {
        const inviteLabelMatch = raw.match(/c[óo]digo(?:\s+de\s+convite)?[:\s]+([a-zA-Z0-9_-]+)/i);
        if (inviteLabelMatch) {
          targetCode = inviteLabelMatch[1].toUpperCase();
        } else if (!raw.includes('://') && !raw.includes('/')) {
          targetCode = raw.toUpperCase();
        }
      }

      const roomMatch = raw.match(/\/room\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-zA-Z0-9_-]+)/i);
      if (roomMatch) {
        targetId = roomMatch[1];
      }

      // Buscar metadados exclusivamente por código de convite ou ID válido
      // (Supabase primeiro; se não persistido, consulta o hub ao vivo no backend)
      const supabaseRoom =
        await findRoomInSupabase(targetCode) ||
        (targetId ? await findRoomInSupabase(targetId) : null) ||
        await findLiveRoomInHub(targetCode) ||
        (targetId ? await findLiveRoomInHub(targetId) : null);
      if (!supabaseRoom) {
        setError('Código de convite inválido ou expirado.');
        setLoading(false);
        return;
      }

      const roomId = supabaseRoom.id;
      const roomCode = supabaseRoom.code;
      const isMusicRoom = Boolean(
        supabaseRoom.is_music_room ||
        roomCode.toUpperCase().startsWith('MUS-') ||
        /[?&]music=1/i.test(raw)
      );
      const isServerRoom = !isMusicRoom && Boolean(
        supabaseRoom.is_server ||
        roomCode.toUpperCase().startsWith('SRV-') ||
        /[?&]server=1/i.test(raw)
      );

      if (isServerRoom) {
        await joinServerInSupabase(roomId);
        const joinedServerData = {
          id: roomId,
          code: roomCode,
          name: supabaseRoom.name,
          icon_url: supabaseRoom.icon_url,
          role: 'member' as const,
        };
        saveMyServer(joinedServerData);
        recordRecentServer(joinedServerData);
        await refreshServers();
      } else {
        saveRecentRoom({
          id: roomId,
          code: roomCode,
          name: supabaseRoom.name,
          createdAt: supabaseRoom.created_at ? new Date(supabaseRoom.created_at).getTime() : Date.now(),
          isMusicRoom,
        });
        refreshRecentRooms();
      }

      useAppStore.getState().setServerMembers([]);
      useAppStore.getState().setUsers([]);
      setIsServer(isServerRoom);
      setIsMusicRoom(isMusicRoom);
      if (supabaseRoom.name) setServerName(supabaseRoom.name);
      setActiveRailContext(roomId);
      closeActionModal();
      const modeQuery = isServerRoom ? '&server=1' : isMusicRoom ? '&music=1' : '';
      navigate(`/room/${roomId}?code=${roomCode}${modeQuery}`);
    } catch {
      setError('Código de convite inválido ou expirado.');
    } finally {
      setLoading(false);
    }
  };

  // ─── 3. CRIAR SALA RÁPIDA (14 Horas) ──────────────────────────────
  const handleCreateTempRoom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const persistentId = getOrCreatePersistentId();
      const generatedCode = Math.random().toString(36).substring(2, 8).toUpperCase();
      const roomId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);
      const targetRoomName = roomNameInput.trim() || `Sala de ${myName || 'Concord'}`;

      await Promise.allSettled([
        fetch(`${SERVER_URL}/api/rooms`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            persistentId,
            code: generatedCode,
            id: roomId,
            isServer: false,
            name: targetRoomName,
          }),
        }),
        createRoomInSupabase(targetRoomName, generatedCode, roomId),
      ]);

      // Salvar no histórico local de salas 14h
      saveRecentRoom({
        id: roomId,
        code: generatedCode,
        name: targetRoomName,
        createdAt: Date.now(),
      });
      refreshRecentRooms();

      const isElectron = /electron/i.test(navigator.userAgent) || !!(window as any).electron;
      const baseUrl = isElectron ? 'https://concord-repo.pages.dev' : window.location.origin;
      const inviteUrl = `${baseUrl}/#/room/${roomId}?code=${generatedCode}`;
      const inviteMessage = `Você foi convidado para a sala ${targetRoomName} no Concord (válida por 14h)! Acesse:\n${inviteUrl}`;

      try {
        if ((window as any).electron?.copyToClipboard) {
          (window as any).electron.copyToClipboard(inviteMessage);
        } else {
          await navigator.clipboard.writeText(inviteMessage);
        }
        toast.success('Sala criada e link copiado!');
      } catch {
        toast.success('Sala criada!');
      }

      useAppStore.getState().setServerMembers([]);
      useAppStore.getState().setUsers([]);
      setIsServer(false);
      setIsMusicRoom(false);
      setActiveRailContext(roomId);
      closeActionModal();
      navigate(`/room/${roomId}?code=${generatedCode}`);
    } catch {
      setError('Erro ao criar sala rápida. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  // ─── 4. CRIAR SALA DE MÚSICA (14 Horas) ───────────────────────────
  const handleCreateMusicRoom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const persistentId = getOrCreatePersistentId();
      const generatedCode = 'MUS-' + Math.random().toString(36).substring(2, 7).toUpperCase();
      const roomId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);
      const targetRoomName = musicRoomNameInput.trim() || `Sala de Música de ${myName || 'Concord'}`;

      await Promise.allSettled([
        fetch(`${SERVER_URL}/api/rooms`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            persistentId,
            code: generatedCode,
            id: roomId,
            isServer: false,
            isMusicRoom: true,
            name: targetRoomName,
          }),
        }),
        createRoomInSupabase(targetRoomName, generatedCode, roomId),
      ]);

      saveRecentRoom({
        id: roomId,
        code: generatedCode,
        name: targetRoomName,
        createdAt: Date.now(),
        isMusicRoom: true,
      });
      refreshRecentRooms();

      const inviteMessage = buildMusicRoomInviteText({
        id: roomId,
        code: generatedCode,
        name: targetRoomName,
      });

      try {
        await copyTextToClipboard(inviteMessage);
        toast.success('Sala de Música criada e convite copiado!');
      } catch {
        toast.success('Sala de Música criada!');
      }

      useAppStore.getState().setServerMembers([]);
      useAppStore.getState().setUsers([]);
      setIsServer(false);
      setIsMusicRoom(true);
      setActiveRailContext(roomId);
      closeActionModal();
      navigate(`/room/${roomId}?code=${generatedCode}&music=1`);
    } catch {
      setError('Erro ao criar Sala de Música. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={styles.overlay}
      onMouseDown={(e) => {
        overlayMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (overlayMouseDownRef.current && e.target === e.currentTarget) {
          closeActionModal();
        }
        overlayMouseDownRef.current = false;
      }}
    >
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerTitle}>
            <i className={`fa-solid ${isJoinMode ? 'fa-arrow-right-to-bracket' : 'fa-plus-circle'} ${styles.headerIcon}`} />
            <span>{isJoinMode ? 'Entrar com Convite' : 'Criar no Concord'}</span>
          </div>
          <button className={styles.closeBtn} onClick={closeActionModal} aria-label="Fechar">
            <i className="fa-solid fa-xmark" />
          </button>
        </div>

        {/* Nível 1: Separação clara entre CRIAR e ENTRAR */}
        <div className={styles.modeSwitchBar} role="tablist" aria-label="Ação principal">
          <button
            type="button"
            role="tab"
            aria-selected={!isJoinMode}
            className={`${styles.modeSwitchBtn} ${!isJoinMode ? styles.modeSwitchActive : ''}`}
            onClick={() => { setActiveTab(lastCreateTab); setError(''); }}
          >
            <i className="fa-solid fa-plus" />
            <span>Criar Novo</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isJoinMode}
            className={`${styles.modeSwitchBtn} ${isJoinMode ? styles.modeSwitchActive : ''}`}
            onClick={() => { setActiveTab('join-server'); setError(''); }}
          >
            <i className="fa-solid fa-arrow-right-to-bracket" />
            <span>Entrar com Código / Link</span>
          </button>
        </div>

        {/* Body Content */}
        <div className={styles.body}>
          {/* Nível 2 (somente no modo Criar): Escolha clara do tipo a criar */}
          {!isJoinMode && (
            <div className={styles.createTypeSection}>
              <span className={styles.label}>O que você deseja criar?</span>
              <div className={styles.createTypeGrid} role="tablist" aria-label="Tipo para criar">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'create-server'}
                  className={`${styles.typeCard} ${activeTab === 'create-server' ? styles.typeCardActive : ''}`}
                  onClick={() => selectCreateType('create-server')}
                >
                  <div className={styles.typeCardIcon}>
                    <i className="fa-solid fa-server" />
                  </div>
                  <span className={styles.typeCardTitle}>Servidor</span>
                  <span className={styles.typeCardBadge}>Permanente</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'create-room'}
                  className={`${styles.typeCard} ${activeTab === 'create-room' ? styles.typeCardActiveRoom : ''}`}
                  onClick={() => selectCreateType('create-room')}
                >
                  <div className={`${styles.typeCardIcon} ${styles.typeCardIconRoom}`}>
                    <i className="fa-solid fa-bolt" />
                  </div>
                  <span className={styles.typeCardTitle}>Sala Rápida</span>
                  <span className={styles.typeCardBadge}>14 horas</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'create-music-room'}
                  className={`${styles.typeCard} ${activeTab === 'create-music-room' ? styles.typeCardActiveMusic : ''}`}
                  onClick={() => selectCreateType('create-music-room')}
                >
                  <div className={`${styles.typeCardIcon} ${styles.typeCardIconMusic}`}>
                    <i className="fa-solid fa-music" />
                  </div>
                  <span className={styles.typeCardTitle}>Sala de Música</span>
                  <span className={styles.typeCardBadge}>14 horas</span>
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className={styles.errorBox}>
              <i className="fa-solid fa-circle-exclamation" />
              <span>{error}</span>
            </div>
          )}

          {/* TAB 1: CRIAR SERVIDOR */}
          {activeTab === 'create-server' && (
            <form onSubmit={handleCreateServer} className={styles.form}>
              <p className={styles.description}>
                Servidores são permanentes, com links reutilizáveis, múltiplos canais de texto e voz, e gestão de membros.
              </p>

              <div className={styles.formGroup}>
                <label className={styles.label}>Nome do Servidor</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Ex: Servidor dos Amigos, Trabalho, etc."
                  value={serverNameInput}
                  onChange={(e) => setServerNameInput(e.target.value)}
                  maxLength={40}
                  autoFocus
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Ícone do Servidor (Opcional)</label>
                <div className={styles.logoUploadArea}>
                  <div className={styles.logoPreview}>
                    {serverLogoUrl ? (
                      <img src={serverLogoUrl} alt="Logo" className={styles.logoImg} />
                    ) : (
                      <i className="fa-solid fa-image" />
                    )}
                  </div>
                  <div className={styles.uploadActions}>
                    <button
                      type="button"
                      className={styles.uploadBtn}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Escolher Imagem
                    </button>
                    <span className={styles.uploadHint}>PNG, JPG ou GIF até 2MB</span>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={handleLogoUpload}
                  />
                </div>
              </div>

              <button type="submit" className={styles.primaryBtn} disabled={loading || !serverNameInput.trim()}>
                {loading ? <i className="fa-solid fa-spinner fa-spin" /> : <i className="fa-solid fa-check" />}
                <span>{loading ? 'Criando Servidor...' : 'Criar Servidor'}</span>
              </button>
            </form>
          )}

          {/* TAB 2: ENTRAR EM SERVIDOR / SALA */}
          {activeTab === 'join-server' && (
            <form onSubmit={handleJoinServer} className={styles.form}>
              <p className={styles.description}>
                Cole o link completo ou digite o código de convite de um <strong>Servidor</strong> (<code>SRV-...</code>), <strong>Sala Rápida</strong> ou <strong>Sala de Música</strong> (<code>MUS-...</code>).
              </p>

              <div className={styles.formGroup}>
                <label className={styles.label}>Código ou Link de Convite</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="https://concord-repo.pages.dev/#/room/... ou SRV-XXXXX / MUS-XXXXX"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value)}
                  autoFocus
                />
              </div>

              <button type="submit" className={styles.primaryBtn} disabled={loading || !joinCodeInput.trim()}>
                {loading ? <i className="fa-solid fa-spinner fa-spin" /> : <i className="fa-solid fa-arrow-right-to-bracket" />}
                <span>{loading ? 'Entrando...' : 'Entrar agora'}</span>
              </button>
            </form>
          )}

          {/* TAB 3: CRIAR SALA RÁPIDA (14h) */}
          {activeTab === 'create-room' && (
            <form onSubmit={handleCreateTempRoom} className={styles.form}>
              <div className={styles.tempRoomCard}>
                <div className={styles.tempRoomTitle}>
                  <i className="fa-solid fa-bolt" />
                  <span>Chamada Efêmera de 14 Horas</span>
                </div>
                <p className={styles.description} style={{ margin: 0 }}>
                  Ideal para reuniões rápidas, jogos e assistir vídeos juntos sem gerenciar servidores.
                </p>
                <ul className={styles.tempRoomFeatures}>
                  <li><i className="fa-solid fa-check" /> Áudio HD sem ruído</li>
                  <li><i className="fa-solid fa-check" /> Tela em 60 FPS</li>
                  <li><i className="fa-solid fa-check" /> YouTube e Streaming</li>
                  <li><i className="fa-solid fa-check" /> Expira em 14 horas</li>
                </ul>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Nome da Sala</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder={`Sala de ${myName || 'Concord'}`}
                  value={roomNameInput}
                  onChange={(e) => setRoomNameInput(e.target.value)}
                  maxLength={40}
                />
              </div>

              <button
                type="submit"
                className={`${styles.primaryBtn} ${styles.roomBtn}`}
                disabled={loading}
              >
                {loading ? <i className="fa-solid fa-spinner fa-spin" /> : <i className="fa-solid fa-plus" />}
                <span>{loading ? 'Gerando Sala...' : 'Criar Sala Rápida (14h)'}</span>
              </button>
            </form>
          )}

          {/* TAB 4: CRIAR SALA DE MÚSICA (14h) */}
          {activeTab === 'create-music-room' && (
            <form onSubmit={handleCreateMusicRoom} className={styles.form}>
              <div className={`${styles.tempRoomCard} ${styles.musicRoomCard}`}>
                <div className={`${styles.tempRoomTitle} ${styles.musicRoomTitle}`}>
                  <i className="fa-solid fa-music" />
                  <span>Sala de Música Temporária (14 Horas)</span>
                </div>
                <p className={styles.description} style={{ margin: 0 }}>
                  Ouça músicas do YouTube em sincronia com amigos, sem distrações de voz ou chat completo.
                </p>
                <ul className={styles.tempRoomFeatures}>
                  <li><i className="fa-solid fa-check" /> Fila sincronizada do YouTube</li>
                  <li><i className="fa-solid fa-check" /> Votação para pular e emojis flutuantes</li>
                  <li><i className="fa-solid fa-check" /> Modo Capa e Vídeo</li>
                  <li><i className="fa-solid fa-check" /> Expira em 14 horas</li>
                </ul>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Nome da Sala de Música</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder={`Sala de Música de ${myName || 'Concord'}`}
                  value={musicRoomNameInput}
                  onChange={(e) => setMusicRoomNameInput(e.target.value)}
                  maxLength={40}
                />
              </div>

              <button
                type="submit"
                className={`${styles.primaryBtn} ${styles.musicBtn}`}
                disabled={loading}
              >
                {loading ? <i className="fa-solid fa-spinner fa-spin" /> : <i className="fa-solid fa-music" />}
                <span>{loading ? 'Gerando Sala...' : 'Criar Sala de Música (14h)'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
