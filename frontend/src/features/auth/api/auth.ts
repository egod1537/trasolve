import {
  API_ROUTES,
  authMeResponseSchema,
  type AuthUser,
} from '@trasolve/shared';
import {
  AUTH_SESSION_EVENT,
  AUTH_SESSION_STORAGE_KEY,
  notifyAuthSessionChanged,
} from '@/shared/api/authEvents';
import { createRequestCoalescer } from '@/shared/api/inflightRequests';

const SESSION_REQUEST_TIMEOUT_MS = 15_000;
const currentUserRequests = createRequestCoalescer<AuthUser | null>();
let sessionRevision = 0;
const invalidateSession = () => {
  sessionRevision += 1;
};
const invalidateRestoredSession = (event: PageTransitionEvent) => {
  if (event.persisted) {
    invalidateSession();
  }
};
const receiveSessionChange = (event: StorageEvent) => {
  if (event.key === AUTH_SESSION_STORAGE_KEY && event.newValue !== null) {
    window.dispatchEvent(new Event(AUTH_SESSION_EVENT));
  }
};
if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_SESSION_EVENT, invalidateSession);
  window.addEventListener('pageshow', invalidateRestoredSession);
  window.addEventListener('storage', receiveSessionChange);
  import.meta.hot?.dispose(() => {
    window.removeEventListener(AUTH_SESSION_EVENT, invalidateSession);
    window.removeEventListener('pageshow', invalidateRestoredSession);
    window.removeEventListener('storage', receiveSessionChange);
  });
}

export function fetchCurrentUser(): Promise<AuthUser | null> {
  const revision = sessionRevision;
  return currentUserRequests(String(revision), async (signal) => {
    const response = await fetch(API_ROUTES.authMe, {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
      ]),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error('Current user request failed');
    }
    const user = authMeResponseSchema.parse(await response.json()).user;
    return revision === sessionRevision ? user : fetchCurrentUser();
  });
}

export async function loginAsDebugGuest(): Promise<AuthUser> {
  const response = await fetch(API_ROUTES.authLocalLogin, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error('Debug guest login request failed');
  }

  const user = authMeResponseSchema.parse(await response.json()).user;
  if (!user) {
    throw new Error('Debug guest login returned no user');
  }
  notifyAuthSessionChanged();
  return user;
}

export async function logout(): Promise<void> {
  try {
    const response = await fetch(API_ROUTES.authLogout, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error('Logout request failed');
    }
  } catch (cause) {
    invalidateSession();
    const remainingUser = await fetchCurrentUser().catch(() => undefined);
    if (remainingUser !== null) {
      throw cause;
    }
  }
  notifyAuthSessionChanged();
}
