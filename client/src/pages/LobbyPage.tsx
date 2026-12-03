import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import packageJson from '../../package.json';
import toast from 'react-hot-toast';
import styles from './LobbyPage.module.css';
import { 
  createRoomInSupabase, 
  findRoomInSupabase, 
  checkServerNameAvailable, 
  createServerInSupabase,
  getMyServers,
  removeMyServer,
  getOrCreatePersistentId
} from '../lib/supabase';
import type { SavedServer, DbRoom } from '../lib/supabase';
import { useAppStore } from '../stores/useAppStore';
import { SERVER_URL } from '../config';

type Tab = 'home' | 'rooms-menu' | 'servers-menu' | 'create-room' | 'join-room' | 'create-server' | 'join-server' | 'my-servers';

export const LobbyPage: React.FC = () => {
  const navigate = useNavigate();
  const { resetRoomState, setIsServer, setServerName, recordRecentServer, refreshServers } = useAppStore();

  const [tab, setTab] = useState<Tab>('home');
  const [code, setCode] = useState('');
  const [localServerName, setLocalServerName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(false);
  const [savedServers, setSavedServers] = useState<SavedServer[]>([]);
  const [appVersion, setAppVersion] = useState<string>(packageJson.version);

  useEffect(() => {
    if ((window as any).electron?.getAppVersion) {
      (window as any).electron.getAppVersion().then((v: string) => {
        if (v) setAppVersion(v);
      });
    }
  }, []);

  const loadSavedServers = useCallback(async () => {
    try {
      const list = await getMyServers();
      setSavedServers(list);
    } catch {
      setSavedServers([]);
    }
  }, []);

  useEffect(() => {
    // Reset any leftover room state when arriving at Lobby
    resetRoomState();

    setTimeout(() => setVisible(true), 50);

    // Pre-warm backend server silently on page load to eliminate cold-start delay
    fetch(`${SERVER_URL}/health`).catch(() => {});

    loadSavedServers();

    // Auto-detect invite link: ?room=CODE or ?server=CODE or #CODE in URL
    const params = new URLSearchParams(window.location.search);
    const roomCode = params.get('room') || params.get('server');
    if (roomCode) {
      setCode(roomCode.toUpperCase());
      setTab('join-room');
    }
  }, [loadSavedServers, resetRoomState]);

  // ─── CRIAR SALA TEMPORÁRIA (14 Horas) ───────────────────────────
  const handleCreateRoom = async () => {
    setLoading(true);
    setError('');
    try {
      let persistentId = getOrCreatePersistentId();

      // Generate room ID & code INSTANTLY on client
      const generatedCode = Math.random().toString(36).substring(2, 8).toUpperCase();
      const roomId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);

      // Fire server room creation and Supabase persistence in background without blocking navigation
      fetch(`${SERVER_URL}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ persistentId, code: generatedCode, id: roomId, isServer: false, name: 'Sala Concord' })
      }).catch((err) => console.warn('Server room creation background ping:', err));

      createRoomInSupabase('Sala Concord', generatedCode, roomId).catch((err) =>
        console.warn('Supabase room creation background:', err)
      );

      const isElectron = /electron/i.test(navigator.userAgent) || !!(window as any).electron;
      const baseUrl = isElectron 
        ? 'https://concord-repo.pages.dev' 
        : window.location.origin;
      const inviteUrl = `${baseUrl}/#/room/${roomId}?code=${generatedCode}`;
      const inviteMessage = `Você foi convidado para uma sala no Concord! Acesse o link abaixo para entrar:\n${inviteUrl}`;
      
      try {
        if ((window as any).electron?.copyToClipboard) {
          (window as any).electron.copyToClipboard(inviteMessage);
        } else {
          await navigator.clipboard.writeText(inviteMessage);
        }
        toast.success('Link de convite copiado!');
      } catch (err) {
        console.warn('Clipboard write failed:', err);
      }
      setIsServer(false);
      navigate(`/room/${roomId}?code=${generatedCode}`);
    } catch (e) {
      setError('Não foi possível criar a sala. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  // ─── ENTRAR EM SALA OU SERVIDOR ────────────────────────────────────
  const handleJoinRoom = async () => {
    const rawInput = code.trim();
    if (!rawInput) {
      setError('Digite o código ou link da sala ou servidor');
      return;
    }
    setLoading(true);
    setError('');
    try {
      let targetCode = rawInput;
      let targetId: string | null = null;

      // 1. Extrair parâmetro "code" de link/URL se houver
      const codeMatch = rawInput.match(/[?&]code=([a-zA-Z0-9_-]+)/i);
      if (codeMatch) {
        targetCode = codeMatch[1].toUpperCase();
      } else {
        const inviteLabelMatch = rawInput.match(/c[óo]digo(?:\s+de\s+convite)?[:\s]+([a-zA-Z0-9_-]+)/i);
        if (inviteLabelMatch) {
          targetCode = inviteLabelMatch[1].toUpperCase();
        } else if (!rawInput.includes('://') && !rawInput.includes('/')) {
          targetCode = rawInput.toUpperCase();
        }
      }

      // 2. Extrair ID da sala na URL se houver (/room/<id>)
      const roomMatch = rawInput.match(/\/room\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-zA-Z0-9_-]+)/i);
      if (roomMatch) {
        targetId = roomMatch[1];
      }

      // 3. Buscar no Supabase por código ou por ID
      let supabaseRoom: DbRoom | null = null;
      if (targetCode) {
        supabaseRoom = await findRoomInSupabase(targetCode);
      }
      if (!supabaseRoom && targetId) {
        supabaseRoom = await findRoomInSupabase(targetId);
      }
      if (!supabaseRoom && targetCode !== rawInput.toUpperCase()) {
        supabaseRoom = await findRoomInSupabase(rawInput.trim().toUpperCase());
      }

      let serverRoom: any = null;
      if (targetCode) {
        try {
          const res = await fetch(`${SERVER_URL}/api/rooms/${targetCode}`);
          if (res.ok) serverRoom = await res.json();
        } catch {}
      }

      if (!serverRoom && targetId) {
        try {
          const res = await fetch(`${SERVER_URL}/api/rooms/${targetId}`);
          if (res.ok) serverRoom = await res.json();
        } catch {}
      }

      if (supabaseRoom || serverRoom) {
        const roomId = serverRoom?.id || supabaseRoom?.id || targetId || targetCode;
        const roomCode = serverRoom?.code || supabaseRoom?.code || targetCode;
        const isServer = Boolean(
          supabaseRoom?.is_server ||
          serverRoom?.isServer ||
          roomCode.startsWith('SRV-') ||
          tab === 'join-server'
        );
        const isServerParam = isServer ? '&server=1' : '';
        if (isServer) {
          setIsServer(true);
          if (supabaseRoom?.name) setServerName(supabaseRoom.name);
        }
        navigate(`/room/${roomId}?code=${roomCode}${isServerParam}`);
      } else {
        // Se for um código válido ou UUID, navega diretamente para conectar no servidor
        if (targetCode.startsWith('SRV-') || targetId || targetCode.length >= 4) {
          const roomId = targetId || targetCode;
          const roomCode = targetCode;
          const isServer = targetCode.startsWith('SRV-') || tab === 'join-server';
          const isServerParam = isServer ? '&server=1' : '';
          if (isServer) {
            setIsServer(true);
          }
          navigate(`/room/${roomId}?code=${roomCode}${isServerParam}`);
        } else {
          setError('Sala ou servidor não encontrado. Verifique o código ou link.');
        }
      }
    } catch (e) {
      setError('Erro ao verificar a sala. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  // ─── CRIAR SERVIDOR PERMANENTE (Sem expiração) ────────────────────
  const handleCreateServer = async () => {
    const trimmedName = localServerName.trim();
    if (!trimmedName) {
      setError('Digite um nome para o servidor.');
      return;
    }

    if (trimmedName.length < 2 || trimmedName.length > 40) {
      setError('O nome do servidor deve ter entre 2 e 40 caracteres.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      // 1. Checar unicidade do nome no banco de dados Supabase
      const check = await checkServerNameAvailable(trimmedName);
      if (!check.available) {
        setError(check.message || 'Um servidor com este nome já existe.');
        setLoading(false);
        return;
      }

      let persistentId = getOrCreatePersistentId();

      const generatedCode = 'SRV-' + Math.random().toString(36).substring(2, 7).toUpperCase();
      const serverId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);

      // 2. Salvar servidor no Supabase passando o ID canônico gerado
      const createdServer = await createServerInSupabase(trimmedName, generatedCode, serverId);

      // 3. Registrar servidor no backend Node.js
      fetch(`${SERVER_URL}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          persistentId, 
          code: generatedCode, 
          id: createdServer?.id || serverId, 
          isServer: true, 
          name: trimmedName 
        })
      }).catch((err) => console.warn('Server room creation background ping:', err));

      const isElectron = /electron/i.test(navigator.userAgent) || !!(window as any).electron;
      const baseUrl = isElectron 
        ? 'https://concord-repo.pages.dev' 
        : window.location.origin;
      const inviteUrl = `${baseUrl}/#/room/${createdServer?.id || serverId}?code=${generatedCode}&server=1`;
      const inviteMessage = `Você foi convidado para um servidor no Concord! Acesse o link abaixo para entrar:\n${inviteUrl}`;
      
      try {
        if ((window as any).electron?.copyToClipboard) {
          (window as any).electron.copyToClipboard(inviteMessage);
        } else {
          await navigator.clipboard.writeText(inviteMessage);
        }
        toast.success('Link permanente do servidor copiado!');
      } catch (err) {
        console.warn('Clipboard write failed:', err);
      }

      const srvObj = {
        id: createdServer?.id || serverId,
        code: generatedCode,
        name: trimmedName,
        icon_url: createdServer?.icon_url || null,
        role: 'owner' as const,
      };
      recordRecentServer(srvObj);
      await refreshServers();

      setIsServer(true);
      setServerName(trimmedName);
      navigate(`/room/${createdServer?.id || serverId}?code=${generatedCode}&server=1`);
    } catch (e) {
      setError('Não foi possível criar o servidor. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectSavedServer = (server: SavedServer) => {
    recordRecentServer(server);
    setIsServer(true);
    setServerName(server.name);
    navigate(`/room/${server.id}?code=${server.code}&server=1`);
  };

  const handleRemoveSavedServer = (e: React.MouseEvent, serverId: string) => {
    e.stopPropagation();
    removeMyServer(serverId);
    setSavedServers(prev => prev.filter(s => s.id !== serverId));
    toast.success('Servidor removido da sua lista');
  };

  return (
    <div className={`${styles.page} ${visible ? styles.visible : ''}`}>
      {/* Background ambient blobs */}
      <div className={styles.blob1} />
      <div className={styles.blob2} />
      <div className={styles.blob3} />

      <div className={styles.card}>
        {/* Logo area */}
        <div className={styles.logoArea}>
          <img src="/logo.png" alt="Concord Logo" className={styles.logoImage} />
          <h1 className={styles.logoText}>CONCORD</h1>
          <p className={styles.tagline}>Comunicação em tempo real, sem limites</p>
        </div>

        {/* ── 1. HOME: ESCOLHA ENTRE SERVIDORES OU SALAS ── */}
        {tab === 'home' && (
          <div className={styles.homeActions}>
            <button className={styles.primaryBtn} onClick={() => { setTab('servers-menu'); setError(''); }}>
              <span className={styles.btnIcon}><i className="fa-solid fa-server" /></span>
              <div className={styles.btnContent}>
                <span className={styles.btnTitle}>Servidores</span>
                <span className={styles.btnSub}>Links permanentes, múltiplos canais e membros</span>
              </div>
              <span className={styles.btnArrow}><i className="fa-solid fa-arrow-right" /></span>
            </button>

            <button className={styles.secondaryBtn} onClick={() => { setTab('rooms-menu'); setError(''); }}>
              <span className={styles.btnIcon}><i className="fa-solid fa-bolt" /></span>
              <div className={styles.btnContent}>
                <span className={styles.btnTitle}>Salas Temporárias</span>
                <span className={styles.btnSub}>Chamada rápida com validade de 14 horas</span>
              </div>
              <span className={styles.btnArrow}><i className="fa-solid fa-arrow-right" /></span>
            </button>
          </div>
        )}

        {/* ── 2. MENU DE SALAS TEMPORÁRIAS ── */}
        {tab === 'rooms-menu' && (
          <div className={styles.actionPanel}>
            <button className={styles.backBtn} onClick={() => { setTab('home'); setError(''); }}>
              <i className="fa-solid fa-arrow-left" /> Voltar ao início
            </button>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconLarge}><i className="fa-solid fa-bolt" /></div>
              <h2 className={styles.panelTitle}>Salas Temporárias</h2>
              <p className={styles.panelDesc}>
                Crie ou entre em uma chamada rápida e segura com duração de 14h.
              </p>
            </div>
            
            <div className={styles.homeActions}>
              <button className={styles.primaryBtn} onClick={() => { setTab('create-room'); setError(''); }}>
                <span className={styles.btnIcon}><i className="fa-solid fa-plus" /></span>
                <div className={styles.btnContent}>
                  <span className={styles.btnTitle}>Criar Nova Sala</span>
                  <span className={styles.btnSub}>Gera link instantâneo de 14 horas</span>
                </div>
                <span className={styles.btnArrow}><i className="fa-solid fa-arrow-right" /></span>
              </button>

              <button className={styles.secondaryBtn} onClick={() => { setTab('join-room'); setError(''); setCode(''); }}>
                <span className={styles.btnIcon}><i className="fa-solid fa-arrow-right-to-bracket" /></span>
                <div className={styles.btnContent}>
                  <span className={styles.btnTitle}>Entrar em uma Sala</span>
                  <span className={styles.btnSub}>Use um código de convite de 6 dígitos</span>
                </div>
                <span className={styles.btnArrow}><i className="fa-solid fa-arrow-right" /></span>
              </button>
            </div>
          </div>
        )}

        {/* ── 3. CRIAR SALA TEMPORÁRIA ── */}
        {tab === 'create-room' && (
          <div className={styles.actionPanel}>
            <button className={styles.backBtn} onClick={() => { setTab('rooms-menu'); setError(''); }}>
              <i className="fa-solid fa-arrow-left" /> Voltar
            </button>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconLarge}><i className="fa-solid fa-plus" /></div>
              <h2 className={styles.panelTitle}>Criar Sala Temporária</h2>
              <p className={styles.panelDesc}>
                Uma sala de 14 horas será gerada. Você poderá convidar amigos compartilhando o código.
              </p>
            </div>
            {error && <div className={styles.errorBox}>{error}</div>}
            <button
              className={styles.actionBtn}
              onClick={handleCreateRoom}
              disabled={loading}
            >
              {loading ? <span className={styles.spinner} /> : <><i className="fa-solid fa-bolt" /> Criar Sala Agora</>}
            </button>
          </div>
        )}

        {/* ── 4. ENTRAR EM SALA TEMPORÁRIA ── */}
        {tab === 'join-room' && (
          <div className={styles.actionPanel}>
            <button className={styles.backBtn} onClick={() => { setTab('rooms-menu'); setError(''); setCode(''); }}>
              <i className="fa-solid fa-arrow-left" /> Voltar
            </button>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconLarge}><i className="fa-solid fa-arrow-right-to-bracket" /></div>
              <h2 className={styles.panelTitle}>Entrar em uma Sala</h2>
              <p className={styles.panelDesc}>
                Digite o código compartilhado pelo criador da sala.
              </p>
            </div>

            <div className={styles.codeInputWrapper}>
              <input
                className={styles.codeInput}
                type="text"
                placeholder="Ex: AB3CX7 ou link da sala"
                value={code}
                maxLength={500}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setCode(e.target.value);
                  setError('');
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') handleJoinRoom(); }}
                autoFocus
              />
            </div>

            {error && <div className={styles.errorBox}>{error}</div>}

            <button
              className={styles.actionBtn}
              onClick={handleJoinRoom}
              disabled={loading || !code.trim()}
            >
              {loading ? <span className={styles.spinner} /> : <><i className="fa-solid fa-arrow-right-to-bracket" /> Entrar na Sala</>}
            </button>
            
            {!(window as any).electron && code.trim().length >= 4 && (
              <a 
                href={`concord://join?code=${code.trim().toUpperCase()}`}
                className={styles.secondaryBtn}
                style={{ marginTop: '6px', textDecoration: 'none', justifyContent: 'center', fontWeight: 600 }}
              >
                <i className="fa-solid fa-desktop" /> Abrir no App Desktop
              </a>
            )}
          </div>
        )}

        {/* ── 5. MENU DE SERVIDORES (3 OPÇÕES) ── */}
        {tab === 'servers-menu' && (
          <div className={styles.actionPanel}>
            <button className={styles.backBtn} onClick={() => { setTab('home'); setError(''); }}>
              <i className="fa-solid fa-arrow-left" /> Voltar ao início
            </button>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconLarge}><i className="fa-solid fa-server" /></div>
              <h2 className={styles.panelTitle}>Servidores</h2>
              <p className={styles.panelDesc}>
                Espaços permanentes com múltiplos canais de chat, histórico salvo e membros.
              </p>
            </div>
            
            <div className={styles.homeActions}>
              <button className={styles.primaryBtn} onClick={() => { setTab('create-server'); setError(''); setLocalServerName(''); }}>
                <span className={styles.btnIcon}><i className="fa-solid fa-shield-halved" /></span>
                <div className={styles.btnContent}>
                  <span className={styles.btnTitle}>Criar Servidor</span>
                  <span className={styles.btnSub}>Gera link único que nunca expira</span>
                </div>
                <span className={styles.btnArrow}><i className="fa-solid fa-arrow-right" /></span>
              </button>

              <button className={styles.secondaryBtn} onClick={() => { setTab('join-server'); setError(''); setCode(''); }}>
                <span className={styles.btnIcon}><i className="fa-solid fa-globe" /></span>
                <div className={styles.btnContent}>
                  <span className={styles.btnTitle}>Entrar em um Servidor</span>
                  <span className={styles.btnSub}>Digite o código ou link permanente</span>
                </div>
                <span className={styles.btnArrow}><i className="fa-solid fa-arrow-right" /></span>
              </button>

              <button className={styles.tertiaryBtn} onClick={() => { setTab('my-servers'); setError(''); loadSavedServers(); }}>
                <span className={styles.btnIcon}><i className="fa-solid fa-list" /></span>
                <div className={styles.btnContent}>
                  <span className={styles.btnTitle}>Meus Servidores</span>
                  <span className={styles.btnSub}>Servidores que você criou ou participa ({savedServers.length})</span>
                </div>
                <span className={styles.btnArrow}><i className="fa-solid fa-arrow-right" /></span>
              </button>
            </div>
          </div>
        )}

        {/* ── 6. MEUS SERVIDORES ── */}
        {tab === 'my-servers' && (
          <div className={styles.actionPanel}>
            <button className={styles.backBtn} onClick={() => { setTab('servers-menu'); setError(''); }}>
              <i className="fa-solid fa-arrow-left" /> Voltar
            </button>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconLarge}><i className="fa-solid fa-list" /></div>
              <h2 className={styles.panelTitle}>Meus Servidores</h2>
              <p className={styles.panelDesc}>
                Seus servidores permanentes salvos. Clique em um para entrar.
              </p>
            </div>

            {savedServers.length === 0 ? (
              <div className={styles.emptyState}>
                Você ainda não participa de nenhum servidor.<br />
                Crie um novo servidor ou entre com um código de convite!
              </div>
            ) : (
              <div className={styles.serverList}>
                {savedServers.map((s) => (
                  <div 
                    key={s.id} 
                    className={styles.serverCard} 
                    onClick={() => handleSelectSavedServer(s)}
                    title={`Entrar em ${s.name}`}
                  >
                    <div className={styles.serverCardLogo}>
                      {s.icon_url ? (
                        <img src={s.icon_url} alt={s.name} />
                      ) : (
                        <span>{s.name ? s.name.charAt(0).toUpperCase() : 'S'}</span>
                      )}
                    </div>
                    <div className={styles.serverCardInfo}>
                      <div className={styles.serverCardName}>{s.name}</div>
                      <div className={styles.serverCardCode}>Código: {s.code}</div>
                    </div>
                    <span className={`${styles.serverRoleBadge} ${s.role === 'owner' ? styles.ownerBadge : styles.memberBadge}`}>
                      <i className={s.role === 'owner' ? 'fa-solid fa-crown' : 'fa-solid fa-user'} />
                      {s.role === 'owner' ? 'Dono' : 'Membro'}
                    </span>
                    <button 
                      className={styles.serverDeleteBtn} 
                      onClick={(e) => handleRemoveSavedServer(e, s.id)}
                      title="Remover da lista"
                    >
                      <i className="fa-solid fa-xmark" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── 7. CRIAR SERVIDOR PERMANENTE ── */}
        {tab === 'create-server' && (
          <div className={styles.actionPanel}>
            <button className={styles.backBtn} onClick={() => { setTab('servers-menu'); setError(''); }}>
              <i className="fa-solid fa-arrow-left" /> Voltar
            </button>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconLarge}><i className="fa-solid fa-shield-halved" /></div>
              <h2 className={styles.panelTitle}>Criar Novo Servidor</h2>
              <p className={styles.panelDesc}>
                Dê um nome exclusivo para o seu servidor permanente. Ele sempre estará ativo e disponível.
              </p>
            </div>

            <div className={styles.formGroup}>
              <label className={styles.inputLabel}>Nome do Servidor (máx. 40 caracteres)</label>
              <div className={styles.codeInputWrapper}>
                <input
                  className={styles.codeInput}
                  type="text"
                  placeholder="Ex: Servidor dos Amigos"
                  value={localServerName}
                  maxLength={40}
                  minLength={2}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setLocalServerName(e.target.value);
                    setError('');
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleCreateServer(); }}
                  autoFocus
                />
              </div>
              <span className={styles.inputHint}>{localServerName.length}/40 caracteres</span>
            </div>

            {error && <div className={styles.errorBox}>{error}</div>}

            <button
              className={styles.actionBtn}
              onClick={handleCreateServer}
              disabled={loading || !localServerName.trim()}
            >
              {loading ? <span className={styles.spinner} /> : <><i className="fa-solid fa-shield-halved" /> Criar Servidor Permanente</>}
            </button>
          </div>
        )}

        {/* ── 8. ENTRAR EM UM SERVIDOR PERMANENTE ── */}
        {tab === 'join-server' && (
          <div className={styles.actionPanel}>
            <button className={styles.backBtn} onClick={() => { setTab('servers-menu'); setError(''); setCode(''); }}>
              <i className="fa-solid fa-arrow-left" /> Voltar
            </button>
            <div className={styles.panelHeader}>
              <div className={styles.panelIconLarge}><i className="fa-solid fa-globe" /></div>
              <h2 className={styles.panelTitle}>Entrar em um Servidor</h2>
              <p className={styles.panelDesc}>
                Digite o código ou link permanente do servidor compartilhado com você.
              </p>
            </div>

            <div className={styles.codeInputWrapper}>
              <input
                className={styles.codeInput}
                type="text"
                placeholder="Ex: SRV-AB3X7 ou link permanente"
                value={code}
                maxLength={500}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setCode(e.target.value);
                  setError('');
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') handleJoinRoom(); }}
                autoFocus
              />
            </div>

            {error && <div className={styles.errorBox}>{error}</div>}

            <button
              className={styles.actionBtn}
              onClick={handleJoinRoom}
              disabled={loading || !code.trim()}
            >
              {loading ? <span className={styles.spinner} /> : <><i className="fa-solid fa-arrow-right-to-bracket" /> Entrar no Servidor</>}
            </button>

            {!(window as any).electron && code.trim().length >= 4 && (
              <a 
                href={`concord://join?code=${code.trim().toUpperCase()}`}
                className={styles.secondaryBtn}
                style={{ marginTop: '6px', textDecoration: 'none', justifyContent: 'center', fontWeight: 600 }}
              >
                <i className="fa-solid fa-desktop" /> Abrir no App Desktop
              </a>
            )}
          </div>
        )}

        {/* Footer info */}
        <p className={styles.footer}>
          Concord WebRTC • Criptografado de ponta a ponta
          {(/electron/i.test(navigator.userAgent) || !!(window as any).electron) && ` • v${appVersion}`}
        </p>
      </div>
    </div>
  );
};
