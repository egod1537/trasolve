import { useCallback, useEffect, useState } from 'react';
import type { Trip } from '@trasolve/shared';
import {
  matchesTripPlanRecoveryReceipt,
  tripPlanRecoveryReceiptSchema,
  type TripPlanRecoveryReceipt,
} from '../ai-command/tripPlanRecoveryReceipt';
import { useTripEditController } from '../hooks/useTrip';

type ActionDisposition = 'applied' | 'canceled';
type SavedAction =
  | { disposition: ActionDisposition; receipt?: never }
  | { receipt: TripPlanRecoveryReceipt; disposition?: never };

export function useTripAssistantDisposition(
  trip: Trip,
  messageId: string,
  content: string,
  context: string | undefined,
) {
  const key = `trasolve.trip-chat-action.v1:${trip.userId}:${trip.id}:${messageId}`;
  const identity = readActionIdentity(context, content);
  const controller = useTripEditController();
  const [saved, setSaved] = useState(() => readSavedAction(key, identity));
  const finish = useCallback(
    (disposition: ActionDisposition) => {
      setSaved({ disposition });
      writeSavedAction(key, identity, { disposition });
    },
    [identity, key],
  );
  const recordRecoveryReceipt = useCallback(
    (receipt: TripPlanRecoveryReceipt | null) => {
      if (receipt) {
        writeSavedAction(key, identity, { receipt });
      } else if (readSavedAction(key, identity)?.receipt) {
        try {
          sessionStorage.removeItem(key);
        } catch {
          // The confirmed in-memory action remains available.
        }
      }
    },
    [identity, key],
  );
  const receipt = saved?.receipt;
  useEffect(() => {
    if (!receipt || controller.hasUnconfirmedChanges) {
      return;
    }
    let active = true;
    void matchesTripPlanRecoveryReceipt(trip, receipt)
      .catch(() => false)
      .then((matches) => {
        if (!active) {
          return;
        }
        if (matches) {
          finish('applied');
        } else {
          recordRecoveryReceipt(null);
          setSaved(null);
        }
      });
    return () => {
      active = false;
    };
  }, [controller, finish, receipt, recordRecoveryReceipt, trip]);
  return {
    disposition: saved?.disposition ?? null,
    restoring: Boolean(receipt),
    finish,
    recordRecoveryReceipt,
  };
}

function readSavedAction(key: string, identity: string): SavedAction | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved?.identity === identity) {
      const value: unknown = saved.disposition;
      if (value === 'applied' || value === 'canceled') {
        return { disposition: value };
      }
      const parsed = tripPlanRecoveryReceiptSchema.safeParse(saved.receipt);
      if (parsed.success) {
        return { receipt: parsed.data };
      }
    }
  } catch {
    // Chat actions remain usable when session storage is unavailable.
  }
  return null;
}

function writeSavedAction(key: string, identity: string, action: SavedAction) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...action, identity }));
  } catch {
    // Chat actions remain usable when session storage is unavailable.
  }
}

function readActionIdentity(context: string | undefined, content: string) {
  try {
    const requestId: unknown = JSON.parse(context ?? '{}')?.requestId;
    return typeof requestId === 'string' ? requestId : content;
  } catch {
    return content;
  }
}
