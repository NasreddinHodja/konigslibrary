export const reducedMotion =
  typeof globalThis.matchMedia === 'function' &&
  globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const ANIM_DURATION = reducedMotion ? 0 : 120;
export const ANIM_EXIT_DURATION = reducedMotion ? 0 : 90;

export const ANIM_EASE = (t: number) => 1 - Math.pow(1 - t, 3);
export const ANIM_EASE_IN = (t: number) => t * t * t;

export const LS_SCROLL_MODE = 'kl:scrollMode';
export const LS_RTL = 'kl:rtl';
export const LS_PROGRESS_PREFIX = 'kl:progress:';

/// Chapter archives, by file name.
export const ZIP_EXT = /\.(zip|cbz)$/i;

/// A manga folder's cover, by file name.
export const COVER = /^cover\.(jpe?g|png|webp|gif|avif|bmp)$/i;

/// The most chapter archives a manga may hold: klparse's `MAX_CHAPTERS`,
/// checked here before any archive is read.
export const MAX_CHAPTERS = 5000;

/// An error for a manga of `count` chapter archives, past `MAX_CHAPTERS`.
export function checkChapterCount(count: number) {
  if (count > MAX_CHAPTERS)
    throw new Error(`${count} chapter archives; a manga can have at most ${MAX_CHAPTERS}`);
}

export const DEFAULT_PAGE_RATIO = 1.5; // height / width, typical manga page

export const PAGE_TURN_ZOOM = 2;

const LS_SERVER_URL = 'kl:serverUrl';
const LS_SERVER_TOKEN = 'kl:serverToken';

const browser = typeof localStorage !== 'undefined';

/// The server the app reads from; empty for the server's own page, which
/// talks to its own origin.
export function getServerUrl(): string {
  if (!browser) return '';
  return localStorage.getItem(LS_SERVER_URL) || '';
}

/// The session token for `Authorization: Bearer`; empty when logged out, and
/// always on the server's own page, whose session is a cookie.
export function getServerToken(): string {
  if (!browser) return '';
  return localStorage.getItem(LS_SERVER_TOKEN) || '';
}

/// A server the app has connected to, by the name it was given, if any.
export type SavedServer = { url: string; name: string };

/// `token` is the server's session while another server is the current one;
/// the current one's is under `LS_SERVER_TOKEN`.
type StoredServer = SavedServer & { token?: string };

const LS_SERVERS = 'kl:servers';

/// The stored list, with the current server in it: one connected to before
/// servers were remembered isn't yet.
function storedServers(): StoredServer[] {
  let list: StoredServer[] = [];
  try {
    list = JSON.parse(localStorage.getItem(LS_SERVERS) || '[]');
  } catch {
    // Unreadable: started over.
  }
  const url = getServerUrl();
  if (url && !list.some((s) => s.url === url)) list.unshift({ url, name: '' });
  return list;
}

function storeServers(list: StoredServer[]) {
  localStorage.setItem(LS_SERVERS, JSON.stringify(list));
}

/// The servers connected to, in the order they were added.
export function getServers(): SavedServer[] {
  if (!browser) return [];
  return storedServers().map(({ url, name }) => ({ url, name }));
}

/// Points the app at `url`, and remembers it. Each server keeps its own
/// session: the old one's is put away, and the new one's, if any, comes back.
export function setServer(url: string) {
  if (!browser) return;
  const list = storedServers();
  const old = list.find((s) => s.url === getServerUrl());
  let next = list.find((s) => s.url === url);
  if (old && next === old) return;
  if (old) old.token = getServerToken() || undefined;
  if (!next) list.push((next = { url, name: '' }));
  setServerToken(next.token ?? '');
  delete next.token;
  localStorage.setItem(LS_SERVER_URL, url);
  storeServers(list);
}

/// Adds a server to the list, or changes the one at `was`. A server that
/// moves keeps its session; one already listed at the new address gives way.
export function saveServer(url: string, name: string, was = url) {
  if (!browser) return;
  const list = storedServers();
  const entry = list.find((s) => s.url === was);
  const kept = list.filter((s) => s === entry || s.url !== url);
  if (entry) Object.assign(entry, { url, name });
  else kept.push({ url, name });
  if (was === getServerUrl()) localStorage.setItem(LS_SERVER_URL, url);
  // The current server's session isn't kept in the list.
  else if (url === getServerUrl()) delete entry?.token;
  storeServers(kept);
}

/// Drops a server and its session from this device. Forgetting the current
/// one leaves the app with no server.
export function forgetServer(url: string) {
  if (!browser) return;
  storeServers(storedServers().filter((s) => s.url !== url));
  if (url === getServerUrl()) {
    localStorage.removeItem(LS_SERVER_URL);
    localStorage.removeItem(LS_SERVER_TOKEN);
  }
}

export function setServerToken(token: string) {
  if (!browser) return;
  if (token) localStorage.setItem(LS_SERVER_TOKEN, token);
  else localStorage.removeItem(LS_SERVER_TOKEN);
}

/// Whether requests carry a bearer token rather than the page's cookie: for a
/// server at another origin. Its images can't be plain `<img src>`s, which
/// can't send the header.
export function usesBearer(): boolean {
  return !!getServerUrl();
}

/// `path` on the server.
export function apiUrl(path: string): string {
  const base = getServerUrl().replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

/// The `Authorization` header, when there's a token to send.
export function authHeaders(): Record<string, string> {
  const token = usesBearer() ? getServerToken() : '';
  return token ? { Authorization: `Bearer ${token}` } : {};
}

declare const __LOCAL_BUILD__: boolean;
export const isLocalServer = __LOCAL_BUILD__;
