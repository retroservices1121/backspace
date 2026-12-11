// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Prisma, Private } from '@prisma/client';
import { createPrivate, getPrivateByUserId, parseDateOfBirthFields, updatePrivate } from '@src/api2/private';
import { getUserByAuthId } from '@src/api2/user';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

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

const INVALID_DOB = 'Date of birth must be a real past date.';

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
    res.json({ user });
  })
  // POST creates the caller's row. The owner always comes from the session;
  // a `user` relation in the body is ignored. A date of birth is optional
  // (web onboarding may skip it) but, when sent, must be complete and valid.
  // 409 when the row already exists, so clients can PATCH it instead.
  .post(async (req, res) => {
    const me = await getUserByAuthId(req.authId, false);
    if (!me) {
      res.status(404).end('User not found');
      return;
    }
    const dob = parseDateOfBirthFields(req.body);
    if (dob === 'invalid') {
      res.status(400).end(INVALID_DOB);
      return;
    }
    if (await getPrivateByUserId(me.id, false)) {
      res.status(409).end('Private details already exist');
      return;
    }
    const body = req.body as Prisma.PrivateCreateInput;
    const user = await createPrivate({ ...body, ...dob, user: { connect: { id: me.id } } });
    res.json({ user });
  });

// PATCH updates the authenticated user's Private row. Identity comes from
// req.authId — body cannot reassign which user the row belongs to. Date of
// birth fields, when sent, must be all three and form a valid date (400).
handler.patch(async (req, res) => {
  const body = req.body as UpdatePrivateBody;
  const me = await getUserByAuthId(req.authId, false);
  if (!me) {
    res.status(404).end('User not found');
    return;
  }
  const dob = parseDateOfBirthFields(body);
  if (dob === 'invalid') {
    res.status(400).end(INVALID_DOB);
    return;
  }
  const update: Prisma.PrivateUpdateInput = { ...dob };
  if (typeof body.firstName === 'string') update.firstName = body.firstName;
  if (typeof body.lastName === 'string') update.lastName = body.lastName;
  if (typeof body.phone === 'string') update.phone = body.phone;
  const updated = await updatePrivate(me.id, update);
  res.json({ user: updated });
});

export default handler;