import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { useLiveData } from '../../context/LiveDataContext';
import { shortUserId } from '../../lib/ids';

export const RISK_LABEL: Record<string, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  VERY_HIGH: 'Very high',
  CRITICAL: 'Critical',
};

export const FROZEN = ['HIGH', 'VERY_HIGH', 'CRITICAL'];

export const FROZEN_LABEL: Record<string, string> = {
  HIGH: 'Step-up asked',
  VERY_HIGH: 'Privileges removed',
  CRITICAL: 'Session ended',
};

export function riskBadge(state: string | null | undefined) {
  if (!state) return 'default' as const;
  if (state === 'CRITICAL') return 'danger' as const;
  if (state === 'VERY_HIGH') return 'accent' as const;
  if (state === 'HIGH') return 'warning' as const;
  if (state === 'MEDIUM') return 'info' as const;
  return 'success' as const;
}

export function isFrozen(state: string | null | undefined) {
  return !!state && FROZEN.includes(state);
}

/* The dashboard can only unfreeze: freezing is decided by the risk engine. */
export function RestoreButton({ sessionId, userId, riskState, compact = false }: { sessionId: string; userId: string; riskState: string | null; compact?: boolean }) {
  const { restore } = useLiveData();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!isFrozen(riskState)) return compact ? <span className="text-xs text-gray-400">—</span> : null;

  return (
    <>
      <Button
        variant="secondary"
        className={compact ? 'px-2 py-1 text-xs' : ''}
        onClick={(event) => {
          event.stopPropagation();
          setReason('');
          setError(null);
          setOpen(true);
        }}
      >
        <RotateCcw className="h-4 w-4" /> Unfreeze
      </Button>
      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title={`Unfreeze session of ${shortUserId(userId)}`}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await restore(sessionId, userId, reason.trim());
                  setOpen(false);
                } catch (caught) {
                  setError(caught instanceof Error ? caught.message : 'Unfreezing failed.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Unfreezing…' : 'Unfreeze session'}
            </Button>
          </>
        }
      >
        <p>
          The risk engine froze this session ({FROZEN_LABEL[riskState ?? ''] ?? riskState}). Unfreezing sets it back to Low and the model
          starts scoring it again. The browser applies it with its next telemetry window, within about 15 seconds.
        </p>
        {riskState === 'CRITICAL' && (
          <p className="mt-2 text-sm text-amber-700">
            A critical session also locks the account. The user unlocks it with the 6-digit code from their authenticator app.
          </p>
        )}
        <label className="mt-4 block text-xs font-semibold text-gray-600" htmlFor="restore-reason">Reason (saved in the logs)</label>
        <input
          id="restore-reason"
          value={reason}
          maxLength={200}
          onChange={(event) => setReason(event.target.value)}
          placeholder="e.g. confirmed with the user by phone"
          className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
        />
        {error && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      </Modal>
    </>
  );
}

export function shortId(id: string, size = 8) {
  return id.length > size ? `${id.slice(0, size)}…` : id;
}
