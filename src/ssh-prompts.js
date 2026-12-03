const dialog = document.getElementById('hostTrust');
let pending;

export function closeHostTrust(sessionId) {
  if (pending?.sessionId === sessionId) {
    pending = null;
    dialog.close();
  }
}

function decide(decision) {
  if (!pending) return;
  const { sessionId, challengeId, report } = pending;
  closeHostTrust(sessionId);
  window.nodebox.respondAuth(sessionId, challengeId, [decision]).catch(error => report(error.message));
}
dialog.addEventListener('cancel', event => { event.preventDefault(); decide('cancel'); });
dialog.addEventListener('click', event => {
  const button = event.target.closest('[data-decision]');
  if (button) decide(button.dataset.decision);
});

export function showHostTrust(event, report) {
  if (pending) decide('cancel');
  pending = { sessionId: event.sessionId, challengeId: event.challengeId, report };
  const changed = Boolean(event.previous);
  dialog.classList.toggle('key-changed', changed);
  dialog.querySelector('#trustTitle').textContent = changed ? 'SSH host key changed' : 'Trust this SSH server?';
  dialog.querySelector('#trustEndpoint').textContent = event.endpoint;
  dialog.querySelector('#trustInfo').textContent = changed
    ? 'This device presented a different host key. Verify the new fingerprint through a trusted channel before replacing the saved key.'
    : 'This is your first connection to this device. Verify its fingerprint before trusting it.';
  const keys = dialog.querySelector('#trustKeys');
  keys.replaceChildren();
  for (const [label, fingerprint] of [['Previously trusted', event.previous], ['Presented (' + event.algorithm + ')', event.presented]]) {
    if (!fingerprint) continue;
    const row = document.createElement('div');
    const heading = document.createElement('strong');
    heading.textContent = label;
    const code = document.createElement('code');
    code.textContent = fingerprint;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary-button';
    copy.textContent = 'Copy';
    copy.setAttribute('aria-label', 'Copy ' + label + ' fingerprint');
    copy.onclick = () => window.nodebox.writeClipboardText(fingerprint).catch(error => report(error.message));
    row.append(heading, code, copy);
    keys.append(row);
  }
  dialog.querySelector('[data-decision="once"]').hidden = changed;
  const accept = dialog.querySelector('#trustAccept');
  accept.dataset.decision = changed ? 'replace' : 'remember';
  accept.textContent = changed ? 'Replace trusted key' : 'Trust and remember';
  dialog.showModal();
  dialog.querySelector('[data-decision="cancel"]').focus();
}

// Servers supply free-form labels. Ambiguous hidden prompts can be revealed explicitly.
function isCode(label) {
  const withoutOtp = label.replace(/one[- ]time password|einmalpasswort/gi, 'otp');
  return !/password|passwort|passphrase/i.test(withoutOtp) &&
    /\b(?:otp|totp|passcode|token(?: code)?|verification code|authentication code|security code|one[- ]time (?:code|pin)|code|einmalcode|bestätigungscode|2fa code|mfa code)\b/i.test(withoutOtp);
}

export function showAuthFields(session, event, focus, report) {
  session.pane.querySelector('.ssh-auth')?.remove();
  const form = document.createElement('form');
  form.className = 'ssh-auth dialog-card';
  form.autocomplete = 'off';
  const title = document.createElement('h3');
  title.textContent = event.name || 'SSH authentication';
  form.append(title);
  if (event.instructions) {
    const instructions = document.createElement('p');
    instructions.textContent = event.instructions;
    form.append(instructions);
  }
  const fields = event.prompts.map(prompt => {
    const label = document.createElement('label');
    label.textContent = prompt.prompt;
    const input = document.createElement('input');
    const code = isCode(prompt.prompt);
    input.type = code || (prompt.echo && !/password|passwort|passphrase/i.test(prompt.prompt)) ? 'text' : 'password';
    input.autocomplete = code ? 'one-time-code' : 'off';
    input.spellcheck = false;
    label.append(input);
    form.append(label);
    if (input.type === 'password') {
      const reveal = document.createElement('button');
      reveal.type = 'button';
      reveal.className = 'secondary-button';
      reveal.textContent = 'Show';
      reveal.onclick = () => {
        input.type = input.type === 'password' ? 'text' : 'password';
        reveal.textContent = input.type === 'password' ? 'Show' : 'Hide';
      };
      form.append(reveal);
    }
    return input;
  });
  const submit = document.createElement('button');
  submit.className = 'small-primary-button';
  submit.textContent = 'Continue';
  form.append(submit);
  form.onsubmit = e => {
    e.preventDefault();
    const answers = fields.map(field => field.value);
    fields.forEach(field => { field.value = ''; });
    form.remove();
    window.nodebox.respondAuth(session.id, event.challengeId, answers).catch(error => report(error.message));
    session.terminal.focus();
  };
  session.pane.append(form);
  if (focus) fields[0].focus();
}
