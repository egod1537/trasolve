export const AUTH_SESSION_EVENT = 'trasolve:auth-session';
export const AUTH_SESSION_STORAGE_KEY = 'trasolve:auth-session-change';

export function notifyAuthSessionChanged(): void {
  window.dispatchEvent(new Event(AUTH_SESSION_EVENT));
  try {
    window.localStorage.setItem(AUTH_SESSION_STORAGE_KEY, crypto.randomUUID());
  } catch {
    // The current tab still receives the event when shared storage is blocked.
  }
}
