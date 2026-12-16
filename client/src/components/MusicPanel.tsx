import React, { useState } from 'react';
import { notifyInChat } from '../utils/systemMessage';
import { useAppStore } from '../stores/useAppStore';
import { YouTubeSearchModal } from './YouTubeSearchModal';
import { extractPlaylistId, type YouTubePlaylistResult } from '../services/youtubeSearch';
import styles from './MusicPanel.module.css';

const DESKTOP_DOWNLOAD_URL = 'https://concord-repo.pages.dev/Concord-Setup.exe';

type Platform = 'youtube' | 'netflix' | 'prime' | 'crunchyroll';

// Netflix "N" icon (uses currentColor to match active/inactive tab color)
export const NetflixIcon = () => (
  <svg width="13" height="15" viewBox="0 0 111 190" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d="M0 0h30.4l40.3 117.4V0H111v190H81.4L40.3 71.5V190H0z" />
  </svg>
);

// Prime Video icon (simplified play screen inside box)
export const PrimeIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <path d="M10 8l5 3-5 3V8z" fill="currentColor" stroke="none" />
    <path d="M7 21h10" />
    <path d="M12 17v4" />
  </svg>
);

// Crunchyroll icon (official Crunchyroll eye/spiral in currentColor, 15x15)
export const CrunchyrollIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d="M2.933 13.467a10.55 10.55 0 1 1 21.067-.8V12c0-6.627-5.373-12-12-12S0 5.373 0 12s5.373 12 12 12h.8a10.617 10.617 0 0 1-9.867-10.533zM19.2 14a3.85 3.85 0 0 1-1.333-7.467A7.89 7.89 0 0 0 14 5.6a8.4 8.4 0 1 0 8.4 8.4 6.492 6.492 0 0 0-.133-1.6A3.415 3.415 0 0 1 19.2 14z" />
  </svg>
);

// YouTube icon (clean vector using currentColor to match studio monochrome switcher)
export const YouTubeIcon = ({ active }: { active?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0, opacity: active ? 1 : 0.8 }}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M22.54 6.42a2.78 2.78 0 0 0-1.95-1.96C18.88 4 12 4 12 4s-6.88 0-8.59.46A2.78 2.78 0 0 0 1.46 6.42 29 29 0 0 0 1 12a29 29 0 0 0 .46 5.58 2.78 2.78 0 0 0 1.95 1.96C5.12 20 12 20 12 20s6.88 0 8.59-.46a2.78 2.78 0 0 0 1.96-1.96A29 29 0 0 0 23 12a29 29 0 0 0-.46-5.58zM9.75 15.02V8.98L15.5 12l-5.75 3.02z"
    />
  </svg>
);

export const PLATFORMS: { id: Platform; label: string }[] = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'netflix', label: 'Netflix' },
  { id: 'prime', label: 'Prime' },
  { id: 'crunchyroll', label: 'Crunchyroll' },
];

interface Props {
  onRequestMusic: (url: string, title?: string, playNow?: boolean, requesterName?: string) => void;
  onRequestPlaylist?: (payload: {
    urlOrPlaylistId?: string;
    tracks?: Array<{ videoId: string; title?: string }>;
    playlistTitle?: string;
    playNow?: boolean;
    shuffle?: boolean;
    clientRequestedBy?: string;
  }) => void;
  onRemoveFromQueue: (token: number) => void;
  onReorderQueue: (oldIndex: number, newIndex: number) => void;
  onWatchSessionStart?: (data: { platform: 'netflix' | 'prime' | 'crunchyroll'; titleUrl: string; positionSeconds: number; isPlaying: boolean }) => void;
  inVoice: boolean;
}

