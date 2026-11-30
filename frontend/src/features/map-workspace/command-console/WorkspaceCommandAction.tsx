import { commandFingerprint } from './commandFingerprint';
import { useState } from 'react';
import {
  workspaceCommandDefinitions,
  type WorkspaceCommandRequest,
} from '@trasolve/shared';
import { NL, useL } from '@/shared/i18n';
import { useCommandRuntime } from './CommandProvider';
import { UnconfirmedCommandError } from './commandRuntime';
import { useTripData } from '../hooks/useTrip';
export function WorkspaceCommandAction({
  command,
  requestContext,
  onApplied,
  onCancel,
}: {
  command: WorkspaceCommandRequest;
  requestContext?: string;
  onApplied: () => void;
  onCancel: () => void;
}) {
  const runtime = useCommandRuntime();
  const trip = useTripData();
  const L = useL();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verification, setVerification] =
    useState<UnconfirmedCommandError | null>(null);
  let fingerprint: string | undefined;
  try {
    fingerprint = JSON.parse(requestContext ?? '{}').commandTrip;
  } catch {
    /* Invalid captured context cannot authorize a state change. */
  }
  const effect = workspaceCommandDefinitions.find(
    (d) => d.name === command.name,
  )!.effect;
  const stale = effect !== 'read' && fingerprint !== commandFingerprint(trip);
  const visibleError =
    error ??
    (stale
      ? L(
          'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
        )
      : null);
  const run = async () => {
    if (busy || (stale && !verification)) {
      return;
    }
    setBusy(true);
    try {
      if (verification) {
        await verification.verify();
        return;
      }
      setError(null);
      await runtime.execute(command, {
        confirmEdit: true,
        onRecovered: (result) => {
          setVerification(null);
          if (result.status === 'success') {
            onApplied();
          } else {
            setError(result.error);
          }
        },
      });
      onApplied();
    } catch (e) {
      if (e instanceof UnconfirmedCommandError) {
        setVerification(e);
      }
      setError(e instanceof Error ? e.message : NL('COMMAND_FAILED'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="trip-ai-plan">
      <code>{command.name}</code>
      <pre>{JSON.stringify(command.args, null, 2)}</pre>
      {visibleError && <p role="alert">{visibleError}</p>}
      <button
        type="button"
        disabled={
          busy || (!verification && (stale || !runtime.available(command.name)))
        }
        onClick={() => void run()}
      >
        {verification ? L('common:action.refresh') : L('common:action.apply')}
      </button>
      <button
        type="button"
        disabled={busy || !!verification}
        onClick={onCancel}
      >
        {L('common:action.cancel')}
      </button>
    </div>
  );
}
