// Client-side error logging without request details. A raw Axios error carries its request config
// (headers with the bearer token, the body with private details such as a date of birth), so only
// the HTTP status, the server's error `code` and the error name are ever logged.

export type SafeErrorSummary = { status?: number; code?: string; name?: string };

export function safeErrorSummary(error: unknown): SafeErrorSummary {
  const e = error as { name?: unknown; response?: { status?: unknown; data?: { code?: unknown } } } | null;
  const status = e?.response?.status;
  const code = e?.response?.data?.code;
  return {
    ...(typeof status === 'number' ? { status } : {}),
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof e?.name === 'string' ? { name: e.name } : {}),
  };
}

/** console.error with only `safeErrorSummary(error)`, never the error object itself. */
export function logErrorSafely(label: string, error: unknown): void {
  // eslint-disable-next-line no-console
  console.error(label, safeErrorSummary(error));
}
