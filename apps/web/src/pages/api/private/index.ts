// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Prisma, Private } from '@prisma/client';
import { createPrivate, getPrivateByUserId, updatePrivate } from '@src/api2/private';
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

const handler = createHandler();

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
  // a `user` relation in the body is ignored.
  .post(async (req, res) => {
    const me = await getUserByAuthId(req.authId, false);
    if (!me) {
      res.status(404).end('User not found');
      return;
    }
    const body = req.body as Prisma.PrivateCreateInput;
    const user = await createPrivate({ ...body, user: { connect: { id: me.id } } });
    res.json({ user });
  });

// PATCH updates the authenticated user's Private row. Identity comes from
// req.authId — body cannot reassign which user the row belongs to.
handler.patch(async (req, res) => {
  const body = req.body as UpdatePrivateBody;
  const me = await getUserByAuthId(req.authId, false);
  if (!me) {
    res.status(404).end('User not found');
    return;
  }
  const update: Prisma.PrivateUpdateInput = {};
  if (typeof body.firstName === 'string') update.firstName = body.firstName;
  if (typeof body.lastName === 'string') update.lastName = body.lastName;
  if (typeof body.phone === 'string') update.phone = body.phone;
  if (typeof body.dobYear === 'number') update.dobYear = body.dobYear;
  if (typeof body.dobMonth === 'number') update.dobMonth = body.dobMonth;
  if (typeof body.dobDay === 'number') update.dobDay = body.dobDay;
  const updated = await updatePrivate(me.id, update);
  res.json({ user: updated });
});

export default handler;