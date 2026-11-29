import { tripShareTokenSchema, type Trip } from '@trasolve/shared';
import { TripSession } from '@/features/map-workspace';
import { NL, useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import { EmptyState } from '@/shared/ui/EmptyState';
import { LoadingSpinner } from '@/shared/ui/LoadingSpinner';
import { usePublicShare } from './usePublicShare';
import '@/pages/share/public-share.css';

export default function PublicSharePage() {
  const L = useL();
  const token = getToken(window.location.pathname);
  const {
    loadState,
    retryShareLoad,
    copyState,
    authState,
    authNotice,
    handleCopy,
  } = usePublicShare(token);

  if (loadState.status === 'loading') {
    return (
      <main className="public-share-state" role="status">
        <LoadingSpinner size="md" />
        <p>{L('trip:publicSharePage.status.loading')}</p>
      </main>
    );
  }

  if (loadState.status === 'error') {
    return (
      <main className="public-share-state">
        <a className="public-share-state-brand" href="/">
          {NL('Trasolve')}
        </a>
        <EmptyState
          role="alert"
          title={L('trip:publicSharePage.title.unavailable')}
          description={
            loadState.retryable
              ? undefined
              : L('trip:publicSharePage.description.unavailable')
          }
          action={
            loadState.retryable ? (
              <Button variant="primary" onClick={retryShareLoad}>
                {L('common:action.retry')}
              </Button>
            ) : undefined
          }
        />
      </main>
    );
  }

  const { trip, owner } = loadState.sharedTrip;
  const readonlyTrip: Trip = { ...trip, userId: 'public-share' };
  const copyNotice =
    copyState === 'error'
      ? L('trip:publicSharePage.error.copyFailed')
      : authNotice;
  return (
    <main className="public-share-page">
      <TripSession key={trip.id} mode="readonly" trip={readonlyTrip} />
      <header className="public-share-header">
        <a className="public-share-brand" href="/">
          {NL('Trasolve')}
        </a>
        <span className="public-share-title">{trip.title}</span>
        <span className="public-share-owner">
          {owner.avatarUrl && <img src={owner.avatarUrl} alt="" />}
          <span>{owner.displayName}</span>
        </span>
        <Button
          className="public-share-copy-button"
          variant="primary"
          size="sm"
          loading={copyState === 'copying'}
          disabled={authState.status === 'loading'}
          onClick={() => void handleCopy()}
        >
          {copyState === 'copying'
            ? L('trip:publicSharePage.status.copying')
            : authState.status === 'signed-in'
              ? L('trip:publicSharePage.action.copyToMyMap')
              : L('trip:publicSharePage.action.signInToCopy')}
        </Button>
      </header>
      {copyNotice ? (
        <div className="public-share-notice" role="alert">
          {copyNotice}
        </div>
      ) : null}
    </main>
  );
}

function getToken(pathname: string): string | null {
  const match = /^\/share\/([^/]+)\/?$/.exec(pathname);
  if (!match) {
    return null;
  }
  try {
    const token = tripShareTokenSchema.safeParse(decodeURIComponent(match[1]));
    return token.success ? token.data : null;
  } catch {
    return null;
  }
}
