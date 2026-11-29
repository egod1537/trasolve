import { useRef, useState } from 'react';
import type { DeletionOutcome } from '../types/deletionOutcome';

export function useDeletionConfirmation(
  remove: () => Promise<DeletionOutcome>,
  onRemoved: () => void,
) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<DeletionOutcome | null>(null);

  const submit = async () => {
    if (inFlight.current || outcome?.status === 'conflict') {
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await (outcome?.status === 'unknown_commit'
        ? outcome.verify()
        : remove());
      if (result.status === 'committed') {
        setOutcome(null);
        onRemoved();
      } else {
        setOutcome(result);
      }
    } catch {
      setOutcome(
        outcome?.status === 'unknown_commit'
          ? outcome
          : { status: 'not_committed' },
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return {
    busy,
    status: outcome?.status ?? 'idle',
    reset: () => setOutcome(null),
    submit,
  };
}
