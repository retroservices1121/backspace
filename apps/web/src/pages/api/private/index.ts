// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { getPrivyUserEmailById } from '@backspace/auth';
import { Prisma, Private } from '@prisma/client';
import { createPrivate, getPrivateByUserId, parseDateOfBirthFields, updatePrivate } from '@src/api2/private';
import { getUserByAuthId } from '@src/api2/user';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';
import { ConflictCodes, sendWriteError } from '@src/lib/prismaWriteError';

// Body of PATCH /api/private — every field optional. The handler only writes
// the keys the caller actually sent.
export type UpdatePrivateBody = {
  firstName?: string;
  lastName?: string;
  phone?: string;
  dobYear?: number;
  dobMonth?: number;
  dobDay?: number;
};

const INVALID_DOB = { code: 'invalid_date_of_birth', message: 'Date of birth must be a real past date.' };

// 409 codes: the caller already has a row (PATCH it instead), or the email belongs to another account.
const PRIVATE_EXISTS = { code: 'private_exists', message: 'Private details already exist.' };
const CONFLICTS: ConflictCodes = {
  default: PRIVATE_EXISTS,
  userId: PRIVATE_EXISTS,
  email: { code: 'email_taken', message: 'That email is already used by another account.' },
};

function stringFields(body: UpdatePrivateBody, keys: Array<'firstName' | 'lastName' | 'phone'>) {
  const out: Partial<Record<'firstName' | 'lastName' | 'phone', string>> = {};
  keys.forEach((key) => { if (typeof body[key] === 'string') out[key] = body[key]; });
  return out;
}

const PRIVY_CFG = {
  appId: process.env.PRIVY_APP_ID!,
  appSecret: process.env.PRIVY_APP_SECRET!,
};

// The body carries email, phone and date of birth: keep it out of the dev request log.
const handler = createHandler({ logRequestBody: false });

// Every method needs a verified session and only ever touches the caller's
// own Private row (it holds email, phone and date of birth).
handler.use(requireAuthMiddleware);

handler
  // GET returns the caller's own row. An `id` query is accepted for older
  // callers but must be the caller's own user id.
  .get(async (req, res) => {
    const me = await getUserByAuthId(req.authId, false);
    if (!me) {
      res.status(404).end('User not found');
      return;
    }
    const { id } = req.query;
    if (id !== undefined && String(id) !== me.id.toString()) {
      res.status(403).end('Forbidden');
      return;
    }
    const user : Private | null = await getPrivateByUserId(me.id, false);
    sendJson(res, { user });
  })
  // POST creates the caller's row. The owner always comes from the session;
  // a `user` relation in the body is ignored. The email comes from the
  // verified Privy identity (email, Google, Apple, … linked accounts — the
  // same resolution as POST /api/user); a body `email` is ignored. 400
  // `email_required` only when that identity has no email; 502
  // `email_lookup_failed` when Privy could not be reached. A date of birth is optional
  // (web onboarding may skip it) but, when sent, must be complete and valid.
  // 409 `private_exists` when the row already exists, so clients can PATCH it
  // instead; 409 `email_taken` when the email belongs to another account.
  // Answers 200 `{ user }` with the saved row only when the write committed.
  .post(async (req, res) => {
    const me = await getUserByAuthId(req.authId, false);
    if (!me) {
      res.status(404).end('User not found');
      return;
    }
    const dob = parseDateOfBirthFields(req.body);
    if (dob === 'invalid') {
      res.status(400).json(INVALID_DOB);
      return;
    }
    if (await getPrivateByUserId(me.id, false)) {
      res.status(409).json(PRIVATE_EXISTS);
      return;
    }
    const body = (req.body ?? {}) as UpdatePrivateBody;
    let email: string | null;
    try {
      email = await getPrivyUserEmailById(req.authId, PRIVY_CFG);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('POST /api/private email lookup failed', (error as Error)?.name);
      res.status(502).json({ code: 'email_lookup_failed', message: 'Could not verify your email. Try again.' });
      return;
    }
    if (!email) {
      res.status(400).json({ code: 'email_required', message: 'Your sign-in has no email address.' });
      return;
    }
    try {
      const user = await createPrivate({
        ...stringFields(body, ['firstName', 'lastName', 'phone']),
        email: email.toLowerCase(),
        ...dob,
        user: { connect: { id: me.id } },
      });
      sendJson(res, { user });
    } catch (error) {
      sendWriteError(res, error, 'POST /api/private', CONFLICTS);
    }
  });

// PATCH updates the authenticated user's Private row. Identity comes from
// req.authId — body cannot reassign which user the row belongs to. Date of
// birth fields, when sent, must be all three and form a valid date (400).
// 404 when the caller has no row yet. Answers 200 `{ user }` with the saved
// row only when the write committed.
handler.patch(async (req, res) => {
  const body = req.body as UpdatePrivateBody;
  const me = await getUserByAuthId(req.authId, false);
  if (!me) {
    res.status(404).end('User not found');
    return;
  }
  const dob = parseDateOfBirthFields(body);
  if (dob === 'invalid') {
    res.status(400).json(INVALID_DOB);
    return;
  }
  const update: Prisma.PrivateUpdateInput = { ...dob, ...stringFields(body ?? {}, ['firstName', 'lastName', 'phone']) };
  try {
    const updated = await updatePrivate(me.id, update);
    sendJson(res, { user: updated });
  } catch (error) {
    sendWriteError(res, error, 'PATCH /api/private', CONFLICTS);
  }
});

export default handler;