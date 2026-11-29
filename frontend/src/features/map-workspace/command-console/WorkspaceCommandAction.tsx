import { commandFingerprint } from './commandFingerprint';
import { useState } from 'react';
import {
  workspaceCommandDefinitions,
  type WorkspaceCommandRequest,
} from '@trasolve/shared';
import { NL, useL } from '@/shared/i18n';
import { useCommandRuntime } from './CommandProvider';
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
  const run = async () => {
    if (busy || stale) {
      return;
    }
    setBusy(true);
    try {
      await runtime.execute(command);
      onApplied();
    } catch (e) {
      setError(e instanceof Error ? e.message : NL('COMMAND_FAILED'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="trip-ai-plan">
      <code>{command.name}</code>
      <pre>{JSON.stringify(command.args, null, 2)}</pre>
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        disabled={busy || stale || !runtime.available(command.name)}
        onClick={() => void run()}
      >
        {L('common:action.apply')}
      </button>
      <button type="button" disabled={busy} onClick={onCancel}>
        {L('common:action.cancel')}
      </button>
    </div>
  );
}