function extractVideoId(url: string): string | null {
  const trimmed = url.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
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

export const MusicPanel: React.FC<Props> = ({ onRequestMusic, onRequestPlaylist, onRemoveFromQueue, onReorderQueue, onWatchSessionStart, inVoice }) => {
  const [url, setUrl] = useState('');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [trackTitle, setTrackTitle] = useState<string | null>(null);

  const [isOpeningStreaming, setIsOpeningStreaming] = useState(false);
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const {
    musicQueue,
    currentVideoId,
    currentTrackTitle,
    currentRequestedBy,
    trackMetaCache,
    cacheTrackMeta,
    isPlaying,
    activeStreaming,
    setActiveStreaming,
    activeMediaTab,
    setActiveMediaTab,
    streamingSessions,
    setStreamingSession,
    setShowVideoPlayer,
    isYouTubeSearchOpen,
    setIsYouTubeSearchOpen,
    watchSession,
  } = useAppStore();

  const selectedPlatform: Platform = (activeMediaTab as any) || 'youtube';
  const setSelectedPlatform = (p: Platform) => {
    (setActiveMediaTab as any)(p);
    const electron = (window as any).electron;
    if (electron?.setActiveMediaTab) {
      electron.setActiveMediaTab(p);
    }
  };

  const isElectron = !!(window as any).electron;

  const handleSyncAndWatch = (session: typeof watchSession) => {
    if (!session) return;
    if (!inVoice) {
      notifyInChat('Você precisa estar em uma call de voz para sincronizar com a Watch Party.');
      return;
    }
    const electron = (window as any).electron;
    setActiveStreaming({ service: session.platform as any, url: session.titleUrl });
    (setActiveMediaTab as any)(session.platform);
    (setStreamingSession as any)(session.platform, true);
    setShowVideoPlayer(true);

    const elapsed = session.isPlaying
      ? Math.max(0, (Date.now() - session.lastUpdated) / 1000)
      : 0;
    const targetSeconds = session.positionSeconds + elapsed;

    if (electron) {
      if (electron.setActiveMediaTab) {
        electron.setActiveMediaTab(session.platform);
      }
      if (electron.navigateToTitle) {
        electron.navigateToTitle({ service: session.platform, url: session.titleUrl, autoPlay: true });
      }
      setTimeout(() => {
        electron.syncStreamingPlayback?.({
          action: session.isPlaying ? 'play' : 'pause',
          positionSeconds: targetSeconds,
          service: session.platform,
        });
      }, 800);
    }
  };

  const handleStartWatchPartyFromSidebar = async (service: 'netflix' | 'prime' | 'crunchyroll') => {
    if (!inVoice) {
      notifyInChat('Você precisa estar em uma call de voz para iniciar uma Watch Party.');
      return;
    }
    const electron = (window as any).electron;
    let state: { url?: string; positionSeconds?: number; isPlaying?: boolean; hasVideo?: boolean } | null = null;
    if (electron?.getStreamingState) {
      try {
        state = await electron.getStreamingState(service);
      } catch {}
    }
    const fallbackUrl =
      state?.url ||
      (activeStreaming?.service === service ? activeStreaming.url : undefined) ||
      (service === 'netflix'
        ? 'https://www.netflix.com/browse'
        : service === 'prime'
        ? 'https://www.primevideo.com'
        : 'https://www.crunchyroll.com');

    onWatchSessionStart?.({
      platform: service,
      titleUrl: fallbackUrl,
      positionSeconds: state?.positionSeconds || 0,
      isPlaying: state?.isPlaying ?? true,
    });

    const label = service === 'netflix' ? 'Netflix' : service === 'prime' ? 'Prime Video' : 'Crunchyroll';
    notifyInChat(`Watch Party iniciada na ${label}. Todos na call já podem clicar em Sincronizar.`);
    setShowVideoPlayer(true);
  };

  const handleOpenStreaming = async (service: 'netflix' | 'prime' | 'crunchyroll', targetUrl?: string) => {
    if (!inVoice) {
      notifyInChat(`Você precisa estar em uma call de voz para assistir ${service === 'netflix' ? 'a Netflix' : service === 'prime' ? 'o Prime' : 'a Crunchyroll'}.`);
      return;
    }
    setIsOpeningStreaming(true);
    try {
      setActiveStreaming({ service: service as any, url: targetUrl });
      (setActiveMediaTab as any)(service);
      (setStreamingSession as any)(service, true);
      setShowVideoPlayer(true);
    } finally {
      setIsOpeningStreaming(false);
    }
  };

  const handleCloseStreaming = () => {
    const electron = (window as any).electron;
    const currentService = (selectedPlatform === 'netflix' || selectedPlatform === 'prime' || selectedPlatform === 'crunchyroll') ? selectedPlatform : activeStreaming?.service;
    if (currentService) {
      if (electron?.closeStreamingView) {
        electron.closeStreamingView(currentService);
      }
      (setStreamingSession as any)(currentService, false);
      const streamingList: ('netflix' | 'prime' | 'crunchyroll')[] = ['netflix', 'prime', 'crunchyroll'];
      const otherService = streamingList.find((s) => s !== currentService && (streamingSessions as any)?.[s]);
      if (otherService) {
        setActiveStreaming({ service: otherService as any });
        (setActiveMediaTab as any)(otherService);
        if (electron?.setActiveMediaTab) electron.setActiveMediaTab(otherService);
      } else {
        setActiveStreaming(null);
        setActiveMediaTab('youtube');
        setShowVideoPlayer(false);
        if (electron?.setActiveMediaTab) electron.setActiveMediaTab('youtube');
      }
    }
  };

  React.useEffect(() => {
    if (!currentVideoId) {
      setTrackTitle(null);
      return;
    }
    const queued = musicQueue.find(m => m.videoId === currentVideoId);
    if (queued?.title) {
      setTrackTitle(queued.title);
      return;
    }
    fetch(`https://noembed.com/embed?url=https://www.youtube.com/watch?v=${currentVideoId}`)
      .then(res => res.json())
      .then(data => {
        if (data.title) setTrackTitle(data.title);
      })
      .catch(() => {});
  }, [currentVideoId, musicQueue]);

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (index !== dragOverIndex) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = (e: React.DragEvent, newIndex: number) => {
    e.preventDefault();
    if (draggedIndex !== null && draggedIndex !== newIndex) {
      onReorderQueue(draggedIndex, newIndex);
    }
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inVoice) {
      notifyInChat('Você precisa estar em uma call de voz para adicionar vídeos.');
      return;
    }
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return;
    const myName = useAppStore.getState().myName;
    const playlistId = extractPlaylistId(trimmedUrl);
    const vId = extractVideoId(trimmedUrl);

    if (playlistId && onRequestPlaylist) {
      onRequestPlaylist({
        urlOrPlaylistId: trimmedUrl,
        playNow: false,
        clientRequestedBy: myName,
      });
      setSelectedPlatform('youtube');
      setUrl('');
      return;
    }

    if (vId) {
      cacheTrackMeta(vId, { requestedBy: myName });
      if (!currentVideoId || !isPlaying) {
        useAppStore.getState().setCurrentRequestedBy(myName);
      }
    }
    onRequestMusic(trimmedUrl, undefined, false, myName);
    setSelectedPlatform('youtube');
    setUrl('');
  };

  const handleSelectSearchPlaylist = (playlist: YouTubePlaylistResult) => {
    if (!inVoice) {
      notifyInChat('Você precisa estar em uma call de voz para adicionar playlists.');
      return;
    }
    if (!playlist.tracks.length) return;
    const myName = useAppStore.getState().myName;
    for (const t of playlist.tracks) {
      cacheTrackMeta(t.videoId, { title: t.title, requestedBy: myName });
    }
    if (!currentVideoId || !isPlaying) {
      useAppStore.getState().setCurrentRequestedBy(myName);
      if (playlist.tracks[0]?.title) {
        useAppStore.getState().setCurrentTrackTitle(playlist.tracks[0].title);
      }
    }
    if (onRequestPlaylist) {
      onRequestPlaylist({
        tracks: playlist.tracks.map((t) => ({ videoId: t.videoId, title: t.title })),
        playlistTitle: playlist.title,
        playNow: false,
        clientRequestedBy: myName,
      });
    } else {
      onRequestMusic(`https://www.youtube.com/playlist?list=${playlist.playlistId}`, playlist.title, false, myName);
    }
    setSelectedPlatform('youtube');
  };

  const handleSelectSearchVideo = (videoId: string, title?: string) => {
    if (!inVoice) {
      notifyInChat('Você precisa estar em uma call de voz para reproduzir vídeos.');
      return;
    }
    const myName = useAppStore.getState().myName;
    cacheTrackMeta(videoId, { title, requestedBy: myName });
    if (!currentVideoId || !isPlaying) {
      useAppStore.getState().setCurrentRequestedBy(myName);
      if (title) useAppStore.getState().setCurrentTrackTitle(title);
    }
    onRequestMusic(`https://www.youtube.com/watch?v=${videoId}`, title, false, myName);
    setSelectedPlatform('youtube');
    notifyInChat(`"${title || 'Vídeo'}" adicionado à fila!`);
    // Mantém o modal de busca do YouTube aberto para permitir adicionar mais músicas consecutivas
  };

  const activeVideoId = currentVideoId || (isPlaying && musicQueue[0]?.videoId ? musicQueue[0].videoId : null);
  const cachedMeta = activeVideoId ? trackMetaCache[activeVideoId] : null;
  const activeTitle = currentTrackTitle || trackTitle || cachedMeta?.title || (activeVideoId ? musicQueue.find(m => m.videoId === activeVideoId)?.title : null);
  const activeRequestedBy = currentRequestedBy || cachedMeta?.requestedBy || (activeVideoId ? musicQueue.find(m => m.videoId === activeVideoId)?.requestedBy : null);

  const isStreamingPlatform = selectedPlatform === 'netflix' || selectedPlatform === 'prime' || selectedPlatform === 'crunchyroll';
  const platformName = selectedPlatform === 'netflix' ? 'Netflix' : selectedPlatform === 'prime' ? 'Prime Video' : 'Crunchyroll';

  return (
    <div className={styles.panel}>
      {/* Header matching original layout */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <i className={`fa-solid fa-compact-disc ${styles.spinDisc}`}></i>
          <span>Mídia em Grupo</span>
        </div>
        {isPlaying || activeStreaming ? (
          <span className={styles.mediaStatusBadge}>
            <span className={styles.pulseDot} />
            <span>{activeStreaming ? 'Assistindo' : 'Tocando'}</span>
          </span>
        ) : (
          <span className={styles.mediaStatusBadgePaused}>
            <span>Pausada</span>
          </span>
        )}
      </div>

      {/* Platform Tabs com Layout Grade Bento 2x2 e indicador de status ao vivo */}
      <div className={styles.platformTabs} role="tablist" aria-label="Selecionar plataforma">
        {PLATFORMS.map((p) => {
          const isActive = selectedPlatform === p.id;
          const isLive = p.id === 'youtube' && Boolean(currentVideoId && isPlaying);

          return (
            <button
              key={p.id}
              id={`platform-tab-${p.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`${styles.platformTab} ${styles[`platformTab_${p.id}`] || ''} ${isActive ? (styles[`platformTabActive_${p.id}`] || styles.platformTabActive) : ''}`}
              onClick={() => setSelectedPlatform(p.id)}
              title={p.label}
            >
              <span className={styles.platformTabIcon}>
                {p.id === 'youtube' ? (
                  <YouTubeIcon active={isActive} />
                ) : p.id === 'netflix' ? (
                  <NetflixIcon />
                ) : p.id === 'prime' ? (
                  <PrimeIcon />
                ) : (
                  <CrunchyrollIcon />
                )}
              </span>
              <span className={styles.platformTabLabel}>{p.label}</span>
              {isLive && <span className={styles.platformTabLiveDot} title="Ativo / Watch Party" />}
            </button>
          );
        })}
      </div>

      <div className={styles.content}>
        {/* YouTube Section */}
        {selectedPlatform === 'youtube' && (
          <>
            {activeVideoId && (
              <div className={styles.currentTrack}>
                <img
                  src={`https://img.youtube.com/vi/${activeVideoId}/mqdefault.jpg`}
                  alt="Thumbnail"
                  className={styles.thumbnail}
                />
                <div className={styles.trackInfo}>
                  <span className={styles.trackLabel}>{isPlaying ? 'Tocando agora' : 'Música Pausada'}</span>
                  <span className={styles.trackName} title={activeTitle || activeVideoId}>
                    {activeTitle || 'Música do YouTube'}
                  </span>
                  {activeRequestedBy && (
                    <span className={styles.trackBy}>por {activeRequestedBy}</span>
                  )}
                </div>
              </div>
            )}

            {/* 1. Área "Buscar no YouTube" com cores da 2ª imagem e tamanho da 1ª imagem */}
            <button
              type="button"
              id="btnBuscarYouTube"
              className={styles.searchModalBtn}
              onClick={() => {
                if (!inVoice) {
                  notifyInChat('Você precisa estar em uma call de voz para buscar no YouTube.');
                  return;
                }
                setIsSearchModalOpen(true);
              }}
              disabled={!inVoice}
              title={inVoice ? "Buscar músicas no YouTube" : "Entre na call de voz para buscar no YouTube"}
            >
              <i className="fa-solid fa-magnifying-glass"></i>
              <span>Buscar no YouTube</span>
            </button>

            {/* 2. Input para colar a URL */}
            <form onSubmit={handleAdd} className={styles.mediaInputWrapper}>
              <input
                id="musicUrl"
                type="url"
                className={styles.mediaInput}
                placeholder={inVoice ? "Cole link de vídeo ou playlist..." : "Entre na call para colar links..."}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={!inVoice}
              />
            </form>

            {/* 3. Botão "Adicionar à fila" mantendo o padrão da 1ª imagem */}
            <button
              id="btnTransmitir"
              type="button"
              onClick={handleAdd}
              className={styles.actionButtonYoutube}
              disabled={!inVoice || !url.trim()}
              title={inVoice ? 'Adicionar à fila' : 'Entre na call para adicionar músicas'}
            >
              <i className="fa-solid fa-plus"></i>
              <span>Adicionar à Fila</span>
            </button>

            {/* Fila com feedback visual de arrastar */}
            {musicQueue.length > 0 && (
              <div className={styles.queue}>
                <div className={styles.queueHeader}>
                  Fila ({musicQueue.length})
                </div>
                <div className={styles.queueList}>
                  {musicQueue.map((item, i) => (
                    <div
                      key={item.token}
                      className={`${styles.queueItem} ${draggedIndex === i ? styles.queueItemDragging : ''} ${dragOverIndex === i && draggedIndex !== i ? styles.queueItemDragOver : ''}`}
                      draggable
                      onDragStart={(e) => handleDragStart(e, i)}
                      onDragOver={(e) => handleDragOver(e, i)}
                      onDragLeave={() => setDragOverIndex(null)}
                      onDrop={(e) => handleDrop(e, i)}
                      onDragEnd={handleDragEnd}
                    >
                      <span className={styles.dragHandle}>⋮⋮</span>
                      <img
                        src={`https://img.youtube.com/vi/${item.videoId}/default.jpg`}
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
                        className={styles.removeQueueBtn}
                        onClick={() => onRemoveFromQueue(item.token)}
                        title="Remover da fila"
                        aria-label="Remover da fila"
                      >
                        <i className="fa-solid fa-xmark" style={{ fontSize: '11px' }} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* Netflix / Prime Video Section */}
        {isStreamingPlatform && (
          <div className={styles.streamingSection}>
            {!isElectron ? (
              /* Web: desktop-only warning banner exactly matching Image 1 */
              <div className={styles.desktopOnlyBanner} role="alert">
                <div className={styles.desktopOnlyIcon}>
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="3" width="20" height="14" rx="2" />
                    <path d="M8 21h8M12 17v4" />
                  </svg>
                </div>
                <p className={styles.desktopOnlyTitle}>
                  {platformName} só funciona no App Desktop
                </p>
                <p className={styles.desktopOnlyDesc}>
                  Para assistir {platformName} junto com sua sala, você precisa do app desktop da Concord. Cada pessoa faz login com a própria conta — sem compartilhar senhas.
                </p>
                <a
                  id={`btn-download-for-${selectedPlatform}`}
                  href={DESKTOP_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.downloadAppBtn}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  Baixar App Desktop
                </a>
              </div>
            ) : (
              /* Desktop: Player Controls */
              <div className={styles.streamingControls}>
                {/* Banner de Watch Party ativa para este serviço */}
                {watchSession && watchSession.platform === selectedPlatform && (
                  <div className={styles.musicWatchPartyCard}>
                    <div className={styles.musicWatchPartyHeader}>
                      <span className={styles.pulseDot} />
                      <span className={styles.musicWatchPartyTitle}>Watch Party Ativa</span>
                    </div>
                    <p className={styles.musicWatchPartyText}>
                      Líder: <strong>{watchSession.startedByName || 'Amigo'}</strong> ({watchSession.isPlaying ? 'assistindo' : 'pausado'})
                    </p>
                    <button
                      type="button"
                      className={styles.musicWatchPartyBtn}
                      onClick={() => handleSyncAndWatch(watchSession)}
                      title="Sincronizar com a transmissão do grupo agora"
                    >
                      <i className="fa-solid fa-arrows-rotate"></i>
                      <span>Sincronizar Agora</span>
                    </button>
                  </div>
                )}

                {((streamingSessions as any)?.[selectedPlatform] || activeStreaming?.service === selectedPlatform) ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <button
                      type="button"
                      className={
                        selectedPlatform === 'netflix'
                          ? styles.actionButtonNetflix
                          : selectedPlatform === 'prime'
                          ? styles.actionButtonPrime
                          : styles.actionButtonCrunchyroll
                      }
                      onClick={() => {
                        if (watchSession && watchSession.platform === selectedPlatform) {
                          handleSyncAndWatch(watchSession);
                        } else {
                          setShowVideoPlayer(true);
                        }
                      }}
                    >
                      <i className="fa-solid fa-tv"></i>
                      <span>Assistir {selectedPlatform === 'netflix' ? 'NETFLIX' : selectedPlatform === 'prime' ? 'PRIME' : 'CRUNCHYROLL'}</span>
                    </button>
                    {(!watchSession || watchSession.platform !== selectedPlatform) && (
                      <button
                        type="button"
                        className={styles.musicWatchPartyBtn}
                        onClick={() => handleStartWatchPartyFromSidebar(selectedPlatform as 'netflix' | 'prime' | 'crunchyroll')}
                        title="Iniciar Watch Party do vídeo aberto agora para todos na call"
                      >
                        <i className="fa-solid fa-tower-broadcast"></i>
                        <span>Iniciar Watch Party</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.closeStreamingBtn}
                      onClick={handleCloseStreaming}
                    >
                      <i className="fa-solid fa-xmark"></i>
                      <span>Fechar Player da {platformName}</span>
                    </button>
                  </div>
                ) : (
                  <button
                    id={`btn-open-${selectedPlatform}`}
                    type="button"
                    className={
                      selectedPlatform === 'netflix'
                        ? styles.actionButtonNetflix
                        : selectedPlatform === 'prime'
                        ? styles.actionButtonPrime
                        : styles.actionButtonCrunchyroll
                    }
                    onClick={() => {
                      if (watchSession && watchSession.platform === selectedPlatform) {
                        handleSyncAndWatch(watchSession);
                      } else {
                        handleOpenStreaming(selectedPlatform);
                      }
                    }}
                    disabled={isOpeningStreaming || !inVoice}
                    title={inVoice ? undefined : "Entre na call de voz para abrir streaming"}
                  >
                    <i className={isOpeningStreaming ? 'fa-solid fa-spinner fa-spin' : (watchSession && watchSession.platform === selectedPlatform ? 'fa-solid fa-arrows-rotate' : 'fa-solid fa-play')}></i>
                    <span>
                      {isOpeningStreaming
                        ? 'Iniciando...'
                        : (watchSession && watchSession.platform === selectedPlatform
                            ? `Sincronizar e Assistir ${selectedPlatform === 'netflix' ? 'Netflix' : selectedPlatform === 'prime' ? 'Prime' : 'Crunchyroll'}`
                            : (selectedPlatform === 'netflix' ? 'Iniciar Netflix' : selectedPlatform === 'prime' ? 'Iniciar Prime' : 'Iniciar Crunchyroll'))}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <YouTubeSearchModal
        isOpen={isSearchModalOpen || isYouTubeSearchOpen}
        onClose={() => {
          setIsSearchModalOpen(false);
          setIsYouTubeSearchOpen(false);
        }}
        onSelectVideo={handleSelectSearchVideo}
        onSelectPlaylist={handleSelectSearchPlaylist}
        isCurrentlyPlaying={isPlaying}
      />
    </div>
  );
};
