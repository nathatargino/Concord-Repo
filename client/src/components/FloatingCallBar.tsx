import React, { useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '../stores/useAppStore';
import { useAudioStore } from '../stores/useAudioStore';
import styles from './FloatingCallBar.module.css';

interface FloatingCallBarProps {
  onLeaveVoice: () => void;
  onLeaveMusicRoom?: () => void;
  onMusicAction?: (action: 'play' | 'pause' | 'skip') => void;
  onMusicSkipVote?: (vote: 'yes' | 'no', roomId?: string, token?: number) => void;
  onToggleMic?: () => void;
  onToggleDeafen?: () => void;
}

export const FloatingCallBar: React.FC<FloatingCallBarProps> = ({
  onLeaveVoice,
  onLeaveMusicRoom,
  onMusicAction,
  onMusicSkipVote,
  onToggleMic,
  onToggleDeafen,
}) => {
  const navigate = useNavigate();
  const {
    inVoice,
    activeCallInfo,
    activeMusicRoomInfo,
    currentVideoId,
    currentTrackTitle,
    trackMetaCache,
    isPlaying,
    musicSkipVote,
    setActiveRailContext,
    setIsMusicRoom,
    setIsServer,
  } = useAppStore();
  const { micMuted, setMicMuted, callMuted, setCallMuted, ytVol, setYtVol } = useAudioStore();
  const lastYtVolRef = useRef<number>(ytVol > 0 ? ytVol : 75);

  useEffect(() => {
    if (ytVol > 0) {
      lastYtVolRef.current = ytVol;
    }
  }, [ytVol]);

  // ── MODO CALL DE VOZ PERSISTENTE ──
  if (inVoice && activeCallInfo) {
    const handleReturnToCall = () => {
      setActiveRailContext(activeCallInfo.roomId);
      navigate(
        `/room/${activeCallInfo.roomId}?code=${activeCallInfo.code}${
          activeCallInfo.isServer ? '&server=1' : ''
        }`
      );
    };

    const handleMicClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (onToggleMic) {
        onToggleMic();
      } else {
        setMicMuted(!micMuted);
      }
    };

    const handleDeafenClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (onToggleDeafen) {
        onToggleDeafen();
      } else {
        setCallMuted(!callMuted);
      }
    };

    const handleDisconnect = (e: React.MouseEvent) => {
      e.stopPropagation();
      onLeaveVoice();
    };

    return (
      <div className={styles.bar}>
        <div className={styles.info} onClick={handleReturnToCall} title="Clique para voltar à sala">
          <span className={styles.pulseDot} />
          <div className={styles.texts}>
            <span className={styles.statusLabel}>Voz Conectada</span>
            <span className={styles.roomName}>{activeCallInfo.roomName || 'Chamada'}</span>
          </div>
        </div>

        <div className={styles.actions}>
          <button
            className={`${styles.iconBtn} ${micMuted ? styles.muted : ''}`}
            onClick={handleMicClick}
            title={micMuted ? 'Desmutar Microfone' : 'Mutar Microfone'}
          >
            <i className={micMuted ? 'fa-solid fa-microphone-slash' : 'fa-solid fa-microphone'} />
          </button>

          <button
            className={`${styles.iconBtn} ${callMuted ? styles.muted : ''}`}
            onClick={handleDeafenClick}
            title={callMuted ? 'Desativar Silenciar Áudio' : 'Silenciar Áudio (Deafen)'}
          >
            <i className={callMuted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-headphones'} />
          </button>

          <button
            className={styles.returnBtn}
            onClick={handleReturnToCall}
            title="Voltar para a chamada"
          >
            <i className="fa-solid fa-arrow-up-right-from-square" />
            <span>Voltar à Call</span>
          </button>

          <button
            className={styles.disconnectBtn}
            onClick={handleDisconnect}
            title="Desconectar da chamada"
          >
            <i className="fa-solid fa-phone-slash" />
          </button>
        </div>
      </div>
    );
  }

  // ── MODO SALA DE MÚSICA PERSISTENTE ──
  if (activeMusicRoomInfo) {
    const activeTitle =
      currentTrackTitle ||
      (currentVideoId ? trackMetaCache[currentVideoId]?.title : null) ||
      (currentVideoId ? 'Tocando do YouTube' : activeMusicRoomInfo.roomName || 'Sala de Música');

    const statusText = !currentVideoId
      ? 'Sala de Música'
      : isPlaying
        ? 'Ouvindo Música'
        : 'Música Pausada';

    const handleReturnToMusicRoom = () => {
      setIsServer(false);
      setIsMusicRoom(true);
      setActiveRailContext(activeMusicRoomInfo.roomId);
      navigate(`/room/${activeMusicRoomInfo.roomId}?code=${activeMusicRoomInfo.code}&music=1`);
    };

    const handleToggleMuteMusic = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (ytVol > 0) {
        lastYtVolRef.current = ytVol;
        setYtVol(0);
      } else {
        setYtVol(lastYtVolRef.current > 0 ? lastYtVolRef.current : 75);
      }
    };

    const handleLeaveMusic = (e: React.MouseEvent) => {
      e.stopPropagation();
      onLeaveMusicRoom?.();
    };

    return (
      <div className={`${styles.bar} ${styles.musicBar}`}>
        <div
          className={styles.info}
          onClick={handleReturnToMusicRoom}
          title={`Clique para voltar à ${activeMusicRoomInfo.roomName || 'Sala de Música'}`}
        >
          <span className={`${styles.musicIconBadge} ${isPlaying ? styles.musicIconPlaying : ''}`}>
            <i className="fa-solid fa-music" />
          </span>
          <div className={styles.texts}>
            <span className={`${styles.statusLabel} ${styles.musicStatusLabel}`}>
              {statusText}
              {currentVideoId && activeMusicRoomInfo.roomName ? ` • ${activeMusicRoomInfo.roomName}` : ''}
            </span>
            <span className={styles.roomName} title={activeTitle}>
              {activeTitle}
            </span>
          </div>
        </div>

        <div className={styles.actions}>
          {musicSkipVote && musicSkipVote.roomId === activeMusicRoomInfo.roomId && (
            <div className={styles.voteQuickGroup} title={`Votação para pular (${musicSkipVote.yesCount}/${musicSkipVote.requiredVotes})`}>
              <span className={styles.voteQuickLabel}>
                Pular? {musicSkipVote.yesCount}/{musicSkipVote.requiredVotes}
              </span>
              <button
                type="button"
                className={`${styles.voteQuickBtn} ${styles.voteQuickYes}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onMusicSkipVote?.('yes', musicSkipVote.roomId, musicSkipVote.token);
                }}
                title="Votar Sim para pular"
              >
                Sim
              </button>
              <button
                type="button"
                className={`${styles.voteQuickBtn} ${styles.voteQuickNo}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onMusicSkipVote?.('no', musicSkipVote.roomId, musicSkipVote.token);
                }}
                title="Votar Não"
              >
                Não
              </button>
            </div>
          )}

          {currentVideoId && (
            <>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  onMusicAction?.(isPlaying ? 'pause' : 'play');
                }}
                title={isPlaying ? 'Pausar música' : 'Retomar música'}
              >
                <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'}`} />
              </button>

              <button
                type="button"
                className={styles.iconBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  onMusicAction?.('skip');
                }}
                title="Pular faixa"
              >
                <i className="fa-solid fa-forward-step" />
              </button>
            </>
          )}

          <button
            type="button"
            className={`${styles.iconBtn} ${ytVol === 0 ? styles.muted : ''}`}
            onClick={handleToggleMuteMusic}
            title={ytVol === 0 ? 'Ativar som da música' : 'Silenciar música localmente'}
          >
            <i className={ytVol === 0 ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high'} />
          </button>

          <button
            type="button"
            className={styles.returnBtn}
            onClick={handleReturnToMusicRoom}
            title="Voltar para a Sala de Música"
          >
            <i className="fa-solid fa-arrow-up-right-from-square" />
            <span>Voltar à Sala</span>
          </button>

          <button
            type="button"
            className={styles.disconnectBtn}
            onClick={handleLeaveMusic}
            title="Sair da Sala de Música e parar música"
          >
            <i className="fa-solid fa-arrow-right-from-bracket" />
          </button>
        </div>
      </div>
    );
  }

  return null;
};
