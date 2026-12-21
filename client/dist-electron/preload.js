"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
// Global deep-link caching and pub/sub to guarantee zero missed events
let cachedDeepLink = null;
const deepLinkListeners = new Set();
electron_1.ipcRenderer.on('deep-link', (_event, url) => {
    cachedDeepLink = url;
    for (const listener of deepLinkListeners) {
        try {
            listener(url);
        }
        catch (err) {
            console.error('[Preload] Error in onDeepLink listener:', err);
        }
    }
});
// Query initial deep link on startup if available in main process
electron_1.ipcRenderer.invoke('get-initial-deep-link').then((url) => {
    if (url) {
        cachedDeepLink = url;
        for (const listener of deepLinkListeners) {
            try {
                listener(url);
            }
            catch (err) {
                console.error('[Preload] Error in onDeepLink listener:', err);
            }
        }
    }
}).catch(() => { });
const electronBridge = {
    getAppVersion: () => electron_1.ipcRenderer.invoke('get-app-version'),
    getVersionInfo: () => electron_1.ipcRenderer.invoke('get-version-info'),
    isWindowsStore: () => electron_1.ipcRenderer.invoke('is-windows-store'),
    checkForUpdates: () => electron_1.ipcRenderer.send('check-for-updates'),
    getUpdateStatus: () => electron_1.ipcRenderer.invoke('get-update-status'),
    onUpdateStatus: (callback) => {
        const subscription = (_event, status) => callback(status);
        electron_1.ipcRenderer.on('update-status', subscription);
        return () => {
            electron_1.ipcRenderer.removeListener('update-status', subscription);
        };
    },
    installUpdate: () => electron_1.ipcRenderer.send('install-update'),
    openStoreUpdate: () => electron_1.ipcRenderer.invoke('open-store-update'),
    notifyOtaHealthy: () => electron_1.ipcRenderer.send('ota-boot-healthy'),
    onUpdateDownloaded: (callback) => {
        const subscription = (_event, version) => callback(version);
        electron_1.ipcRenderer.on('update-downloaded', subscription);
        return () => {
            electron_1.ipcRenderer.removeListener('update-downloaded', subscription);
        };
    },
    onUpdateMessage: (callback) => {
        const subscription = (_event, message) => callback(message);
        electron_1.ipcRenderer.on('update-message', subscription);
        return () => {
            electron_1.ipcRenderer.removeListener('update-message', subscription);
        };
    },
    minimize: () => electron_1.ipcRenderer.send('window-minimize'),
    maximize: () => electron_1.ipcRenderer.send('window-maximize'),
    close: () => electron_1.ipcRenderer.send('window-close'),
    copyToClipboard: (text) => electron_1.ipcRenderer.send('copy-to-clipboard', text),
    copyImageToClipboard: (url) => electron_1.ipcRenderer.invoke('copy-image-to-clipboard', url),
    forceUnmute: () => electron_1.ipcRenderer.send('force-unmute'),
    onDeepLink: (callback) => {
        deepLinkListeners.add(callback);
        if (cachedDeepLink) {
            const urlToDeliver = cachedDeepLink;
            setTimeout(() => {
                if (deepLinkListeners.has(callback)) {
                    callback(urlToDeliver);
                }
            }, 0);
        }
        return () => {
            deepLinkListeners.delete(callback);
        };
    },
    getInitialDeepLink: () => electron_1.ipcRenderer.invoke('get-initial-deep-link'),
    openBase64InBrowser: (data) => electron_1.ipcRenderer.send('open-base64-in-browser', data),
    savePreferences: (prefs) => electron_1.ipcRenderer.send('save-preferences', prefs),
    loadPreferences: () => electron_1.ipcRenderer.invoke('load-preferences'),
    saveSecureToken: (key, value) => electron_1.ipcRenderer.invoke('save-secure-token', key, value),
    loadSecureToken: (key) => electron_1.ipcRenderer.invoke('load-secure-token', key),
    toggleMiniPlayer: (isMini) => electron_1.ipcRenderer.send('toggle-mini-player', isMini),
    openPipWindow: (initialState) => electron_1.ipcRenderer.send('open-pip-window', initialState),
    openStreamingPip: (service, title) => electron_1.ipcRenderer.send('open-streaming-pip', { service, title }),
    onStreamingPipOpened: (callback) => {
        const subscription = (_event, data) => callback(data);
        electron_1.ipcRenderer.on('streaming-pip-opened', subscription);
        return () => electron_1.ipcRenderer.removeListener('streaming-pip-opened', subscription);
    },
    onStreamingPipClosed: (callback) => {
        const subscription = () => callback();
        electron_1.ipcRenderer.on('streaming-pip-closed', subscription);
        return () => electron_1.ipcRenderer.removeListener('streaming-pip-closed', subscription);
    },
    closePipWindow: () => electron_1.ipcRenderer.send('close-pip-window'),
    movePipWindow: (deltaX, deltaY) => electron_1.ipcRenderer.send('pip-move', { deltaX, deltaY }),
    sendPipAction: (action, payload) => electron_1.ipcRenderer.send('pip-action', action, payload),
    sendPipSync: (state) => electron_1.ipcRenderer.send('pip-sync', state),
    onPipAction: (callback) => {
        const subscription = (_event, action, payload) => callback(action, payload);
        electron_1.ipcRenderer.on('pip-action', subscription);
        return () => electron_1.ipcRenderer.removeListener('pip-action', subscription);
    },
    onPipSync: (callback) => {
        const subscription = (_event, state) => callback(state);
        electron_1.ipcRenderer.on('pip-sync', subscription);
        return () => electron_1.ipcRenderer.removeListener('pip-sync', subscription);
    },
    onPipClosed: (callback) => {
        const subscription = () => callback();
        electron_1.ipcRenderer.on('pip-closed', subscription);
        return () => electron_1.ipcRenderer.removeListener('pip-closed', subscription);
    },
    setYouTubeQuality: (quality) => electron_1.ipcRenderer.invoke('yt-set-quality', quality),
    getYouTubeQualities: () => electron_1.ipcRenderer.invoke('yt-get-qualities'),
    openStreamingView: (options) => electron_1.ipcRenderer.invoke('open-streaming-view', options),
    resizeStreamingView: (bounds) => electron_1.ipcRenderer.send('resize-streaming-view', bounds),
    closeStreamingView: (service) => electron_1.ipcRenderer.send('close-streaming-view', service),
    setActiveMediaTab: (tab) => electron_1.ipcRenderer.send('set-active-media-tab', tab),
    sendStreamingCommand: (command, payload) => electron_1.ipcRenderer.send('streaming-command', command, payload),
    streamingCommand: (command, payload) => electron_1.ipcRenderer.send('streaming-command', command, payload),
    setStreamingVolume: (volume) => electron_1.ipcRenderer.send('set-streaming-volume', volume),
    setModalActive: (active) => electron_1.ipcRenderer.send('set-modal-active', active),
    onStreamingEvent: (callback) => {
        const subscription = (_event, data) => callback(data);
        electron_1.ipcRenderer.on('streaming-event', subscription);
        return () => electron_1.ipcRenderer.removeListener('streaming-event', subscription);
    },
    syncStreamingPlayback: (data) => electron_1.ipcRenderer.send('sync-streaming-playback', data),
    navigateStreamingView: (service, url) => electron_1.ipcRenderer.send('navigate-streaming-view', { service, url }),
    navigateToTitle: (data) => electron_1.ipcRenderer.send('navigate-to-title', data),
    getStreamingState: (service) => electron_1.ipcRenderer.invoke('get-streaming-state', service),
    getScreenSources: () => electron_1.ipcRenderer.invoke('get-screen-sources'),
    selectScreenSource: (data) => electron_1.ipcRenderer.invoke('select-screen-source', data),
    showNotification: (options) => electron_1.ipcRenderer.send('show-chat-notification', options),
    showMusicVoteNotification: (options) => electron_1.ipcRenderer.send('show-music-vote-notification', options),
    onMusicSkipVoteAction: (cb) => {
        const subscription = (_event, data) => cb(data);
        electron_1.ipcRenderer.on('music-skip-vote-action', subscription);
        return () => {
            electron_1.ipcRenderer.removeListener('music-skip-vote-action', subscription);
        };
    },
    openGoogleAuth: (url) => electron_1.ipcRenderer.invoke('open-google-auth', url),
    cancelGoogleAuth: () => electron_1.ipcRenderer.send('cancel-google-auth'),
    getKeybinds: () => electron_1.ipcRenderer.invoke('get-keybinds'),
    setKeybinds: (data) => electron_1.ipcRenderer.invoke('set-keybinds', data),
    onGlobalShortcut: (cb) => {
        const subscription = (_event, action) => cb(action);
        electron_1.ipcRenderer.on('global-shortcut-triggered', subscription);
        return () => {
            electron_1.ipcRenderer.removeListener('global-shortcut-triggered', subscription);
        };
    },
    getAutoLaunch: () => electron_1.ipcRenderer.invoke('get-auto-launch'),
    setAutoLaunch: (enabled) => electron_1.ipcRenderer.invoke('set-auto-launch', enabled),
};
electron_1.contextBridge.exposeInMainWorld('electron', electronBridge);
electron_1.contextBridge.exposeInMainWorld('electronAPI', electronBridge);
