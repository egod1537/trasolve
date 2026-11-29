import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AdminMeResponse } from '@trasolve/shared';
import {
  consumeGoogleOAuthResult,
  loginAsDebugGuest,
  startGoogleOAuth,
} from '@/features/auth';
import { useL } from '@/shared/i18n';
import { useBackForwardCache } from '@/shared/hooks/useBackForwardCache';
import { AdminApiError, fetchAdminMe } from '@/shared/api/admin';

type AccessState =
  | { status: 'loading' }
  | { status: 'granted'; session: AdminMeResponse }
  | { status: 'signed-out' }
  | { status: 'forbidden' }
  | { status: 'unavailable'; code: string };

export function AdminAccessGate({
  children,
}: {
  children: (session: AdminMeResponse) => ReactNode;
}) {
  const L = useL();
  const [state, setState] = useState<AccessState>({ status: 'loading' });
  const activeRequest = useRef<AbortController | null>(null);
  const wasCached = useRef(false);

  const load = useCallback(async (allowDebugLogin = false) => {
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    setState({ status: 'loading' });
    try {
      const session = await fetchAdminMe(request.signal);
      if (!request.signal.aborted) {
        setState({ status: 'granted', session });
      }
    } catch (cause) {
      if (request.signal.aborted) {
        return;
      }
      if (
        import.meta.env.DEV &&
        allowDebugLogin &&
        cause instanceof AdminApiError &&
        (cause.status === 401 || cause.status === 403)
      ) {
        try {
          await loginAsDebugGuest();
          const session = await fetchAdminMe(request.signal);
          if (!request.signal.aborted) {
            setState({ status: 'granted', session });
          }
        } catch {
          if (!request.signal.aborted) {
            setState({ status: 'unavailable', code: 'NETWORK_ERROR' });
          }
        }
      } else if (cause instanceof AdminApiError && cause.status === 401) {
        setState({ status: 'signed-out' });
      } else if (cause instanceof AdminApiError && cause.status === 403) {
        setState({ status: 'forbidden' });
      } else {
        setState({
          status: 'unavailable',
          code: cause instanceof AdminApiError ? cause.code : 'NETWORK_ERROR',
        });
      }
    }
  }, []);

  useBackForwardCache(
    () => {
      wasCached.current = true;
      activeRequest.current?.abort();
      setState({ status: 'loading' });
    },
    () => void load(),
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('oauth') === 'complete') {
        await consumeGoogleOAuthResult().catch(() => undefined);
        if (cancelled) {
          return;
        }
        params.delete('oauth');
        const next = params.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${next ? `?${next}` : ''}${window.location.hash}`,
        );
      }
      if (!cancelled && !wasCached.current) {
        await load(true);
      }
    })();
    return () => {
      cancelled = true;
      activeRequest.current?.abort();
    };
  }, [load]);

  if (state.status === 'loading') {
    return <AdminAccessState title={L('admin:routes.loading')} />;
  }
  if (state.status === 'granted') {
    return children(state.session);
  }
  if (state.status === 'signed-out') {
    return (
      <AdminAccessState
        title={L('admin:access.title.signIn')}
        description={L('admin:access.description.signIn')}
      >
        <button
          className="admin-button admin-primary"
          type="button"
          onClick={() => startGoogleOAuth('/admin')}
        >
          {L('auth:mapUserControls.text.signGoogle')}
        </button>
      </AdminAccessState>
    );
  }
  if (state.status === 'forbidden') {
    return (
      <AdminAccessState
        title={L('admin:access.title.forbidden')}
        description={L('admin:access.description.forbidden')}
      >
        <button
          className="admin-button admin-primary"
          type="button"
          onClick={() => startGoogleOAuth('/admin')}
        >
          {L('auth:mapUserControls.text.signGoogleAccount')}
        </button>
      </AdminAccessState>
    );
  }
  return (
    <AdminAccessState
      title={L('admin:access.title.unavailable')}
      description={L('admin:access.description.unavailable')}
      code={state.code}
    >
      <button
        className="admin-button admin-primary"
        type="button"
        onClick={() => void load(true)}
      >
        {L('common:action.retry')}
      </button>
    </AdminAccessState>
  );
}

function AdminAccessState({
  title,
  description,
  code,
  children,
}: {
  title: string;
  description?: string;
  code?: string;
  children?: ReactNode;
}) {
  return (
    <main className="admin-access-state">
      <h1 role="status">{title}</h1>
      {description && <p>{description}</p>}
      {code && <code>{code}</code>}
      {children}
    </main>
  );
}
