import type { Trip } from '@trasolve/shared';
import { z } from 'zod';
import {
  getTripEntityIds,
  mapTripEntityIds,
  type TripEntityIdChanges,
} from '../model/tripEntityIds';
import { createTripCommandPlanFingerprint } from './TripCommandPlanFingerprint';

const assignedPositionSchema = z.tuple([
  z.enum(['day', 'place', 'polyline']),
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
]);
type AssignedPosition = z.infer<typeof assignedPositionSchema>;

export const tripPlanRecoveryReceiptSchema = z.strictObject({
  fingerprint: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  assignedPositions: z.array(assignedPositionSchema),
});
export type TripPlanRecoveryReceipt = z.infer<
  typeof tripPlanRecoveryReceiptSchema
>;

export async function createTripPlanRecoveryReceipt(
  before: Trip,
  staged: Trip,
): Promise<TripPlanRecoveryReceipt | null> {
  const known = getTripEntityIds(before);
  const assignedPositions: AssignedPosition[] = [];
  const add = (
    id: string,
    kind: AssignedPosition[0],
    dayIndex: number,
    itemIndex = 0,
  ) => {
    if (!known[kind].has(id)) {
      assignedPositions.push([kind, dayIndex, itemIndex]);
    }
  };
  staged.days.forEach((day, i) => {
    add(day.id, 'day', i);
    day.places.forEach((place, j) => add(place.id, 'place', i, j));
    day.polylines.forEach((line, j) => add(line.id, 'polyline', i, j));
  });
  const normalized = labelAssignedIds(staged, assignedPositions);
  return normalized
    ? {
        fingerprint: await createTripCommandPlanFingerprint(normalized),
        assignedPositions,
      }
    : null;
}

export async function matchesTripPlanRecoveryReceipt(
  trip: Trip,
  receipt: TripPlanRecoveryReceipt,
): Promise<boolean> {
  const normalized = labelAssignedIds(trip, receipt.assignedPositions);
  return (
    normalized !== null &&
    (await createTripCommandPlanFingerprint(normalized)) === receipt.fingerprint
  );
}

function labelAssignedIds(
  trip: Trip,
  positions: readonly AssignedPosition[],
): Trip | null {
  const labels: TripEntityIdChanges = {
    day: new Map(),
    place: new Map(),
    polyline: new Map(),
  };
  for (const [kind, dayIndex, itemIndex] of positions) {
    const day = trip.days[dayIndex];
    const id =
      kind === 'day'
        ? day?.id
        : kind === 'place'
          ? day?.places[itemIndex]?.id
          : day?.polylines[itemIndex]?.id;
    if (!id) {
      return null;
    }
    labels[kind].set(id, `new:${kind}:${dayIndex}:${itemIndex}`);
  }
  return mapTripEntityIds(trip, (kind, id) => labels[kind].get(id) ?? id);
}
