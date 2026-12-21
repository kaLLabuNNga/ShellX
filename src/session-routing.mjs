export function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

export function canBroadcastTo(session) {
  return session.protocol !== 'local' && session.status === 'connected' && !session.authPrompt;
}

export function recipients(source, selected, broadcast) {
  if (!source || source.status !== 'connected' || source.authPrompt) return [];
  return broadcast && source.protocol !== 'local' ? selected : [source];
}

export function targetLabel(session) {
  const prefix = '#' + session.number + ' ';
  if (session.protocol === 'local') return prefix + 'PowerShell (local only)';
  const name = session.profileName ? session.profileName + ' · ' : '';
  const host = session.host.includes(':') ? '[' + session.host + ']' : session.host;
  const endpoint = session.protocol === 'serial' ? host + ' · ' + session.port + ' baud' : host + ':' + session.port;
  return prefix + name + session.protocol.toUpperCase() + ' ' + endpoint;
}

// A successful write acknowledges only the local queue. Never replay a failed write.
export async function queueInput(targets, data, write) {
  const results = await Promise.allSettled(targets.map(async target => write(target.id, data)));
  return targets.filter((_, i) => results[i].status !== 'fulfilled' || results[i].value !== true);
}
