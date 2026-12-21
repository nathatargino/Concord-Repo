import React, { useEffect, useState } from 'react';
import { useAppStore } from '../stores/useAppStore';
import { MICROSOFT_STORE_WEB_URL } from '../config';
import styles from './UpdateBanner.module.css';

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

interface Props {
  isLoadingScreenVisible: boolean;
}

/**
 * Banner não-intrusivo para atualizações baixadas em segundo plano (GitHub + Microsoft Store)
 * e modal de compatibilidade quando o servidor exigir atualização para chamadas de voz.
 *
 * Regra crítica: NUNCA recarrega/reinicia automaticamente enquanto o usuário estiver em call ativa.
 */
export const UpdateBanner: React.FC<Props> = ({ isLoadingScreenVisible }) => {
  const inVoice = useAppStore((s) => s.inVoice);
  const clientOutdated = useAppStore((s) => s.clientOutdated);
  const setClientOutdated = useAppStore((s) => s.setClientOutdated);
  const setIsApplyingUpdate = useAppStore((s) => s.setIsApplyingUpdate);

  const [updateStatus, setUpdateStatus] = useState<UpdateStatusInfo | null>(null);
  const [isWindowsStore, setIsWindowsStore] = useState(false);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  useEffect(() => {
    const electron = typeof window !== 'undefined' ? (window as any).electronAPI || (window as any).electron : null;
    if (!electron?.onUpdateStatus) return;

    electron.isWindowsStore?.().then((v: boolean) => setIsWindowsStore(Boolean(v))).catch(() => {});
    electron.getUpdateStatus?.().then((st: UpdateStatusInfo) => {
      if (st) setUpdateStatus(st);
    }).catch(() => {});

    const unsub = electron.onUpdateStatus((next: UpdateStatusInfo) => {
      setUpdateStatus(next);
    });
    return () => {
      unsub?.();
    };
  }, []);

  if (isLoadingScreenVisible) return null;

  const electron = typeof window !== 'undefined' ? (window as any).electronAPI || (window as any).electron : null;

  const handleApplyReadyUpdate = () => {
    if (!electron) {
      window.location.reload();
      return;
    }
    if (updateStatus?.updateKind === 'store' || updateStatus?.status === 'store-update-required' || updateStatus?.status === 'store-update-available') {
      electron.openStoreUpdate?.().catch(() => {
        window.open(updateStatus?.storeWebUrl || MICROSOFT_STORE_WEB_URL, '_blank', 'noopener,noreferrer');
      });
      return;
    }
    setIsApplyingUpdate(true);
    const delayMs = updateStatus?.updateKind === 'ota' ? 350 : 900;
    setTimeout(() => {
      electron.installUpdate?.();
    }, delayMs);
  };

  const handleOpenStore = () => {
    if (electron?.openStoreUpdate) {
      electron.openStoreUpdate().catch(() => {
        window.open(clientOutdated?.storeWebUrl || updateStatus?.storeWebUrl || MICROSOFT_STORE_WEB_URL, '_blank', 'noopener,noreferrer');
      });
    } else {
      window.open(clientOutdated?.storeWebUrl || MICROSOFT_STORE_WEB_URL, '_blank', 'noopener,noreferrer');
    }
  };

  // 1. Modal de bloqueio quando o servidor informar que o cliente está incompatível com calls
  if (clientOutdated?.blocking) {
    const isReadyToApply = updateStatus?.status === 'downloaded';
    const isDownloading = updateStatus?.status === 'downloading' || updateStatus?.status === 'available';

    return (
      <div className={styles.modalOverlay} role="dialog" aria-modal="true" aria-label="Atualização obrigatória">
        <div className={styles.modalCard}>
          <div className={styles.modalHeader}>
            <div className={styles.modalIcon}>
              <i className="fa-solid fa-triangle-exclamation" />
            </div>
            <div>
              <h3 className={styles.modalTitle}>Atualização necessária para calls</h3>
            </div>
          </div>
          <p className={styles.modalBody}>{clientOutdated.message}</p>
          <div className={styles.modalActions}>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setClientOutdated(null)}
            >
              Agora não
            </button>
            {isReadyToApply ? (
              <button type="button" className={styles.primaryBtn} onClick={handleApplyReadyUpdate}>
                <i className="fa-solid fa-rotate-right" />
                <span>
                  {updateStatus?.updateKind === 'ota' ? 'Atualizar agora (2s)' : 'Reiniciar para Atualizar'}
                </span>
              </button>
            ) : isDownloading ? (
              <button type="button" className={styles.primaryBtn} disabled style={{ opacity: 0.75, cursor: 'wait' }}>
                <i className="fa-solid fa-circle-notch fa-spin" />
                <span>Baixando ({Math.round(updateStatus?.percent ?? 0)}%)...</span>
              </button>
            ) : isWindowsStore || updateStatus?.status === 'store-update-required' ? (
              <button type="button" className={styles.primaryBtn} onClick={handleOpenStore}>
                <i className="fa-brands fa-microsoft" />
                <span>Atualizar na Microsoft Store</span>
              </button>
            ) : electron ? (
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => electron.checkForUpdates?.()}
              >
                <i className="fa-solid fa-download" />
                <span>Verificar e Atualizar</span>
              </button>
            ) : (
              <button type="button" className={styles.primaryBtn} onClick={() => window.location.reload()}>
                <i className="fa-solid fa-rotate-right" />
                <span>Recarregar página</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. Banner não-intrusivo para OTA / update nativo pronto ou atualização obrigatória da Store
  const status = updateStatus?.status;
  const shouldShowBanner =
    status === 'downloaded' || status === 'store-update-required';

  if (!shouldShowBanner || !updateStatus) return null;

  const bannerKey = `${status}:${updateStatus.version || ''}:${updateStatus.updateKind || ''}`;
  if (dismissedKey === bannerKey) return null;

  const versionLabel = updateStatus.version ? ` v${updateStatus.version}` : '';
  const isStoreRequired = status === 'store-update-required';
  const isOta = updateStatus.updateKind === 'ota';

  let title = isStoreRequired
    ? `Atualização obrigatória${versionLabel} na Microsoft Store`
    : `Nova versão${versionLabel} pronta para aplicar`;

  let subtitle = isStoreRequired
    ? 'Atualize pela Microsoft Store para manter total compatibilidade com as chamadas de voz.'
    : inVoice
      ? 'Você está em uma call — o Concord não vai interromper sua chamada. Aplique quando quiser ou ao reabrir.'
      : isOta
        ? 'Atualização rápida (~2 segundos) pronta. Clique para recarregar na nova versão.'
        : 'Clique para reiniciar o Concord e instalar a nova versão em segundo plano.';

  const actionLabel = isStoreRequired
    ? 'Abrir Microsoft Store'
    : isOta
      ? 'Atualizar agora'
      : 'Reiniciar e Atualizar';

  return (
    <div
      className={`${styles.banner} ${isStoreRequired ? styles.bannerWarning : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className={`${styles.icon} ${isStoreRequired ? styles.iconWarning : ''}`}>
        <i className={`fa-solid ${isStoreRequired ? 'fa-store' : 'fa-sparkles'}`} />
      </div>
      <div className={styles.textGroup}>
        <span className={styles.title}>{title}</span>
        <span className={styles.subtitle}>{subtitle}</span>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.primaryBtn} onClick={handleApplyReadyUpdate}>
          <i className={isStoreRequired ? 'fa-brands fa-microsoft' : 'fa-solid fa-rotate-right'} />
          <span>{actionLabel}</span>
        </button>
        <button
          type="button"
          className={styles.dismissBtn}
          onClick={() => setDismissedKey(bannerKey)}
          title="Fechar aviso"
          aria-label="Fechar aviso"
        >
          <i className="fa-solid fa-xmark" />
        </button>
      </div>
    </div>
  );
};
