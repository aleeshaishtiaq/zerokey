import { useCallback } from 'react';
import { useAuth0 } from '@auth0/auth0-react';

export const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8765')
  .trim()
  .replace(/\/+$/, '');

/** Authorised GET against the ZeroKey API. ``text`` returns the raw body. */
export function useApiGet() {
  const { getAccessTokenSilently } = useAuth0();
  return useCallback(
    async (path: string, as: 'json' | 'text' = 'json') => {
      const accessToken = await getAccessTokenSilently();
      const response = await fetch(`${API_BASE_URL}${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
        const detail = typeof body?.detail === 'string' ? ` ${body.detail}` : '';
        throw new Error(`The API returned HTTP ${response.status}.${detail}`);
      }
      return as === 'text' ? response.text() : response.json();
    },
    [getAccessTokenSilently],
  );
}

/** Authorised POST (JSON) against the ZeroKey API. */
export function useApiPost() {
  const { getAccessTokenSilently } = useAuth0();
  return useCallback(
    async (path: string, body: unknown = {}) => {
      const accessToken = await getAccessTokenSilently();
      const response = await fetch(`${API_BASE_URL}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => null)) as { detail?: unknown } | null;
      if (!response.ok) {
        if (response.status === 404 && !payload?.detail) {
          throw new Error('The API does not have this action yet. Deploy the latest API first.');
        }
        const detail = typeof payload?.detail === 'string' ? payload.detail : `HTTP ${response.status}`;
        throw new Error(detail);
      }
      return payload;
    },
    [getAccessTokenSilently],
  );
}
