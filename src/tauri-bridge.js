import { getBundleType, getVersion, BundleType } from '@tauri-apps/api/app';
import { check } from '@tauri-apps/plugin-updater';

if (window.__TAURI__) {
  const { core, event, window: windows } = window.__TAURI__;
  const current = windows.getCurrentWindow();
  async function invoke(command, args) {
    try { return await core.invoke(command, args); }
    catch (error) { throw new Error(String(error)); }
  }
  let listening;
  const connect = (protocol, request) => Promise.resolve(listening).then(() => invoke('connect', { protocol, request }));
  const secret = (group, id, action, password) => invoke('secret', { group, id, action, password });
  const decoders = new Map();
  window.shellx = {
    getVersion,
    sftp: (sessionId, request) => invoke('sftp', { sessionId, request }),
    sftpChunk: (sessionId, token, data) => core.invoke('sftp_chunk', data, {
      headers: { 'x-session': sessionId, 'x-chunk': token },
    }),
    canInstallUpdates: async () => (await getBundleType()) === BundleType.Nsis,
    checkForUpdate: () => check({ timeout: 10000 }),
    openDownloads: () => invoke('open_downloads'),
    backupExport: (data, password) => invoke('backup_export', { data, password }),
    backupOpen: () => invoke('backup_open'),
    backupPreview: (token, password) => invoke('backup_preview', { token, password }),
    backupApply: (token, profileIds, loginIds) => invoke('backup_apply', { token, profileIds, loginIds }),
    backupFinish: (token, rollback) => invoke('backup_finish', { token, rollback }),
    minimizeWindow: () => current.minimize(),
    toggleMaximizeWindow: () => current.toggleMaximize(),
    closeWindow: () => current.close(),
    saveTerminalOutput: (name, text) => invoke('save_terminal_output', { name, text }),
    selectPrivateKey: () => invoke('pick_key'),
    releaseKey: id => invoke('release_key', { id }),
    getProfilePassword: id => secret('profile', id, 'get'),
    saveProfilePassword: (id, pw) => secret('profile', id, pw ? 'save' : 'delete', pw),
    deleteProfilePassword: id => secret('profile', id, 'delete'),
    getSavedLoginPassword: id => secret('login', id, 'get'),
    saveSavedLoginPassword: (id, pw) => secret('login', id, pw ? 'save' : 'delete', pw),
    deleteSavedLoginPassword: id => secret('login', id, 'delete'),
    connect: request => connect('ssh', request),
    connectTelnet: request => connect('telnet', request),
    connectLocal: request => connect('local', request),
    connectSerial: request => connect('serial', request),
    listSerial: () => invoke('list_serial'),
    write: (sessionId, data) => invoke('write', { sessionId, data }),
    resize: (sessionId, cols, rows) => invoke('resize', { sessionId, cols, rows }),
    disconnect(sessionId) { decoders.delete(sessionId); return invoke('disconnect', { sessionId }); },
    respondAuth: (sessionId, challengeId, responses) => invoke('answer', { sessionId, challengeId, responses }),
    cancelAuth: (sessionId, challengeId) => invoke('answer', { sessionId, challengeId, responses: null }),
    readClipboardText: () => invoke('clipboard_read'),
    writeClipboardText: text => invoke('clipboard_write', { text }),
    pickLogFolder: () => invoke('pick_log_folder'),
    startLogging: sessionId => invoke('logging', { sessionId, start: true }),
    stopLogging: sessionId => invoke('logging', { sessionId, start: false }),
    openLogFolder: path => invoke('open_log_folder', { path }),
    onSessionEvent(callback) {
      listening = event.listen('session-event', ({ payload }) => {
        if (payload.type === 'data') {
          let decoder = decoders.get(payload.sessionId);
          if (!decoder) { decoder = new TextDecoder(); decoders.set(payload.sessionId, decoder); }
          payload.data = decoder.decode(Uint8Array.from(payload.bytes), { stream: true });
        }
        if (payload.type === 'closed' || payload.type === 'error') decoders.delete(payload.sessionId);
        callback(payload);
      });
      return () => listening.then(unlisten => unlisten());
    }
  };
  document.querySelector('.topbar').addEventListener('mousedown', e => {
    if (e.button || (e.target !== e.currentTarget && !e.target.closest('.brand'))) return;
    if (e.detail === 2) current.toggleMaximize(); else current.startDragging();
  });
}
