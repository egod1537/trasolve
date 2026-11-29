import type { Trip, TripInput } from '@trasolve/shared';
import { isTripCreationRejected, type TripRepository } from '@/entities/trip';

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TripCreationIntent =
  | 'new-trip'
  | 'seoul-example'
  | 'tokyo-example'
  | { title: string };

export class TripCreationRequests {
  public constructor(private readonly repository: TripRepository) {}

  public async create(
    actorId: string,
    intent: TripCreationIntent,
    input: TripInput,
    signal: AbortSignal,
  ): Promise<Trip> {
    const scope = await creationStorageKey(actorId, intent);
    signal.throwIfAborted();
    const idempotencyKey = this.getRequestKey(scope);
    try {
      const trip = await this.repository.createTrip(input, signal, {
        idempotencyKey,
      });
      signal.throwIfAborted();
      this.forget(scope, idempotencyKey);
      return trip;
    } catch (cause) {
      if (!signal.aborted && isTripCreationRejected(cause)) {
        this.forget(scope, idempotencyKey);
      }
      throw cause;
    }
  }

  private readonly pending = new Map<string, string>();

  private getRequestKey(scope: string): string {
    const pending = this.pending.get(scope);
    if (pending) {
      return pending;
    }
    let key: string = crypto.randomUUID();
    try {
      const previous = sessionStorage.getItem(scope);
      if (previous && uuidV4.test(previous)) {
        key = previous;
      } else {
        sessionStorage.setItem(scope, key);
      }
    } catch {
      // The in-memory key still protects retries during this tab session.
    }
    this.pending.set(scope, key);
    return key;
  }

  private forget(scope: string, key: string): void {
    if (this.pending.get(scope) !== key) {
      return;
    }
    this.pending.delete(scope);
    try {
      if (sessionStorage.getItem(scope) === key) {
        sessionStorage.removeItem(scope);
      }
    } catch {
      // The request uses a new in-memory key when storage is unavailable.
    }
  }
}

async function creationStorageKey(
  actorId: string,
  intent: TripCreationIntent,
): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(intent));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return `trasolve.trip-create.v1:${actorId}:${fingerprint}`;
}
