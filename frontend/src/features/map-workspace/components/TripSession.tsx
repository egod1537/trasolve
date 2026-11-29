import { useEffect, useRef, useState } from 'react';
import { ANALYTICS_SCREENS, type Trip } from '@trasolve/shared';
import { queryRouteDetails } from '@/features/map-workspace/api/routeDetails';
import { TripEditController } from '@/features/map-workspace/controller/TripEditController';
import type { TripRepository } from '@/entities/trip';
import { createTripStore } from '@/features/map-workspace/store/createTripStore';
import { TripProvider } from '@/features/map-workspace/store/TripProvider';
import { MapWorkspace } from '@/features/map-workspace/ui/MapWorkspace';
import { useScreenView } from '@/shared/analytics';

type EditTripSessionProps = {
  mode?: 'edit';
  trip: Trip;
  repository: TripRepository;
  onOpenTripPicker: () => void;
  onSelectTrip: (trip: Trip) => void;
  onTripUnavailable: (tripId: string) => void;
  debugMode: boolean;
};

type ReadonlyTripSessionProps = {
  mode: 'readonly';
  trip: Trip;
  repository?: never;
  onOpenTripPicker?: never;
};

export type TripSessionProps = EditTripSessionProps | ReadonlyTripSessionProps;

/** The workspace keys this component by Trip ID; each mount owns one session. */
export function TripSession(props: TripSessionProps) {
  if (props.mode === 'readonly') {
    return <ReadonlyTripSession trip={props.trip} />;
  }

  return (
    <EditTripSession
      trip={props.trip}
      repository={props.repository}
      onOpenTripPicker={props.onOpenTripPicker}
      onSelectTrip={props.onSelectTrip}
      onTripUnavailable={props.onTripUnavailable}
      debugMode={props.debugMode}
    />
  );
}

function EditTripSession({
  trip,
  repository,
  onOpenTripPicker,
  onSelectTrip,
  onTripUnavailable,
  debugMode,
}: EditTripSessionProps) {
  useScreenView(ANALYTICS_SCREENS.mapWorkspace);
  const [application] = useState(() => {
    const store = createTripStore(trip);
    return {
      mode: 'edit' as const,
      store,
      onSelectTrip,
      controller: new TripEditController(store, repository),
    };
  });
  const destroyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (destroyTimerRef.current !== null) {
      clearTimeout(destroyTimerRef.current);
      destroyTimerRef.current = null;
    }

    return () => {
      // StrictMode immediately sets the effect up again after its development
      // cleanup check. Defer permanent disposal so that setup can cancel it.
      destroyTimerRef.current = setTimeout(() => {
        application.controller.destroy();
        destroyTimerRef.current = null;
      }, 0);
    };
  }, [application]);

  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    let listening = false;
    const updateGuard = () => {
      if (application.store.getState().status === 'unavailable') {
        onTripUnavailable(trip.id);
      }
      const needsGuard = application.controller.hasUnconfirmedChanges;
      if (needsGuard === listening) {
        return;
      }
      listening = needsGuard;
      if (listening) {
        window.addEventListener('beforeunload', warnBeforeUnload);
      } else {
        window.removeEventListener('beforeunload', warnBeforeUnload);
      }
    };
    const unsubscribe = application.store.subscribe(updateGuard);
    updateGuard();
    return () => {
      unsubscribe();
      window.removeEventListener('beforeunload', warnBeforeUnload);
    };
  }, [application, onTripUnavailable, trip.id]);

  return (
    <TripProvider value={application}>
      <MapWorkspace
        mode="edit"
        onQueryRouteDetails={queryRouteDetails}
        onOpenTripPicker={onOpenTripPicker}
        debugMode={debugMode}
      />
    </TripProvider>
  );
}

function ReadonlyTripSession({ trip }: { trip: Trip }) {
  const [application] = useState(() => ({
    mode: 'readonly' as const,
    store: createTripStore(trip),
  }));

  return (
    <TripProvider value={application}>
      <MapWorkspace mode="readonly" />
    </TripProvider>
  );
}
