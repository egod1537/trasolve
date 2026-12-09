import {
  DemoChoiceDialog,
  isDemoModeRequested,
  useCurrentUser,
  useDemoMapEntry,
} from '@/features/auth';
import { TutorialProvider, useTutorial } from '@/features/onboarding';
import { useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import {
  useCommandRuntime,
  WorkspaceCommandProvider,
} from './command-console/CommandProvider';
import {
  MapWorkspaceFeatureView,
  type MapWorkspaceViewProps,
} from './MapWorkspacePage';
import type { MapWorkspaceRouteState } from './model/mapWorkspaceMode';

export function MapWorkspaceFeature({
  mode,
  analyticsMode,
  debugMode,
  initialTripId,
}: MapWorkspaceRouteState) {
  const L = useL();
  const {
    state,
    demoStatus,
    demoEntryPending,
    login,
    loginAsDemo,
    authNotice,
    sessionUnavailable,
    retrySession,
  } = useCurrentUser({ reportSessionFailure: true });
  const demoEntry = useDemoMapEntry(
    state,
    demoStatus,
    loginAsDemo,
    initialTripId === null && mode === 'edit' && !analyticsMode,
  );

  if (demoEntry.needsChoice) {
    return (
      <DemoChoiceDialog
        pending={demoEntryPending}
        error={authNotice}
        onClose={demoEntry.cancel}
        onContinue={() => void demoEntry.enter()}
        onReset={() => void demoEntry.enter(true)}
      />
    );
  }

  if (state.status !== 'signed-in' || demoEntry.needsLogin) {
    const entryNotice = sessionUnavailable
      ? L('map:mapCanvas.renderMapStatus.title.canTLoadMap')
      : demoEntry.needsLogin && authNotice;
    if (entryNotice) {
      return (
        <div>
          <p role="alert">{entryNotice}</p>
          <Button
            disabled={demoEntryPending}
            onClick={
              sessionUnavailable ? retrySession : () => void demoEntry.enter()
            }
          >
            {L('common:action.retry')}
          </Button>
        </div>
      );
    }
    return <p role="status">{L('map:routes.loadingLabel.loadingTravelMap')}</p>;
  }

  const demo = state.user.demo === true;
  const demoMode = demo && isDemoModeRequested();

  return (
    <TutorialProvider
      key={state.user.id}
      userId={state.user.id}
      enabled={mode === 'edit' && !analyticsMode}
      debug={debugMode || import.meta.env.DEV}
      demo={demo}
      autoStartOnCreate={demoMode}
    >
      <WorkspaceCommandProvider>
        <GuidedWorkspace
          L={L}
          actorId={state.user.id}
          mode={mode}
          analyticsMode={analyticsMode}
          debugMode={debugMode}
          initialTripId={initialTripId}
          authNotice={authNotice}
          exampleTripId={demoStatus?.exampleTripId ?? null}
          onLogin={() => void login()}
        />
      </WorkspaceCommandProvider>
    </TutorialProvider>
  );
}

function GuidedWorkspace(
  props: Omit<MapWorkspaceViewProps, 'onTutorialCreated' | 'beforeNavigate'>,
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
