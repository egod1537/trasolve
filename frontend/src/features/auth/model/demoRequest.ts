const DEMO_QUERY_KEY = 'demo';

export function applyDeploymentDemoQuery(): void {
  if (import.meta.env.VITE_FORCE_DEMO_QUERY !== 'true') {
    return;
  }
  const url = new URL(window.location.href);
  const values = url.searchParams.getAll(DEMO_QUERY_KEY);
  if (values.length === 1 && values[0] === '1') {
    return;
  }
  // The backend also checks the page URL in the request's Referer header.
  url.searchParams.set(DEMO_QUERY_KEY, '1');
  window.history.replaceState(window.history.state, '', url);
}

export function isDemoModeRequested(search = window.location.search): boolean {
  return readDemoRequest(search) !== null;
}

export function withDemoRequest(
  path: string,
  search = window.location.search,
): string {
  const request = readDemoRequest(search);
  if (request === null) {
    return path;
  }
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) {
    return path;
  }
  url.searchParams.set(DEMO_QUERY_KEY, request);
  return url.pathname + url.search + url.hash;
}

function readDemoRequest(search: string): '1' | 'true' | null {
  const value = new URLSearchParams(search).get(DEMO_QUERY_KEY);
  return value === '1' || value === 'true' ? value : null;
}
