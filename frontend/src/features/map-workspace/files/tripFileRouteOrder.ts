import type { TripPlace, TripPolyline } from '@trasolve/shared';

export function orderTripFilePlaces(
  places: TripPlace[],
  routes: readonly TripPolyline[],
): TripPlace[] | null {
  if (!routes.length) {
    return places;
  }

  const nextPlace = new Map<string, string>();
  const incoming = new Set<string>();
  for (const { fromPlaceId, toPlaceId } of routes) {
    if (nextPlace.has(fromPlaceId) || incoming.has(toPlaceId)) {
      return null;
    }
    nextPlace.set(fromPlaceId, toPlaceId);
    incoming.add(toPlaceId);
  }

  const byId = new Map(places.map((place) => [place.id, place]));
  const roots = new Map<string, string>();
  const chains = new Map<string, TripPlace[]>();
  for (const place of places) {
    if (incoming.has(place.id)) {
      continue;
    }
    const chain: TripPlace[] = [];
    let id: string | undefined = place.id;
    while (id !== undefined) {
      const current = byId.get(id);
      if (!current || roots.has(id)) {
        return null;
      }
      chain.push(current);
      roots.set(id, place.id);
      id = nextPlace.get(id);
    }
    chains.set(place.id, chain);
  }
  if (roots.size !== places.length) {
    return null;
  }

  // Keep disconnected chains and single visits in their first file order.
  const ordered: TripPlace[] = [];
  for (const place of places) {
    const root = roots.get(place.id);
    const chain = root ? chains.get(root) : undefined;
    if (root && chain) {
      ordered.push(...chain);
      chains.delete(root);
    }
  }
  return ordered;
}
