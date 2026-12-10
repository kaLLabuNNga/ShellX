export function setupUpdates({ get, api, showSettings }) {
  if (!api?.checkForUpdate) return;

  const notice = get('openUpdateSettings');
  const checkButton = get('checkForUpdates');
  const status = get('updateStatus');
  const available = get('updateAvailable');
  const notes = get('updateNotes');
  const review = get('reviewUpdate');
  const dialog = get('updateDialog');
  const confirm = get('confirmUpdate');
  const defer = get('deferUpdate');
  const installStatus = get('updateInstallStatus');
  let update;
  let canInstall = false;

  async function checkForUpdates() {
    checkButton.disabled = true;
    status.textContent = 'Checking for updates…';
    notice.hidden = true;
    available.hidden = true;
    try {
      const previousUpdate = update;
      update = null;
      await previousUpdate?.close();
      canInstall = await api.canInstallUpdates();
      update = await api.checkForUpdate();
      if (!update) {
        status.textContent = 'ShellX is up to date.';
        return;
      }

      status.textContent = '';
      get('updateVersion').textContent = `ShellX ${update.version} is available`;
      notes.textContent = update.body || '';
      notes.hidden = !update.body;
      review.textContent = canInstall ? 'Install update…' : 'Open downloads';
      available.hidden = false;
      notice.hidden = false;
    } catch (error) {
      console.warn('ShellX update check failed:', error);
      status.textContent = 'Could not check for updates. Try again later.';
    } finally {
      checkButton.disabled = false;
    }
  }

  notice.addEventListener('click', showSettings);
  checkButton.addEventListener('click', checkForUpdates);
  review.addEventListener('click', async () => {
    if (!update) return;
    if (!canInstall) {
      try { await api.openDownloads(); }
      catch { status.textContent = 'Could not open the download page.'; }
      return;
    }

    get('updateDialogTitle').textContent = `Install ShellX ${update.version}?`;
    installStatus.hidden = true;
    dialog.showModal();
  });

  dialog.addEventListener('cancel', (event) => {
    if (confirm.disabled) event.preventDefault();
  });
  confirm.addEventListener('click', async () => {
    if (!dialog.open || !canInstall || !update || confirm.disabled) return;
    confirm.disabled = true;
    defer.disabled = true;
    installStatus.hidden = false;
    installStatus.textContent = 'Downloading update…';
    try {
      await update.downloadAndInstall(({ event }) => {
        if (event === 'Finished') installStatus.textContent = 'Verifying and starting the installer…';
      }, { timeout: 120000 });
    } catch (error) {
      console.warn('ShellX update installation failed:', error);
      installStatus.textContent = 'Could not install the update. Try again or choose Later.';
      defer.disabled = false;
      confirm.disabled = false;
      confirm.focus();
    }
  });

  api.getVersion().then(version => {
    get('runningVersion').textContent = `ShellX ${version}`;
  }).catch(error => console.warn('Could not read the ShellX version:', error));
  void checkForUpdates();
}
