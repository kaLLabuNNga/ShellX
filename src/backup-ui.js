import { connectionChanges, invalidHosts } from './backup-data.mjs';

const recovery = { recoverHosts: true };
const sections = [
  ['profiles', 'Profiles'],
  ['profileFolders', 'Profile folders'],
  ['commands', 'Commands'],
  ['commandFolders', 'Command folders'],
  ['savedLogins', 'Saved logins']
];

export function setupBackupUI({snapshot, validate, merge, commit, api, setImporting}) {
  const byId = id => document.getElementById(id);
  const dialog = byId('backupDialog');
  const form = byId('backupForm');
  const title = byId('backupTitle');
  const encrypted = byId('backupEncrypted');
  const password = byId('backupPassword');
  const confirm = byId('backupConfirm');
  const update = byId('backupUpdate');
  const submit = byId('backupSubmit');
  const cancel = byId('backupCancel');
  const status = byId('backupMessage');
  const error = byId('backupError');
  const review = byId('backupReview');
  const approve = byId('backupApprove');
  let reviewed;
  let file = null;
  let incoming = null;
  let busy = false;
  let mode = '';
  let importing = false;

  function passwordFields(visible, creating) {
    byId('backupPasswordFields').hidden = !visible;
    byId('backupConfirmLabel').hidden = !creating;
    byId('backupRecoveryNote').hidden = !creating;
    password.autocomplete = creating ? 'new-password' : 'current-password';
    password.required = visible;
    confirm.required = visible && creating;
    if (!visible) password.value = confirm.value = '';
  }

  function displayExportMode() {
    byId('backupPlainNote').hidden = encrypted.checked;
    passwordFields(encrypted.checked, encrypted.checked);
    if (encrypted.checked) password.focus();
  }

  function openDialog(forImport) {
    if (dialog.open || busy) return false;
    importing = forImport;
    mode = forImport ? 'open' : 'export';
    title.textContent = forImport ? 'Import backup' : 'Export backup';
    status.textContent = error.textContent = '';
    submit.textContent = forImport ? 'Choose file…' : 'Export…';
    cancel.textContent = 'Cancel';
    form.reset();
    file = incoming = null;
    reviewed = null;
    review.hidden = true;
    byId('backupExportOptions').hidden = forImport;
    byId('backupPreview').hidden = true;
    byId('backupPlainNote').hidden = false;
    passwordFields(false, false);
    dialog.showModal();
    return true;
  }

  function closeDialog() {
    form.reset();
    password.value = confirm.value = '';
    byId('backupCounts').replaceChildren();
    byId('backupChanges').replaceChildren();
    reviewed = null;
    file = incoming = null;
    dialog.close();
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    error.textContent = '';
    dialog.setAttribute('aria-busy', 'true');
    for (const control of form.elements) control.disabled = true;
    try {
      await action();
    } catch (reason) {
      error.textContent = reason?.message || String(reason);
    } finally {
      busy = false;
      for (const control of form.elements) control.disabled = false;
      dialog.removeAttribute('aria-busy');
      if (dialog.open && mode === 'unlock') {
        password.focus();
        password.select();
      } else if (dialog.open) {
        submit.focus();
      }
    }
  }

  function reviewPlan() {
    reviewed = null;
    approve.checked = false;
    const current = snapshot(recovery);
    const plan = importing ? merge(current, incoming, update.checked, recovery) : {data: current};
    const changes = importing ? connectionChanges(current, plan.data) : [];
    const invalid = invalidHosts(plan.data);
    review.hidden = !changes.length && !invalid.length;
    byId('backupWarning').textContent = invalid.length
      ? 'Invalid host in ' + invalid.join(', ') + '. All entries are kept. Edit these profiles before connecting.' : '';
    byId('backupChanges').replaceChildren(...changes.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    byId('backupApprovalLabel').textContent = changes.length
      ? 'I approve these changes and reuse of stored passwords for the listed connections.' +
        (plan.data.profiles.some(profile => profile.protocol === 'telnet' && profile.savedLoginId)
          ? ' Telnet sends credentials in plain text.' : '')
      : importing ? 'Keep the profiles with invalid hosts for repair.' : 'Export all entries for recovery, including invalid hosts.';
    reviewed = { original: JSON.stringify(current), update: update.checked, plan };
  }

  function approvedPlan() {
    if (!reviewed || reviewed.update !== update.checked || reviewed.original !== JSON.stringify(snapshot(recovery))) {
      reviewPlan();
      throw new Error('Review the updated library before continuing.');
    }
    if (!review.hidden && !approve.checked) throw new Error('Confirm the review above to continue.');
    return reviewed.plan;
  }

  async function preview() {
    incoming = validate(await api.backupPreview(file.token, file.encrypted ? password.value : null), recovery);
    const counts = byId('backupCounts');
    counts.replaceChildren();
    const current = snapshot(recovery);
    update.checked = false;
    reviewPlan();
    let existing = 0;
    for (const [key, label] of sections) {
      const term = document.createElement('dt');
      const count = document.createElement('dd');
      term.textContent = label;
      count.textContent = incoming[key].length;
      counts.append(term, count);
      const ids = new Set(current[key].map(item => item.id));
      existing += incoming[key].filter(item => ids.has(item.id)).length;
    }
    status.textContent = existing ? 'Entries already on this computer: ' + existing : '';
    passwordFields(false, false);
    byId('backupPreview').hidden = false;
    submit.textContent = 'Import';
    mode = 'import';
  }

  async function chooseFile() {
    status.textContent = '';
    if (file) await api.backupFinish(file.token, false);
    file = null;
    file = await api.backupOpen();
    if (!file) return closeDialog();
    if (file.encrypted) {
      mode = 'unlock';
      submit.textContent = 'Preview';
      passwordFields(true, false);
    } else {
      await preview();
    }
  }

  async function finishImport() {
    await api.backupFinish(file.token, false);
    file = null;
    mode = 'done';
    byId('backupPreview').hidden = true;
    review.hidden = true;
    status.textContent = 'Backup imported.';
    cancel.hidden = true;
    submit.textContent = 'Done';
  }

  async function applyImport() {
    const plan = approvedPlan();
    setImporting(true);
    try {
      await api.backupApply(file.token, plan.profileIds, plan.loginIds);
      commit(plan.data);
      setImporting(false);
    } catch (reason) {
      mode = 'rollback';
      review.hidden = true;
      byId('backupPreview').hidden = true;
      try {
        await api.backupFinish(file.token, true);
        setImporting(false);
        file = incoming = null;
        mode = 'open';
        submit.textContent = 'Choose file…';
      } catch (rollbackError) {
        submit.textContent = 'Retry rollback';
        throw new Error('Could not restore local data: ' + (rollbackError.message || rollbackError));
      }
      throw reason;
    }
    mode = 'finish';
    submit.textContent = 'Finish import';
    await finishImport();
  }

  async function dismiss() {
    if (mode === 'finish') return finishImport();
    if (file) await api.backupFinish(file.token, mode === 'rollback');
    if (mode === 'rollback') setImporting(false);
    closeDialog();
  }

  byId('openBackupExport').onclick = () => {
    cancel.hidden = false;
    if (openDialog(false)) {
      try { reviewPlan(); }
      catch (reason) { error.textContent = reason.message; }
    }
  };
  byId('openBackupImport').onclick = () => {
    cancel.hidden = false;
    if (openDialog(true)) void run(chooseFile);
  };
  encrypted.onchange = displayExportMode;
  update.onchange = () => {
    error.textContent = '';
    try { reviewPlan(); }
    catch (reason) { error.textContent = reason.message; }
  };
  dialog.addEventListener('cancel', event => { event.preventDefault(); void run(dismiss); });
  cancel.onclick = () => run(dismiss);
  form.onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      if (mode === 'done') return closeDialog();
      if (importing) {
        if (mode === 'open') return chooseFile();
        if (mode === 'unlock') return preview();
        if (mode === 'import') return applyImport();
        if (mode === 'finish') return finishImport();
        if (mode === 'rollback') return dismiss();
        return;
      }
      if (encrypted.checked && (!password.value || password.value !== confirm.value)) {
        throw new Error('Enter the same backup password in both fields.');
      }
      const saved = await api.backupExport(approvedPlan().data, encrypted.checked ? password.value : null);
      if (saved) {
        form.reset();
        passwordFields(false, false);
        byId('backupExportOptions').hidden = true;
        review.hidden = true;
        mode = 'done';
        status.textContent = 'Backup exported.';
        cancel.hidden = true;
        submit.textContent = 'Done';
      }
    });
  };
}
