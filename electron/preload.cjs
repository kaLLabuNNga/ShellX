const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nodebox', {
  openTabMenu: (sessionId, canRestart, canSave) => ipcRenderer.invoke('tab:menu', { sessionId, canRestart, canSave }),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  selectPrivateKey: () => ipcRenderer.invoke('ssh:select-private-key'),
  getProfilePassword: (profileId) => ipcRenderer.invoke('profiles:get-password', profileId),
  saveProfilePassword: (profileId, password) => ipcRenderer.invoke('profiles:save-password', { profileId, password }),
  deleteProfilePassword: (profileId) => ipcRenderer.invoke('profiles:delete-password', profileId),
  copyProfilePassword: (sourceId, targetId) => ipcRenderer.invoke('profiles:copy-password', { sourceId, targetId }),
  getSavedLoginPassword: (loginId) => ipcRenderer.invoke('saved-logins:get-password', loginId),
  saveSavedLoginPassword: (loginId, password) => ipcRenderer.invoke('saved-logins:save-password', { loginId, password }),
  deleteSavedLoginPassword: (loginId) => ipcRenderer.invoke('saved-logins:delete-password', loginId),
  connect: (request) => ipcRenderer.invoke('ssh:connect', request),
  listSerial: () => ipcRenderer.invoke('serial:list'),
  connectSerial: request => ipcRenderer.invoke('serial:connect', request),
  connectTelnet: (request) => ipcRenderer.invoke('telnet:connect', request),
  write: (sessionId, data) => ipcRenderer.invoke('ssh:write', { sessionId, data }),
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),
  writeClipboardText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  respondAuth: (sessionId, challengeId, responses) => ipcRenderer.invoke('ssh:auth-response', { sessionId, challengeId, responses }),
  resize: (sessionId, cols, rows) => ipcRenderer.invoke('ssh:resize', { sessionId, cols, rows }),
  disconnect: (sessionId) => ipcRenderer.invoke('ssh:disconnect', { sessionId }),
  startLogging: (sessionId) => ipcRenderer.invoke('logging:start', { sessionId }),
  stopLogging: (sessionId) => ipcRenderer.invoke('logging:stop', { sessionId }),
  openLogFolder: (filePath) => ipcRenderer.invoke('app:open-log-folder', filePath),
  onSessionEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('ssh:event', handler);
    return () => ipcRenderer.removeListener('ssh:event', handler);
  }
});
