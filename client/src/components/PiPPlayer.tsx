import React, { useEffect, useRef, useState, useCallback } from 'react';
import styles from './PiPPlayer.module.css';

export const PiPPlayer: React.FC = () => {
  const isStreamingFromHash = typeof window !== 'undefined' && window.location.hash.includes('streaming=');
  const serviceFromHash = (typeof window !== 'undefined' ? (new URLSearchParams(window.location.hash.split('?')[1] || '').get('streaming') || '') : '') as 'netflix' | 'prime' | 'crunchyroll' | '';
  const [isStreaming, setIsStreaming] = useState(isStreamingFromHash);
  const [streamingService, setStreamingService] = useState<'netflix' | 'prime' | 'crunchyroll' | ''>(serviceFromHash);
  const [videoId, setVideoId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [title, setTitle] = useState('');
  const [showCenterBtn, setShowCenterBtn] = useState(false);

  const [isDraggingSeek, setIsDraggingSeek] = useState(false);
  const [seekValue, setSeekValue] = useState(0);
  const [volume, setVolume] = useState<number>(50);
  const volumeRef = useRef<number>(50);
  const playerRef = useRef<any>(null);
  // Ref for currentTime to avoid stale closures in the videoId effect
  const currentTimeRef = useRef<number>(0);

  useEffect(() => {
    volumeRef.current = volume;
    if (playerRef.current?.setVolume) {
      try {
        playerRef.current.setVolume(volume);
        if (volume === 0) {
          playerRef.current.mute();
        } else {
          playerRef.current.unMute();
        }
      } catch (e) {
        console.debug('Error setting PiP volume in effect:', e);
      }
    }
  }, [volume]);

  useEffect(() => {
    const electron = (window as any).electron;
    if (electron && electron.onPipSync) {
      const unsubscribe = electron.onPipSync((state: any) => {
        if (!state) return;
        if (state.isStreaming !== undefined) {
          setIsStreaming(Boolean(state.isStreaming));
        }
        if (state.service !== undefined) {
          setStreamingService(state.service);
        }
        if (state.videoId !== undefined) {
          if (!state.videoId && !state.isStreaming) {
            handleClose();
            return;
          }
          setVideoId(state.videoId);
        }
        if (state.isPlaying !== undefined) setIsPlaying(state.isPlaying);
        if (state.duration !== undefined) setDuration(state.duration);
        if (state.title !== undefined) setTitle(state.title);

        if (state.volume !== undefined) {
          const vol = Number(state.volume);
          setVolume(vol);
          volumeRef.current = vol;
          if (playerRef.current) {
            try {
              playerRef.current.setVolume(vol);
              if (vol === 0) {
                playerRef.current.mute();
              } else {
                playerRef.current.unMute();
              }
            } catch (e) {
              console.debug('Error setting PiP volume:', e);
            }
          }
        }

        if (state.currentTime !== undefined && !isDraggingSeek) {
          currentTimeRef.current = state.currentTime;
          setCurrentTime(state.currentTime);
          if (playerRef.current?.seekTo && Math.abs(state.currentTime - (playerRef.current?.getCurrentTime() || 0)) > 2) {
            playerRef.current.seekTo(state.currentTime, true);
          }
        }
      });
      return unsubscribe;
    }
  }, [isDraggingSeek]);

  // Sincronizar o estado interno do YouTube quando isPlaying muda via prop
  useEffect(() => {
    if (isStreaming) return;
    if (playerRef.current?.playVideo && playerRef.current?.pauseVideo) {
      try {
        if (isPlaying) playerRef.current.playVideo();
        else playerRef.current.pauseVideo();
      } catch (e) {
        console.debug('Player toggle error in PiP:', e);
      }
    }
  }, [isPlaying, isStreaming]);

  const sendAction = (action: string, payload?: any) => {
    const electron = (window as any).electron;
    if (electron && electron.sendPipAction) {
      electron.sendPipAction(action, payload);
    }
  };

  const handleClose = () => {
    const electron = (window as any).electron;
    if (electron?.closePipWindow) {
      electron.closePipWindow();
    } else {
      window.close();
    }
  };

  const handlePlayPause = () => {
    if (isPlaying) {
      sendAction('pause');
    } else {
      sendAction('play');
    }
  };

  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // Movimentação dinâmica da janela através do mouse
  const handleDragMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, a')) return;

    dragCleanupRef.current?.();

    let startX = e.screenX;
    let startY = e.screenY;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = moveEvent.screenX - startX;
      const deltaY = moveEvent.screenY - startY;
      startX = moveEvent.screenX;
      startY = moveEvent.screenY;
      if (deltaX !== 0 || deltaY !== 0) {
        (window as any).electron?.movePipWindow?.(deltaX, deltaY);
      }
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const formatTime = (secs: number) => {
    if (!secs || isNaN(secs)) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  // Injetar CSS dentro do iframe do YouTube para ocultar overlays nativos.
  const injectPiPCSS = useCallback(() => {
    try {
      let iframe: HTMLIFrameElement | null = null;
      if (typeof playerRef.current?.getIframe === 'function') {
        iframe = playerRef.current.getIframe();
      }
      if (!iframe) {
        const el = document.getElementById('pip-yt-player');
        if (el && el.tagName === 'IFRAME') {
          iframe = el as HTMLIFrameElement;
        } else if (el) {
          iframe = el.querySelector('iframe');
        }
      }
      const doc = iframe?.contentDocument || iframe?.contentWindow?.document;
      if (doc?.head && !doc.getElementById('concord-pip-override')) {
        const s = doc.createElement('style');
        s.id = 'concord-pip-override';
        s.textContent = `
          .ytp-chrome-top,
          .ytp-show-cards-title,
          .ytp-title,
          .ytp-watermark,
          .ytp-pause-overlay,
          .ytp-ce-element,
          .ytp-paid-content-overlay,
          .ytp-chrome-bottom {
            display: none !important;
            opacity: 0 !important;
            pointer-events: none !important;
          }
          video {
            object-fit: contain !important;
          }
        `;
        doc.head.appendChild(s);
      }
    } catch (e) {
      // Ignorar cross-origin se houver restrição
    }
  }, []);

  useEffect(() => {
    if (isStreaming) return;
    if (!videoId) return;

    const loadPlayer = () => {
      const YTState = (window as any).YT?.PlayerState;
      try {
        if (playerRef.current) {
          try {
            playerRef.current.destroy();
          } catch (e) {}
          playerRef.current = null;
        }

        playerRef.current = new (window as any).YT.Player('pip-yt-player', {
          videoId,
          playerVars: {
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            rel: 0,
            showinfo: 0,
            iv_load_policy: 3,
            start: Math.floor(currentTimeRef.current),
            origin: window.location.origin
          },
          events: {
            onReady: (e: any) => {
              try {
                e.target.setVolume(volumeRef.current);
                if (volumeRef.current === 0) {
                  e.target.mute();
                } else {
                  e.target.unMute();
                }
              } catch (err) {}
              if (currentTimeRef.current > 0) {
                e.target.seekTo(currentTimeRef.current, true);
              }
              if (isPlaying) {
                e.target.playVideo();
              } else {
                e.target.pauseVideo();
              }
              injectPiPCSS();
            },
            onStateChange: (e: any) => {
              injectPiPCSS();
              if (e.data === YTState?.ENDED) {
                sendAction('skip');
              } else if (e.data === YTState?.PLAYING) {
                try {
                  e.target.setVolume(volumeRef.current);
                  if (volumeRef.current === 0) {
                    e.target.mute();
                  } else {
                    e.target.unMute();
                  }
                } catch (err) {}
                if (!isPlaying) sendAction('play');
              } else if (e.data === YTState?.PAUSED && isPlaying) {
                sendAction('pause');
              }
            }
          }
        });
      } catch (err) {
        console.error('Error creating YT player in PiP:', err);
      }
    };

    if (!(window as any).YT || !(window as any).YT.Player) {
      const tag = document.createElement('script');
      tag.src = "https://www.youtube.com/iframe_api";
      const firstScriptTag = document.getElementsByTagName('script')[0];
      firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag);
      (window as any).onYouTubeIframeAPIReady = loadPlayer;
    } else {
      loadPlayer();
    }

    return () => {
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {}
        playerRef.current = null;
      }
    };
  }, [videoId, injectPiPCSS, isStreaming]);

  const defaultTitle = isStreaming
    ? `${streamingService === 'netflix' ? 'Netflix' : streamingService === 'prime' ? 'Prime Video' : streamingService === 'crunchyroll' ? 'Crunchyroll' : 'Streaming'} - Concord PiP`
    : 'Concord PiP';

  return (
    <div className={styles.pipContainer}>
      {/* Barra superior de arraste */}
      <div className={styles.dragHeader} onMouseDown={handleDragMouseDown} title="Clique e arraste para mover o PiP">
        <div className={styles.dragHeaderLeft}>
          <span className={styles.gripIcon}>⠿</span>
          <span className={styles.dragTitle}>{title || defaultTitle}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {isStreaming && (
            <button className={styles.restoreBtn} onClick={handleClose} title="Restaurar vídeo na janela principal">
              <i className="fa-solid fa-arrow-down-left-and-up-right-to-center" style={{ fontSize: '11px' }} />
            </button>
          )}
          <button className={styles.closeBtn} onClick={handleClose} title="Fechar PiP">
            <i className="fa-solid fa-xmark" style={{ fontSize: '12px' }} />
          </button>
        </div>
      </div>

      {/* Conteúdo PiP: se for streaming, a WebContentsView nativa é anexada sob o header */}
      {isStreaming ? (
        <div className={styles.streamingPipSurface} />
      ) : (
        <>
          {/* Área do vídeo YouTube */}
          <div
            className={styles.videoWrapper}
            onMouseEnter={() => setShowCenterBtn(true)}
            onMouseLeave={() => setShowCenterBtn(false)}
          >
            {videoId ? (
              <>
                <div className={styles.youtubeContainer}>
                  <div id="pip-yt-player" style={{ width: '100%', height: '100%' }} />
                </div>

                {/* Botão central de play/pause */}
                <div className={`${styles.centerPlayOverlay} ${showCenterBtn ? styles.centerPlayOverlayVisible : ''}`}>
                  <button
                    className={styles.centerPlayBtn}
                    onClick={handlePlayPause}
                    title={isPlaying ? 'Pausar' : 'Reproduzir'}
                  >
                    {isPlaying ? (
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6" y="4" width="4" height="16" rx="1" />
                        <rect x="14" y="4" width="4" height="16" rx="1" />
                      </svg>
                    ) : (
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="5 3 19 12 5 21 5 3" />
                      </svg>
                    )}
                  </button>
                </div>

                {/* Barra de progresso visível ao passar o mouse sobre o vídeo */}
                <div className={styles.videoOverlay}>
                  <div className={styles.bottomSeekRow}>
                    <span className={styles.timeLabel}>
                      {formatTime(isDraggingSeek ? seekValue : currentTime)}
                    </span>
                    <div className={styles.seekContainer}>
                      <input
                        type="range"
                        min={0}
                        max={duration || 100}
                        step={0.1}
                        value={isDraggingSeek ? seekValue : currentTime}
                        className={styles.seekBar}
                        onMouseDown={() => {
                          setIsDraggingSeek(true);
                          setSeekValue(currentTime);
                        }}
                        onChange={(e) => setSeekValue(parseFloat(e.target.value))}
                        onMouseUp={(e) => {
                          setIsDraggingSeek(false);
                          const targetTime = parseFloat((e.target as HTMLInputElement).value);
                          sendAction('seek', targetTime);
                        }}
                      />
                    </div>
                    <span className={styles.timeLabel}>{formatTime(duration)}</span>

                    {/* Controle de Volume integrado ao PiP */}
                    <div className={styles.volumeWrapper}>
                      <button
                        className={styles.volumeBtn}
                        onClick={() => {
                          const newVol = volume > 0 ? 0 : 50;
                          setVolume(newVol);
                          sendAction('volume', newVol);
                        }}
                        title={volume === 0 ? "Desmutar" : "Mutar"}
                      >
                        {volume === 0 ? (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>
                          </svg>
                        ) : (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M11 5L6 9H2v6h4l5 4V5z"></path>
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                          </svg>
                        )}
                      </button>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={volume}
                        onChange={(e) => {
                          const newVol = parseInt(e.target.value);
                          setVolume(newVol);
                          sendAction('volume', newVol);
                        }}
                        className={styles.volumeBar}
                        title={`Volume: ${volume}%`}
                      />
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className={styles.emptyState}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <circle cx="12" cy="12" r="10" />
                  <polygon points="10 8 16 12 10 16 10 8" fill="currentColor" stroke="none" />
                </svg>
                <span>Nenhum vídeo em reprodução</span>
              </div>
            )}
          </div>

          {/* Comandos de Controle fixos no bloco do PiP */}
          <div className={styles.commandsBar} onMouseDown={handleDragMouseDown}>
            <p className={styles.commandsLabel}>⎯⎯ CONTROLES ⎯⎯</p>
            <div className={styles.commandsGrid}>
              <button
                className={`${styles.cmdBtn} ${styles.btnPlay}`}
                onClick={() => sendAction('play')}
                title="Retomar música"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                <span>/play</span>
              </button>

              <button
                className={`${styles.cmdBtn} ${styles.btnPause}`}
                onClick={() => sendAction('pause')}
                title="Pausar música"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="4" width="4" height="16" />
                  <rect x="14" y="4" width="4" height="16" />
                </svg>
                <span>/pause</span>
              </button>

              <button
                className={`${styles.cmdBtn} ${styles.btnSkip}`}
                onClick={() => sendAction('skip')}
                title="Pular música"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="5 4 15 12 5 20 5 4" />
                  <line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                <span>/skip</span>
              </button>

              <button
                className={`${styles.cmdBtn} ${styles.btnClear}`}
                onClick={() => {
                  sendAction('clear');
                  handleClose();
                }}
                title="Limpar fila"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14H6L5 6" />
                  <path d="M10 11v6M14 11v6" />
                  <path d="M9 6V4h6v2" />
                </svg>
                <span>/clear</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
