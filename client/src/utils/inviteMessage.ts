export function getInviteBaseUrl(): string {
  const isElectron =
    typeof window !== 'undefined' &&
    (/electron/i.test(navigator.userAgent) || Boolean((window as any).electron || (window as any).electronAPI));
  if (isElectron) {
    return 'https://concord-repo.pages.dev';
  }
  return typeof window !== 'undefined' ? window.location.origin : 'https://concord-repo.pages.dev';
}

export function buildMusicRoomInviteText(params: {
  id: string;
  code: string;
  name?: string;
}): string {
  const baseUrl = getInviteBaseUrl();
  const inviteUrl = `${baseUrl}/#/room/${params.id}?code=${params.code}&music=1`;
  const trimmedName = (params.name || '').trim();
  const roomLabel = trimmedName
    ? /^sala\s+de\s+m[úu]sica\b/i.test(trimmedName)
      ? trimmedName
      : `Sala de Música ${trimmedName}`
    : 'Sala de Música';

  return `Venha ouvir música comigo na ${roomLabel} no Concord (válida por 14h)!\nLink direto: ${inviteUrl}\nCódigo de convite: ${params.code}`;
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof window !== 'undefined') {
    const electronBridge = (window as any).electronAPI || (window as any).electron;
    if (electronBridge?.copyToClipboard) {
      electronBridge.copyToClipboard(text);
      return;
    }
  }
  await navigator.clipboard.writeText(text);
}
