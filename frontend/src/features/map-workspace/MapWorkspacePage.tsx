import { useCommandRuntime } from './command-console/CommandProvider';
import { CatalogCommands } from './command-console/CatalogCommands';
import { Component } from 'react';
import type { Trip } from '@trasolve/shared';
import { GoogleMap } from '@/map/components/GoogleMap';
import { TripPickerPopup } from '@/features/map-workspace/components/TripPickerPopup';
import { TripSession } from '@/features/map-workspace/components/TripSession';
import { TripCreationRequests } from './controller/TripCreationRequests';
import { demoTrip } from '@/features/map-workspace/data/demoTrip';
import { seoulDemoTrip } from '@/features/map-workspace/data/seoulDemoTrip';
import { tripViewToInput, type Trip as TripView } from '@/entities/trip';
import { HttpTripRepository, TripRevisionConflictError } from '@/entities/trip';
import type { TripRepository } from '@/entities/trip';
import {
  replaceMapWorkspaceTripId,
  type MapWorkspaceRouteState,
} from './model/mapWorkspaceMode';
import '@/features/map-workspace/styles/trip-maps.css';
import type { Localize } from '@/shared/i18n';
import { hasOpenDialog } from '@/shared/ui/Dialog';
import { AnalyticsOverlay } from '@/features/analytics-overlay';
import { TutorialWorkspaceBridge, useTutorial } from '@/features/onboarding';

type Action = 'opening' | 'creating' | 'deleting';
type OperationErrors = Record<Action, string | null>;
type Props = MapWorkspaceRouteState & {
  L: Localize;
  actorId: string;
  authNotice: string | null;
  exampleTripId: string | null;
  onLogin: () => void;
  onTutorialCreated: (tripId: string) => void;
  beforeNavigate: (failureMessage?: string) => Promise<void>;
};

type State = {
  selectedTrip: Trip | null;
  sessionRevision: number;
  pickerOpen: boolean;
  trips: Trip[];
  catalogLoading: boolean;
  catalogError: string | null;
  action: Action | null;
  lastAction: Action | null;
  operationErrors: OperationErrors;
};

export function GuidedWorkspace(
  props: Omit<Props, 'onTutorialCreated' | 'beforeNavigate'>,
) {
  const tutorial = useTutorial();
  const { beforeNavigate } = useCommandRuntime();
  return (
    <MapWorkspaceFeatureView
      {...props}
      onTutorialCreated={(tripId) => tutorial?.created(tripId)}
      beforeNavigate={beforeNavigate}
    />
  );
}

class MapWorkspaceFeatureView extends Component<Props, State> {
  public constructor(props: Props) {
    super(props);
    this.repository = new HttpTripRepository();
    this.creation = new TripCreationRequests(this.repository);
    this.state = {
      selectedTrip: null,
      sessionRevision: 0,
      pickerOpen: props.initialTripId === null,
      trips: [],
      catalogLoading: true,
      catalogError: null,
      action: null,
      lastAction: null,
      operationErrors: {
        opening: null,
        creating: null,
        deleting: null,
      },
    };
  }

  public componentDidMount(): void {
    this.refreshTrips();
    if (this.props.initialTripId) {
      this.openTrip(this.props.initialTripId);
    }
  }

  public componentWillUnmount(): void {
    this.pendingCatalog?.abort();
    this.pendingCatalog = null;
    this.pendingAction?.abort();
    this.pendingAction = null;
  }

