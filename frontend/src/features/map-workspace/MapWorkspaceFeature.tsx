import { DemoBadge, useCurrentUser, useDemoMapEntry } from '@/features/auth';
import { TutorialProvider } from '@/features/onboarding';
import { useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import { WorkspaceCommandProvider } from './command-console/CommandProvider';
import { GuidedWorkspace } from './MapWorkspacePage';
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
    login,
    loginAsDemo,
    authNotice,
    sessionUnavailable,
    retrySession,
  } = useCurrentUser({ reportSessionFailure: true });
  useDemoMapEntry(state.status === 'signed-out', demoStatus, loginAsDemo);

  if (state.status !== 'signed-in') {
    if (sessionUnavailable) {
      return (
        <div>
          <p role="alert">
            {L('map:mapCanvas.renderMapStatus.title.canTLoadMap')}
          </p>
          <Button onClick={retrySession}>{L('common:action.retry')}</Button>
        </div>
      );
    }
    return <p role="status">{L('map:routes.loadingLabel.loadingTravelMap')}</p>;
  }

  return (
    <TutorialProvider
      key={state.user.id}
      userId={state.user.id}
      enabled={mode === 'edit' && !analyticsMode}
      debug={debugMode || import.meta.env.DEV}
      demo={state.user.demo === true}
    >
      {state.user.demo === true && <DemoBadge />}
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
