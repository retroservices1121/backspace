import type { ZodType } from 'zod';
import { ApiError } from './errors';

/** Minimal response shape the client needs; satisfied by WHATWG fetch and `expo/fetch`. */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export interface FetchInitLike {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiClientOptions {
  /** Base URL including the `/api` prefix, e.g. https://backspace.to/api */
  baseUrl: string;
  /** Returns the current access token, or null when signed out. */
  getToken: () => Promise<string | null>;
  fetch: FetchLike;
}

export interface RequestOptions<T> {
  method?: HttpMethod;
  /** Serialised as JSON when present. */
  body?: unknown;
  /** Validates (and may transform) the parsed JSON response. */
  schema?: ZodType<T, unknown>;
  /** Sends `Authorization: Bearer <token>`. Defaults to true. */
  auth?: boolean;
  /** Extra request headers. Cannot override Accept, Authorization or Content-Type. */
  headers?: Record<string, string>;
}

export interface ApiClient {
  readonly baseUrl: string;
  request<T = unknown>(path: string, options?: RequestOptions<T>): Promise<T>;
}

export function createApiClient({ baseUrl, getToken, fetch }: ApiClientOptions): ApiClient {
  const root = baseUrl.replace(/\/+$/, '');

  async function request<T = unknown>(path: string, options: RequestOptions<T> = {}): Promise<T> {
    const { method = 'GET', body, schema, auth = true } = options;
    const headers: Record<string, string> = { ...options.headers, Accept: 'application/json' };

    if (auth) {
      const token = await getToken();
      if (!token) throw new ApiError(401, 'Sign in to continue.', 'unauthorized');
      headers.Authorization = `Bearer ${token}`;
    }

    let payload: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    let response: FetchResponseLike;
    const requestPath = path.startsWith('/') ? path : `/${path}`;
    try {
      response = await fetch(`${root}${requestPath}`, { method, headers, body: payload });
    } catch {
      throw new ApiError(0, 'Network request failed.', 'network_error');
    }

    // A body that cannot be read (e.g. an interrupted stream) is a failed request, never an empty success.
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new ApiError(0, 'Network request failed.', 'network_error');
    }
    // Older servers sent an empty body for a missing profile.
    const emptyProfile = response.ok && method === 'GET' && requestPath === '/user/self' && text === '';
    const json = emptyProfile ? null : parseJson(text);

    if (!response.ok) {
      if (response.status === 401) throw new ApiError(401, 'Sign in to continue.', 'unauthorized');
      const details = isRecord(json) ? json : {};
      const serverMessage = stringField(details, 'message');
      const message = serverMessage ?? stringField(details, 'error') ?? `Request failed (${response.status}).`;
      // Some routes send `{ error: '<code>', message: '<copy>' }`; when both are present `error` is the
      // machine-readable code.
      const code = stringField(details, 'code') ?? (serverMessage ? stringField(details, 'error') : undefined);
      throw new ApiError(response.status, message, code);
    }

    if (!schema) return json as T;
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new ApiError(response.status, 'Unexpected response from the server.', 'invalid_response');
    return parsed.data;
  }

  return { baseUrl: root, request };
}

/**
 * Parses a response body. An empty or non-JSON body yields `undefined`.
 */
function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
