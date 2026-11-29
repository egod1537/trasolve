import { useState } from 'react';
import type { Trip } from '@trasolve/shared';

type ActionDisposition = 'applied' | 'canceled';

export function useTripAssistantDisposition(
  trip: Pick<Trip, 'userId' | 'id'>,
  messageId: string,
  content: string,
  context: string | undefined,
) {
  const key = `trasolve.trip-chat-action.v1:${trip.userId}:${trip.id}:${messageId}`;
  const identity = readActionIdentity(context, content);
  const [disposition, setDisposition] = useState(() =>
    readDisposition(key, identity),
  );
  const finish = (next: ActionDisposition) => {
    setDisposition(next);
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({ disposition: next, identity }),
      );
    } catch {
      // The current view still shows the recorded result.
    }
  };
  return { disposition, finish };
}

function readDisposition(
  key: string,
  identity: string,
): ActionDisposition | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved?.identity === identity) {
      const value: unknown = saved.disposition;
      if (value === 'applied' || value === 'canceled') {
        return value;
      }
    }
  } catch {
    // Chat actions remain usable when session storage is unavailable.
  }
  return null;
}

function readActionIdentity(context: string | undefined, content: string) {
  try {
    const requestId: unknown = JSON.parse(context ?? '{}')?.requestId;
    return typeof requestId === 'string' ? requestId : content;
  } catch {
    return content;
  }
}
