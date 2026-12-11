import type { NextApiResponse } from 'next';

/** Send JSON with Prisma bigint IDs represented as strings. */
export function sendJson(res: NextApiResponse, body: unknown) {
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(body, (_key, value) => typeof value === 'bigint' ? value.toString() : value));
}
