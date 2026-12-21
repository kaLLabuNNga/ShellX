import { targetLabel } from './session-routing.mjs';

export function pasteReview(text) {
  let end = text.length;
  while (end && (text[end - 1] === '\r' || text[end - 1] === '\n')) end--;
  const body = text.slice(0, end);
  const trailing = body.length !== text.length;
  let lines = body ? 1 : 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\r' || (body[i] === '\n' && body[i - 1] !== '\r')) lines++;
  }
  return { body, trailing, lines, warn: lines > 1 };
}

export function setupSafePaste(get, activeSession, inputTargets, showToast) {
  const setting = get('safePasteEnabled');
  setting.checked = localStorage.getItem('shellx.safePaste') !== 'false';
  setting.onchange = () => localStorage.setItem('shellx.safePaste', String(setting.checked));
  const dialog = get('safePasteDialog');
  const strip = get('stripPasteEnding');
  const preview = get('pastePreview');
  let busy = false;

  function updateEditor() {
    const { lines, trailing } = pasteReview(preview.value);
    get('pasteLines').textContent = lines + (lines === 1 ? ' line' : ' lines');
    get('stripPasteRow').hidden = !trailing;
    if (!trailing) strip.checked = true;
    get('confirmPaste').disabled = !lines;
    preview.rows = Math.min(12, Math.max(4, lines + Number(trailing)));
  }
  preview.oninput = updateEditor;

  function confirmPaste(text, targets) {
    get('pasteTargets').textContent = targets.map(targetLabel).join('\n');
    get('pasteWarning').textContent = (targets.length > 1 ? 'Send to All · ' + targets.length + ' sessions. ' : '') +
      'Line breaks can run commands immediately.';
    preview.value = text;
    strip.checked = true;
    updateEditor();
    dialog.returnValue = '';
    dialog.showModal();
    preview.setSelectionRange(0, 0);
    preview.scrollTop = get('pasteTargets').scrollTop = 0;
    return new Promise(resolve => dialog.addEventListener('close', () => {
      const value = strip.checked ? pasteReview(preview.value).body : preview.value;
      preview.value = get('pasteTargets').textContent = '';
      resolve(dialog.returnValue === 'paste' ? value : '');
    }, { once: true }));
  }

  return async function paste(source, clipboardText) {
    if (busy || !source || source !== activeSession()) return;
    const prompt = source.authPrompt;
    const promptIndex = prompt?.index;
    const targets = prompt ? [source] : inputTargets(source);
    if (!targets.length) return showToast('No connected target for this input.');
    // Reconnects reuse the same tab and ID. Check input generations as well.
    const sequences = targets.map(target => target.inputSequence);
    const unchanged = () => {
      if (activeSession() !== source || source.authPrompt !== prompt || prompt?.index !== promptIndex) return false;
      const current = prompt ? [source] : inputTargets(source);
      return current.length === targets.length && current.every((target, i) =>
        target === targets[i] && target.inputSequence === sequences[i]);
    };
    busy = true;
    try {
      let text = clipboardText ?? await window.shellx.readClipboardText();
      if (!text) return;
      const changed = 'Paste canceled. The session, targets or input changed.';
      if (!unchanged()) return showToast(changed);
      if (setting.checked) {
        const review = pasteReview(text);
        // Never put an authentication response in a visible preview.
        if (prompt && review.warn) return showToast('Paste one login response at a time without line breaks.');
        text = review.warn ? await confirmPaste(text, targets) : review.body;
      }
      if (!text) return;
      if (!unchanged()) return showToast(changed);
      source.terminal.paste(text);
    } catch (error) {
      showToast('Could not paste: ' + error.message);
    } finally {
      busy = false;
    }
  };
}
