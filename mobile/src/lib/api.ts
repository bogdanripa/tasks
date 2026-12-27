export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let base = '';
let getToken: () => string | null = () => null;
let onUnauthorized: () => void = () => {};

export function configureApi(server: string, token: () => string | null, unauthorized: () => void) {
  base = server;
  getToken = token;
  onUnauthorized = unauthorized;
}

export const serverUrl = () => base;

/** Headers for anything fetched from the server outside api(), such as images in Markdown. */
export function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { authorization: `Bearer ${t}` } : {};
}

/** Absolute URL for a server path (Markdown images are stored as /api/images/<id>). */
export const absolute = (url: string) => (url.startsWith('/') ? base + url : url);

/** True for URLs on this Mustered server: only those get the token (an image hosted elsewhere must never see it). */
export const isOwnUrl = (url: string) => {
  const abs = absolute(url);
  return abs === base || abs.startsWith(base + '/');
};

/** fetch() for signing in: a server that can't be reached says so, not the platform's raw error. */
export async function reach(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(`Can’t reach ${url.replace(/^https?:\/\//, '').split('/')[0]}. Check the address and your connection.`);
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(base + path, {
      method,
      headers: { ...authHeaders(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), accept: 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Can’t reach Mustered. Check your connection.');
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && getToken()) onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, json.error ?? `Request failed (${res.status})`);
  return json as T;
}

export const get = <T = any>(path: string) => api<T>('GET', path);

/** "acme/WEB-12" → its route. */
export const itemHref = (ref: string) => {
  const [org, key] = ref.split('/');
  return `/item/${org}/${key}` as const;
};
export const boardHref = (org: string, key: string) => `/board/${org}/${key}` as const;

/** Refs are "org/KEY-12"; the API takes them as path segments. */
export const enc = (ref: string) => ref.split('/').map(encodeURIComponent).join('/');
