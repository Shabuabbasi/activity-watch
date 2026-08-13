const API_URL = import.meta.env.VITE_API_URL || "";
const TOKEN_KEY = "sw_token";

const baseUrl = () => new URL(API_URL || window.location.origin);
export const apiUrl = API_URL || window.location.origin;

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

// Broadcast so AuthProvider can drop the signed-in user and show the login page,
// instead of leaving stale screens rendering "Session expired" on every panel.
export const UNAUTHORIZED_EVENT = "sw:unauthorized";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
}

// Shared by request(), download(), and the live socket connection: on a 401 (or
// an equivalent "your session is gone" signal from the socket), drop the stored
// token and tell AuthProvider the session is gone so every screen reacts,
// instead of each caller knowing about logout and handling it separately.
export function handleUnauthorized() {
  setToken(null);
  window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

async function readErrorMessage(response: Response, fallback: string) {
  try {
    const data = await response.json();
    if (typeof data?.error === "string" && data.error.trim()) return data.error;
  } catch {
    /* ignore */
  }
  return fallback;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, query, signal } = options;
  const url = new URL(path, baseUrl());
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    }
  }

  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(url.toString(), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });

  if (response.status === 401) {
    const message = await readErrorMessage(response, "Session expired");
    if (token) handleUnauthorized();
    throw new ApiError(401, message);
  }
  if (!response.ok) {
    const message = await readErrorMessage(response, `Request failed (${response.status})`);
    throw new ApiError(response.status, message);
  }

  return response.json() as Promise<T>;
}

// Download a binary response (report exports) and trigger a browser save.
export async function download(path: string, query: Record<string, string | number | undefined>) {
  const url = new URL(path, baseUrl());
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  const token = getToken();
  const response = await fetch(url.toString(), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (response.status === 401) {
    const message = await readErrorMessage(response, "Session expired");
    if (token) handleUnauthorized();
    throw new ApiError(401, message);
  }
  if (!response.ok) throw new ApiError(response.status, "Export failed");

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match ? match[1] : "report";

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export const api = {
  get: <T>(path: string, query?: RequestOptions["query"], signal?: AbortSignal) =>
    request<T>(path, { query, signal }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body }),
  apiUrl,
};