  public render() {
    const {
      L,
      mode,
      analyticsMode,
      debugMode,
      authNotice,
      onLogin,
      exampleTripId,
    } = this.props;
    const {
      selectedTrip,
      sessionRevision,
      pickerOpen,
      trips,
      catalogLoading,
      catalogError,
      action,
      lastAction,
      operationErrors,
    } = this.state;
    const showPicker = pickerOpen || !selectedTrip;
    const pickerProps = {
      debugMode,
      trips,
      busy: catalogLoading || action !== null,
      error:
        authNotice ||
        (lastAction ? operationErrors[lastAction] : null) ||
        catalogError,
      authenticationStatus: 'signed-in' as const,
      canClose: !!selectedTrip && action === null,
      onClose: this.closePicker,
      onRefresh: this.refreshTrips,
      onOpen: this.openTrip,
      onLogin,
      exampleTripId,
    };

    return (
      <div className="trip-maps-workspace">
        <CatalogCommands
          repository={this.repository}
          createTrip={this.createNamedTrip}
          selectedTrip={selectedTrip}
          onSelect={this.selectTrip}
          onDelete={this.deleteTrip}
          onCreated={this.props.onTutorialCreated}
          onOpenPicker={this.openPicker}
          readOnly={mode === 'readonly'}
        />
        <TutorialWorkspaceBridge
          selectedTripId={selectedTrip?.id ?? null}
          tripIds={trips.map((trip) => trip.id)}
          pickerOpen={showPicker}
          busy={catalogLoading || action !== null}
          onOpenPicker={this.openPicker}
          onClosePicker={this.closePicker}
          onOpenTrip={this.openTrip}
        />
        <div inert={showPicker}>
          {selectedTrip ? (
            mode === 'readonly' ? (
              <TripSession
                key={`${selectedTrip.id}:${sessionRevision}`}
                mode="readonly"
                trip={selectedTrip}
              />
            ) : (
              <TripSession
                key={`${selectedTrip.id}:${sessionRevision}`}
                mode="edit"
                trip={selectedTrip}
                repository={this.repository}
                onOpenTripPicker={this.openPicker}
                onSelectTrip={this.selectTrip}
                onTripUnavailable={this.showUnavailableTrip}
                debugMode={debugMode}
              />
            )
          ) : (
            <main className="trip-map-empty-background">
              <GoogleMap
                ariaLabel={L(
                  'map:mapWorkspacePage.render.ariaLabel.travelSelectionMapBackground',
                )}
                style={{ position: 'absolute', inset: 0, height: '100%' }}
              />
            </main>
          )}
        </div>
        {showPicker &&
          (mode === 'readonly' ? (
            <TripPickerPopup mode="readonly" {...pickerProps} />
          ) : (
            <TripPickerPopup
              mode="edit"
              {...pickerProps}
              onCreate={this.createTrip}
              onCreateSeoulExample={() =>
                this.createExampleTrip(seoulDemoTrip, 'seoul-example')
              }
              onCreateTokyoExample={() =>
                this.createExampleTrip(demoTrip, 'tokyo-example')
              }
              onDelete={this.deleteTrip}
            />
          ))}
        {analyticsMode ? <AnalyticsOverlay /> : null}
      </div>
    );
  }

  private readonly repository: TripRepository;
  private readonly creation: TripCreationRequests;
  private pendingCatalog: AbortController | null = null;
  private pendingAction: AbortController | null = null;
  private pickerTrigger: HTMLElement | null = null;

  private readonly refreshTrips = (): void => {
    this.pendingCatalog?.abort();
    const abort = new AbortController();
    this.pendingCatalog = abort;
    this.setState({ catalogLoading: true });
    void this.repository
      .listTrips(abort.signal)
      .then((trips) => {
        if (!abort.signal.aborted && this.pendingCatalog === abort) {
          this.setState({ trips, catalogError: null });
        }
      })
      .catch((cause: unknown) => {
        if (!abort.signal.aborted && this.pendingCatalog === abort) {
          this.setState({
            catalogError:
              cause instanceof Error
                ? cause.message
                : this.props.L(
                    'map:mapWorkspacePage.text.listCouldNotBeLoaded',
                  ),
          });
        }
      })
      .finally(() => {
        if (this.pendingCatalog === abort) {
          this.pendingCatalog = null;
          this.setState({ catalogLoading: false });
        }
      });
  };

  private readonly selectTrip = (selectedTrip: Trip): void => {
    this.pickerTrigger = null;
    replaceMapWorkspaceTripId(selectedTrip.id);
    this.setState((state) => ({
      selectedTrip,
      trips: [
        selectedTrip,
        ...state.trips.filter((trip) => trip.id !== selectedTrip.id),
      ],
      sessionRevision: state.sessionRevision + 1,
      pickerOpen: false,
    }));
  };

