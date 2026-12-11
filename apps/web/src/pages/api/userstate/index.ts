// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { getUserByAuthId } from '@src/api2/user';
import { createUserState, updateUserState } from '@src/api2/userState';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';
import { ConflictCodes, sendWriteError } from '@src/lib/prismaWriteError';
import { NextApiResponse } from 'next';

// Body of POST and PATCH /api/userstate. A `user` relation in the body is ignored: the row is always the caller's.
export type UserStateBody = { onboarded?: boolean };

// 409 `userstate_exists`: the caller already has a row, so clients PATCH it instead.
const USERSTATE_EXISTS = { code: 'userstate_exists', message: 'Account state already exists.' };
const CONFLICTS: ConflictCodes = { default: USERSTATE_EXISTS, userId: USERSTATE_EXISTS };

const handler = createHandler();

// Every method needs a verified session and only ever touches the caller's own row.
handler.use(requireAuthMiddleware);

/** The caller's User id, or null after answering 404. */
async function callerId(authId: string, res: NextApiResponse) {
  const me = await getUserByAuthId(authId, false);
  if (!me) res.status(404).json({ code: 'user_not_found', message: 'User not found.' });
  return me?.id ?? null;
}

/** The fields to write, or null after answering 400. */
function parseBody(body: unknown, res: NextApiResponse): UserStateBody | null {
  const { onboarded } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (onboarded === undefined) return {};
  if (typeof onboarded === 'boolean') return { onboarded };
  res.status(400).json({ code: 'invalid', message: '`onboarded` must be a boolean.' });
  return null;
}

handler
  // POST creates the caller's row and answers 200 `{ result }` with it; 409 when it already exists.
  .post(async (req, res) => {
    const data = parseBody(req.body, res);
    if (!data) return;
    const userId = await callerId(req.authId, res);
    if (userId === null) return;
    try {
      const result = await createUserState({ ...data, user: { connect: { id: userId } } });
      sendJson(res, { result });
    } catch (error) {
      sendWriteError(res, error, 'POST /api/userstate', CONFLICTS);
    }
  })
  // PATCH updates the caller's existing row and answers 200 `{ result }` with it; 404 when there is none.
  .patch(async (req, res) => {
    const data = parseBody(req.body, res);
    if (!data) return;
    const userId = await callerId(req.authId, res);
    if (userId === null) return;
    try {
      const result = await updateUserState(userId, data);
      sendJson(res, { result });
    } catch (error) {
      sendWriteError(res, error, 'PATCH /api/userstate', CONFLICTS);
    }
  });

export default handler;
