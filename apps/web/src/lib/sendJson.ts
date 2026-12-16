import type { NextApiResponse } from 'next';

function bigintReplacer(_key: string, value: unknown) {
  return typeof value === 'bigint' ? value.toString() : value;
}

/** Plain-JSON copy of `body` with Prisma bigint IDs as strings (and Dates as ISO strings). */
export function toJsonSafe(body: unknown): unknown {
  const text = JSON.stringify(body, bigintReplacer);
  return text === undefined ? undefined : JSON.parse(text);
}

/** Send JSON with Prisma bigint IDs represented as strings. */
export function sendJson(res: NextApiResponse, body: unknown) {
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(body, bigintReplacer));
}