  private readonly closePicker = (): void => {
    const trigger = this.pickerTrigger;
    this.pickerTrigger = null;
    // The trip toolbar can receive focus again once its inert wrapper updates.
    this.setState({ pickerOpen: false }, () => {
      if (trigger?.isConnected && !hasOpenDialog()) {
        trigger.focus({ preventScroll: true });
      }
    });
  };

  private readonly openPicker = (): void => {
    if (!this.state.pickerOpen) {
      const focused = document.activeElement;
      this.pickerTrigger = focused instanceof HTMLElement ? focused : null;
      this.refreshTrips();
    }
    this.setState({ pickerOpen: true });
  };

  private readonly openTrip = (id: string): void => {
    void this.runAction(
      'opening',
      (signal) => this.repository.getTrip(id, signal),
      this.selectTrip,
    );
  };

  private readonly createTrip = (): void => {
    void this.runAction(
      'creating',
      (signal) =>
        this.creation.create(
          this.props.actorId,
          'new-trip',
          {
            title: this.props.L('map:mapWorkspacePage.title.newTravel'),
            days: [],
          },
          signal,
        ),
      (trip) => {
        this.selectTrip(trip);
        this.props.onTutorialCreated(trip.id);
      },
    );
  };

  private readonly createNamedTrip = (title: string, signal: AbortSignal) =>
    this.creation.create(
      this.props.actorId,
      { title },
      { title, days: [] },
      signal,
    );

  private createExampleTrip(
    exampleTrip: TripView,
    intent: 'seoul-example' | 'tokyo-example',
  ): void {
    void this.runAction(
      'creating',
      (signal) =>
        this.creation.create(
          this.props.actorId,
          intent,
          tripViewToInput(exampleTrip),
          signal,
        ),
      this.selectTrip,
    );
  }

  private readonly deleteTrip = (trip: Trip): void => {
    void this.runAction(
      'deleting',
      (signal) => this.repository.deleteTrip(trip, signal),
      () => this.removeCatalogTrip(trip.id),
    );
  };

  private readonly showUnavailableTrip = (id: string): void => {
    if (this.state.selectedTrip?.id === id) {
      this.removeCatalogTrip(
        id,
        this.props.L('errors:trips.error.travelRequestCannotBeProcessed'),
      );
    }
  };

  private removeCatalogTrip(id: string, openingError?: string): void {
    if (this.state.selectedTrip?.id === id) {
      this.pickerTrigger = null;
      replaceMapWorkspaceTripId(null);
    }
    this.setState((state) => ({
      selectedTrip:
        state.selectedTrip?.id === id ? null : state.selectedTrip,
      trips: state.trips.filter((trip) => trip.id !== id),
      pickerOpen: true,
      lastAction: openingError ? 'opening' : state.lastAction,
      operationErrors: openingError
        ? { ...state.operationErrors, opening: openingError }
        : state.operationErrors,
    }));
    this.refreshTrips();
  }

  private async runAction<T>(
    action: Action,
    operation: (signal: AbortSignal) => Promise<T>,
    onSuccess: (result: T) => void,
  ): Promise<void> {
    if (this.pendingAction) {
      return;
    }
    const abort = new AbortController();
    this.pendingAction = abort;
    this.setState((state) => ({
      action,
      lastAction: action,
      operationErrors: { ...state.operationErrors, [action]: null },
    }));
    try {
      if (this.state.selectedTrip && action !== 'deleting') {
        await this.props.beforeNavigate(
          this.props.L('map:tripEditController.runSave.error.failedSaveTrip'),
        );
        abort.signal.throwIfAborted();
      }
      const result = await operation(abort.signal);
      if (!abort.signal.aborted && this.pendingAction === abort) {
        onSuccess(result);
      }
    } catch (cause) {
      if (!abort.signal.aborted && this.pendingAction === abort) {
        const conflict = cause instanceof TripRevisionConflictError;
        if (conflict) {
          this.refreshTrips();
        }
        this.setState((state) => ({
          operationErrors: {
            ...state.operationErrors,
            [action]:
              cause instanceof Error && !conflict
                ? cause.message
                : this.props.L(
                    'map:mapWorkspacePage.runAction.text.travelRequestFailed',
                  ),
          },
        }));
      }
    } finally {
      if (this.pendingAction === abort) {
        this.pendingAction = null;
        this.setState({ action: null });
      }
    }
  }
}
