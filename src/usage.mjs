// A single preference keeps consent and the installation ID in sync. Never export it.
const preference = 'shellx.usage.v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const projectToken = 'phc_oL3x3LRLjX6b593VsuUgbUqhuVzQXgQthoZKinBeTCfQ';

export function createUsage(storage, version, send = fetch) {
  let pending = new AbortController();
  let disabled = false;

  function read() {
    try { return storage.getItem(preference); }
    catch { return 'off'; }
  }

  function choose(enabled) {
    if (enabled && !disabled && uuid.test(read())) return;
    pending.abort();
    pending = new AbortController();
    disabled = true;
    storage.setItem(preference, enabled ? crypto.randomUUID() : 'off');
    disabled = !enabled;
  }

  // Only accept the individual fields below. Never spread a session or UI event.
  async function capture(event, fields) {
    const id = read();
    if (disabled || !uuid.test(id)) return;
    try {
      await send('https://eu.i.posthog.com/i/v0/e/', {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([pending.signal, AbortSignal.timeout(5000)]),
        body: JSON.stringify({
          api_key: projectToken, event, distinct_id: id,
          properties: { app_version: version, $geoip_disable: true, $process_person_profile: false, ...fields }
        })
      });
    } catch { /* Optional statistics never block a session or queue offline data. */ }
  }

  return {
    choose,
    undecided: () => read() === null,
    enabled: () => !disabled && uuid.test(read()),
    started: () => capture('app_started'),
    connected(protocol) {
      if (['ssh', 'telnet', 'serial', 'local'].includes(protocol)) return capture('session_connected', { protocol });
    },
    layout(count, stacked) {
      if (Number.isInteger(count) && count >= 1 && count <= 8) {
        return capture('layout_selected', { panes: count, stacked: stacked === true });
      }
    }
  };
}

export function setupUsage(get, version, showToast) {
  const usage = createUsage(localStorage, version);
  const dialog = get('usageConsent');
  const toggle = get('usageEnabled');
  get('privacyDetails').replaceChildren(...Array.from(get('usageDetails').children, p => p.cloneNode(true)));
  function save(enabled) {
    try { usage.choose(enabled); }
    catch { showToast('Statistics are off for this session. Could not save your privacy choice.'); }
    toggle.checked = usage.enabled();
  }
  function showConsent(firstRun) {
    dialog.returnValue = '';
    dialog.querySelector('details').open = false;
    dialog.addEventListener('close', () => {
      if (!firstRun && !dialog.returnValue) return;
      save(dialog.returnValue === 'allow');
      if (firstRun && toggle.checked) void usage.started();
    }, { once: true });
    dialog.showModal();
  }
  toggle.checked = usage.enabled();
  toggle.onchange = () => save(toggle.checked);
  get('reviewUsageConsent').onclick = () => showConsent(false);
  if (usage.undecided()) {
    showConsent(true);
  } else if (toggle.checked) {
    void usage.started();
  }
  return usage;
}
