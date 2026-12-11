// Maps a failed Prisma write to an HTTP error, so write routes never answer 200 for a write that did not happen.

import { Prisma } from '@prisma/client';
import { NextApiResponse } from 'next';

/** The `{ code, message }` answered for a unique-constraint conflict, keyed by the conflicting column. */
type Conflict = { code: string; message: string };
export type ConflictCodes = Record<string, Conflict> & { default: Conflict };

function conflictFor(error: Prisma.PrismaClientKnownRequestError, codes: ConflictCodes): Conflict {
  const target = error.meta?.target;
  const fields = Array.isArray(target) ? target.map(String) : typeof target === 'string' ? [target] : [];
  const match = fields.find((field) => Object.prototype.hasOwnProperty.call(codes, field) && field !== 'default');
  return match ? codes[match] : codes.default;
}

/**
 * Answers a failed write with `{ code, message }`:
 * - P2002 unique constraint → 409 with the code for the conflicting column (`conflicts`).
 * - P2025 record not found → 404 `not_found`.
 * - invalid data (Prisma validation, P2000 value too long, P2003 bad relation, P2011/P2012 missing
 *   value) → 400 `invalid`.
 * - anything else → 500 `write_failed`.
 * Never echoes the request body or the Prisma message, which can include submitted values.
 */
export function sendWriteError(res: NextApiResponse, error: unknown, label: string, conflicts: ConflictCodes): void {
  const reason = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : (error as Error)?.name;
  // eslint-disable-next-line no-console
  console.error(`${label} failed`, reason);
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      res.status(409).json(conflictFor(error, conflicts));
      return;
    }
    if (error.code === 'P2025') {
      res.status(404).json({ code: 'not_found', message: 'Nothing to update.' });
      return;
    }
    if (['P2000', 'P2003', 'P2011', 'P2012'].includes(error.code)) {
      res.status(400).json({ code: 'invalid', message: 'Some details are invalid.' });
      return;
    }
  }
  if (error instanceof Prisma.PrismaClientValidationError) {
    res.status(400).json({ code: 'invalid', message: 'Some details are invalid.' });
    return;
  }
  res.status(500).json({ code: 'write_failed', message: 'Could not save. Try again.' });
}
