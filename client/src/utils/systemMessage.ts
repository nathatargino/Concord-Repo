import toast from 'react-hot-toast';
import { useAppStore, isActiveMusicRoomState } from '../stores/useAppStore';

/**
 * Envia uma notificação do sistema diretamente para o chat da sala/servidor ativo.
 * Em Salas de Música (sem chat), exibe a notificação via toast discreto.
 */
export function notifyInChat(message: string, channelId?: string) {
  const state = useAppStore.getState();
  if (isActiveMusicRoomState(state)) {
    const lower = String(message || '').toLowerCase();
    if (
      lower.includes('adicionado à fila') ||
      lower.includes('adicionou') ||
      lower.includes('à fila') ||
      lower.includes('iniciou a reprodução')
    ) {
      return;
    }
    toast(message, { icon: '🎵' });
    return;
  }
  state.addSystemMessage(message, channelId);
}
