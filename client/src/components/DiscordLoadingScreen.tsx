import React, { useState, useEffect, useRef } from 'react';
import styles from './DiscordLoadingScreen.module.css';

interface Props {
  isReady: boolean;
  onFinished: () => void;
}

interface UpdateStatusInfo {
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'not-available'
    | 'store-update-available'
    | 'store-update-required'
    | 'error'
    | 'disabled';
  version?: string;
  percent?: number;
  message?: string;
  updateKind?: 'ota' | 'native' | 'store';
  mandatory?: boolean;
  storeDeepLink?: string;
  storeWebUrl?: string;
}

const STATUS_MESSAGES = [
  'Conectando aos servidores...',
  'Aquecendo os canais de voz...',
  'Carregando seus servidores e amigos...',
  'Sincronizando perfis e áudio HD...',
  'Tudo pronto! Preparando seu Hub...',
];

const DISCORD_TIPS = [
  'Clique no seu código no rodapé para copiar seu identificador completo!',
  'Sua chamada de voz permanece ativa enquanto você navega por outros servidores.',
  'Você pode silenciar ou ajustar o volume individual de qualquer membro clicando com o botão direito.',
  'Crie salas rápidas de 14 horas com streaming em grupo e áudio cristalino.',
];

export const DiscordLoadingScreen: React.FC<Props> = ({ isReady, onFinished }) => {
  const [msgIndex, setMsgIndex] = useState(0);
  const [tipIndex, setTipIndex] = useState(0);
  const [minTimeElapsed, setMinTimeElapsed] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const isElectronUpdater =
    typeof window !== 'undefined' &&
    Boolean((window as any).electron?.getUpdateStatus && (window as any).electron?.onUpdateStatus);

  const [updateState, setUpdateState] = useState<UpdateStatusInfo>({
    status: isElectronUpdater ? 'checking' : 'disabled',
  });
  const [updateSettled, setUpdateSettled] = useState(!isElectronUpdater);
  const installTriggeredRef = useRef(false);

  // Selecionar uma dica aleatória no início
  useEffect(() => {
    const randomTip = Math.floor(Math.random() * DISCORD_TIPS.length);
    setTipIndex(randomTip);
  }, []);

  // Rotacionar mensagens de status
  useEffect(() => {
    const interval = setInterval(() => {
      setMsgIndex((prev) => (prev + 1) % STATUS_MESSAGES.length);
    }, 700);
    return () => clearInterval(interval);
  }, []);

  // Garantir tempo mínimo para transição agradável (~2.6 segundos)
  useEffect(() => {
    const timer = setTimeout(() => {
      setMinTimeElapsed(true);
    }, 2600);
    return () => clearTimeout(timer);
  }, []);

  // Verificação automática de atualizações durante a animação de abertura (Electron)
  useEffect(() => {
    const electron = typeof window !== 'undefined' ? (window as any).electron : null;
    if (!electron?.getUpdateStatus || !electron?.onUpdateStatus) {
      setUpdateSettled(true);
      return;
    }

    let disposed = false;
    let checkTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      setUpdateSettled(true);
    }, 8000);

    const clearCheckTimeout = () => {
      if (checkTimeout) {
        clearTimeout(checkTimeout);
        checkTimeout = null;
      }
    };

    const handleStatus = (next: UpdateStatusInfo) => {
      if (disposed || !next) return;
      setUpdateState(next);

      if (next.status === 'available' || next.status === 'downloading') {
        clearCheckTimeout();
        setUpdateSettled(false);
      } else if (next.status === 'downloaded') {
        clearCheckTimeout();
        setUpdateSettled(false);
        if (!installTriggeredRef.current) {
          installTriggeredRef.current = true;
          const delayMs = next.updateKind === 'ota' ? 450 : 700;
          setTimeout(() => {
            if (!disposed) {
              electron.installUpdate?.();
            }
          }, delayMs);
        }
      } else if (
        next.status === 'not-available' ||
        next.status === 'store-update-available' ||
        next.status === 'store-update-required' ||
        next.status === 'error' ||
        next.status === 'disabled'
      ) {
        clearCheckTimeout();
        setUpdateSettled(true);
      }
    };

    const unsubscribe = electron.onUpdateStatus(handleStatus);

    // Tanto GitHub quanto Microsoft Store participam do fluxo unificado de verificação OTA na abertura
    electron.getUpdateStatus().then((initial: UpdateStatusInfo) => {
      if (disposed) return;
      if (initial?.status === 'idle') {
        electron.checkForUpdates?.();
      } else {
        handleStatus(initial);
      }
    }).catch(() => {
      clearCheckTimeout();
      if (!disposed) setUpdateSettled(true);
    });

    return () => {
      disposed = true;
      clearCheckTimeout();
      unsubscribe?.();
    };
  }, []);

  const isUpdating =
    updateState.status === 'available' ||
    updateState.status === 'downloading' ||
    updateState.status === 'downloaded';

  // Concluir transição quando dados, tempo mínimo e verificação de atualização estiverem prontos
  useEffect(() => {
    if (minTimeElapsed && isReady && updateSettled && !isUpdating && !isExiting) {
      setIsExiting(true);
      const exitTimer = setTimeout(() => {
        onFinished();
      }, 420);
      return () => clearTimeout(exitTimer);
    }
  }, [minTimeElapsed, isReady, updateSettled, isUpdating, isExiting, onFinished]);

  const versionSuffix = updateState.version ? ` v${updateState.version}` : '';
  let statusText = STATUS_MESSAGES[msgIndex];
  let subText = 'Carregando ambiente do Concord';

  if (updateState.status === 'checking' && !updateSettled) {
    statusText = 'Verificando atualizações...';
    subText = 'Procurando novidades do Concord';
  } else if (updateState.status === 'available') {
    statusText = `Atualização${versionSuffix} encontrada!`;
    subText = 'Iniciando download automaticamente...';
  } else if (updateState.status === 'downloading') {
    const pct = Math.max(0, Math.min(100, Math.round(updateState.percent ?? 0)));
    statusText = `Baixando atualização${versionSuffix}: ${pct}%`;
    subText = 'O Concord será atualizado e reiniciado automaticamente';
  } else if (updateState.status === 'downloaded') {
    statusText = updateState.updateKind === 'ota'
      ? `Atualização${versionSuffix} pronta! Aplicando...`
      : `Atualização${versionSuffix} pronta! Reiniciando...`;
    subText = updateState.updateKind === 'ota'
      ? 'Carregando a nova versão do Concord em instantes'
      : 'Instalando a nova versão em segundo plano';
  }

  const showDeterminateBar =
    updateState.status === 'downloading' || updateState.status === 'downloaded';
  const progressPercent =
    updateState.status === 'downloaded'
      ? 100
      : Math.max(2, Math.min(100, Math.round(updateState.percent ?? 0)));

  return (
    <div className={`${styles.loadingOverlay} ${isExiting ? styles.loadingOverlayExiting : ''}`}>
      <div className={styles.centerContainer}>
        {/* Logo Concord com Brilho Pulsante */}
        <div className={styles.logoWrapper}>
          <div className={styles.logoGlow} />
          <img src="/logo.png" alt="Concord" className={styles.logoImg} />
        </div>

        {/* Barra de Progresso Suave */}
        <div className={styles.progressContainer}>
          {showDeterminateBar ? (
            <div className={styles.progressBarDeterminate} style={{ width: `${progressPercent}%` }} />
          ) : (
            <div className={styles.progressBar} />
          )}
        </div>

        {/* Mensagem de Status Rotativa ou de Atualização */}
        <p className={styles.statusMessage}>{statusText}</p>
        <p className={styles.subText}>{subText}</p>
      </div>

      {/* Dica estilo Discord no Rodapé */}
      <div className={styles.tipBox}>
        <span className={styles.tipBadge}>Dica</span>
        <p className={styles.tipText}>{DISCORD_TIPS[tipIndex]}</p>
      </div>
    </div>
  );
};
