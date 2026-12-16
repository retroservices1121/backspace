// POST uploads are signed under the authenticated user's UUID. Accept only
// the single generated filename, never nested paths or encoded traversal.
export function ownsPostPath(uuid: string, host: unknown, path: unknown): boolean {
  const prefix = `posts/${uuid}/`;
  return host === 'R2' && typeof path === 'string' && path.startsWith(prefix)
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.[a-z0-9]+$/i.test(path.slice(prefix.length));
}
