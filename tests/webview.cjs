const { setTimeout: delay } = require('node:timers/promises');

async function listen(server) {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

async function until(get, label) {
  for (let i = 0; i < 200; i++) {
    const value = await get();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + label);
}

async function attachWebView(child, debugPort) {
  const target = await until(async () => {
    if (child.exitCode !== null) throw new Error('Application exited: ' + child.exitCode);
    try { return (await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()).find(p => p.type === 'page' && p.url.includes('tauri.localhost')); }
    catch { return false; }
  }, 'WebView');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  };
  async function send(method, params) {
    const id = ++sequence;
    const timer = AbortSignal.timeout(15000);
    const response = await new Promise((resolve, reject) => {
      timer.addEventListener('abort', () => reject(new Error('WebView operation timed out')), { once: true });
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
    if (response.error || response.result.exceptionDetails) throw new Error(response.result?.exceptionDetails?.exception?.description || 'WebView evaluation failed');
    return response.result;
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
    return result.result.value;
  }
  await until(() => evaluate('Boolean(window.shellx && document.querySelector("#openTerminalSettings")?.onclick)'), 'ShellX UI');
  return { ws, evaluate, send };
}

module.exports = { attachWebView, listen, until };
