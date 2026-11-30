import { useState } from 'react';
import {
  MapWorkspaceFeature,
  resolveMapWorkspaceRouteState,
} from '@/features/map-workspace';
import { useL } from '@/shared/i18n';
import { useBackForwardCache } from '@/shared/hooks/useBackForwardCache';

export default function MapPage() {
  const L = useL();
  const [suspended, setSuspended] = useState(false);

  useBackForwardCache(
    () => setSuspended(true),
    () => setSuspended(false),
  );

  if (suspended) {
    return <p role="status">{L('map:routes.loadingLabel.loadingTravelMap')}</p>;
  }

  const routeState = resolveMapWorkspaceRouteState(window.location.search);
  return <MapWorkspaceFeature {...routeState} />;
}
