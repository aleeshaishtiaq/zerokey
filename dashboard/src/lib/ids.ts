/* Users and devices are shown by their IDs (Auth0 user ID, hashed device ID). */

export function shortUserId(id: string | null | undefined) {
  if (!id) return 'unknown';
  return id.length > 18 ? `${id.slice(0, 10)}…${id.slice(-6)}` : id;
}

export function shortDeviceId(id: string | null | undefined, size = 12) {
  if (!id) return '—';
  return id.length > size ? `${id.slice(0, size)}…` : id;
}

/* Two characters for an avatar: the end of the ID. */
export function avatarText(id: string) {
  const clean = id.replace(/[^a-zA-Z0-9]/g, '');
  return clean.slice(-2).toUpperCase() || '?';
}
