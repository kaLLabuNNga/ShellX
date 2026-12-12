// Only non-secret fields belong to the reusable session. Resolve the password
// again for each attempt, including automatic reconnects and duplicates.
export async function savedCredentials(session, library, api) {
  const { protocol, profileId, savedLoginId, connectionRequest: request } = session;
  const profilePassword = profileId && !savedLoginId && protocol === 'ssh' && request.authType === 'password';
  if (!savedLoginId && !profilePassword) return {};

  function checkSource() {
    const { profiles, savedLogins } = library();
    if (profileId) {
      const profile = profiles.find(item => item.id === profileId);
      if (!profile || profile.protocol !== protocol || profile.host !== request.host ||
          profile.port !== request.port || (profile.savedLoginId || null) !== savedLoginId ||
          (profilePassword && (profile.authType !== 'password' || profile.username !== request.username))) {
        throw new Error('Authentication settings changed. Open the profile again.');
      }
    }
    if (!savedLoginId) return;
    const login = savedLogins.find(item => item.id === savedLoginId);
    if (!login) throw new Error('Authentication failed. The saved login is unavailable.');
    return login.username;
  }

  const username = checkSource();
  let password;
  try {
    password = savedLoginId
      ? await api.getSavedLoginPassword(savedLoginId)
      : await api.getProfilePassword(profileId);
  } catch {
    throw new Error('Authentication failed. Could not read the saved password.');
  }
  if (checkSource() !== username) throw new Error('Authentication settings changed. Try again.');
  // Without a stored profile password, SSH prompts privately after host verification.
  if (profilePassword) return password ? { password } : {};
  if (!password) throw new Error('Authentication failed. Edit the saved login or choose No saved login.');
  if (protocol === 'telnet' && /[\r\n]/.test(username + password)) {
    throw new Error('Telnet authentication details must not contain line breaks.');
  }
  return { username, password };
}
