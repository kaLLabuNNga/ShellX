// Electron supplies window.nodebox through its preload. Tauri uses the same interface.
if (window.__TAURI__) {
  const { core, event, menu, window: windows } = window.__TAURI__;
  const current = windows.getCurrentWindow();
  async function invoke(command, args) {
    try { return await core.invoke(command, args); }
    catch (error) { throw new Error(String(error)); }
  }
  let emitTabAction;
  let listening;
  const connect = (protocol, request) => Promise.resolve(listening).then(() => invoke('connect', { protocol, request }));
  const secret = (group, id, action, password) => invoke('secret', { group, id, action, password });
  const decoders = new Map();
  window.nodebox = {
    minimizeWindow: () => current.minimize(),
    toggleMaximizeWindow: () => current.toggleMaximize(),
    closeWindow: () => current.close(),
    async openTabMenu(sessionId, canRestart, canSave) {
      const item = (id, text, enabled = true) => ({ id, text, enabled, action: () => emitTabAction({ sessionId, type: 'tab-action', action: id }) });
      const popup = await menu.Menu.new({ items: [item('restart', 'Restart session', canRestart), item('duplicate', 'Duplicate session'), item('save', 'Save as profile…', canSave), { item: 'Separator' }, item('close', 'Close session')] });
      try { await popup.popup(); } finally { await popup.close(); }
    },
    selectPrivateKey: () => invoke('pick_key'),
    getProfilePassword: id => secret('profile', id, 'get'),
    saveProfilePassword: (id, pw) => secret('profile', id, pw ? 'save' : 'delete', pw),
    deleteProfilePassword: id => secret('profile', id, 'delete'),
    async copyProfilePassword(from, to) {
      const pw = await secret('profile', from, 'get');
      return pw ? secret('profile', to, 'save', pw) : false;
    },
    getSavedLoginPassword: id => secret('login', id, 'get'),
    saveSavedLoginPassword: (id, pw) => secret('login', id, pw ? 'save' : 'delete', pw),
    deleteSavedLoginPassword: id => secret('login', id, 'delete'),
    connect: request => connect('ssh', request),
    connectTelnet: request => connect('telnet', request),
    connectSerial: request => connect('serial', request),
    listSerial: () => invoke('list_serial'),
    write: (sessionId, data) => invoke('write', { sessionId, data }),
    resize: (sessionId, cols, rows) => invoke('resize', { sessionId, cols, rows }),
    disconnect(sessionId) { decoders.delete(sessionId); return invoke('disconnect', { sessionId }); },
    respondAuth: (sessionId, challengeId, responses) => invoke('answer', { sessionId, challengeId, responses }),
    readClipboardText: () => invoke('clipboard_read'),
    writeClipboardText: text => invoke('clipboard_write', { text }),
    startLogging: sessionId => invoke('logging', { sessionId, start: true }),
    stopLogging: sessionId => invoke('logging', { sessionId, start: false }),
    openLogFolder: path => invoke('open_log_folder', { path }),
    onSessionEvent(callback) {
      emitTabAction = callback;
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
    if (e.button || e.target.closest('button,input,select,label')) return;
    if (e.detail === 2) current.toggleMaximize(); else current.startDragging();
  });
}
