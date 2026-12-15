// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Prisma, User } from '@prisma/client';
import { REJECTION_COPY, validateUsernameFormat } from '@backspace/usernames';
import { parseCreateUserBody } from '@src/lib/createUserInput';
import prisma from '@src/api2/prisma';
import { createUser, getUserByAuthId, getUserById, getUserByUsername, updateUser } from '@src/api2/user';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';
import { resolve } from 'path';

// Official accounts every new user auto-follows on signup so they get
// product updates in their feed from day one. Resolved by username at
// signup time, so a handle that hasn't onboarded yet is just skipped.
// Keep in sync with packages/db/scripts/backfill-auto-follows.cjs.
const AUTO_FOLLOW_USERNAMES = ['jp', 'backspace'];

// Body of PATCH /api/user — every field optional. The handler only writes
// the keys the caller actually sent, so the form can submit any subset.
export type UpdateUserBody = {
  username?: string;
  name?: string;
  bio?: string;
};

const handler = createHandler();

handler
  .get(async (req, res) => {
    const {
      query: { id, authId, username },
      body,
    } = req;
    let user : User | null = null;
    if (id) {
      user = await getUserById(BigInt(id as string), false);
    } else if (authId) {
      user = await getUserByAuthId(authId as string, false);
    } else if (username) {
      user = await getUserByUsername(username as string, false);
    } else {
      console.error('fuck');
    }
    sendJson(res, user);
    resolve();
  })
  .post(requireAuthMiddleware, async (req, res) => {
    const {
      body,
    } = req;
    const input = parseCreateUserBody(body, req.authId);
    if ('error' in input) {
      res.status(400).json({ error: 'invalid_user', message: input.error });
      return;
    }
    if (await getUserByAuthId(req.authId, false)) {
      res.status(409).json({ error: 'user_exists', message: 'You already have a Backspace profile.' });
      return;
    }
    const format = validateUsernameFormat(input.username);
    if ('reason' in format) {
      res.status(400).json({ error: 'invalid_username', message: REJECTION_COPY[format.reason] });
      return;
    }
    const [availability] = await prisma.$queryRaw<Array<{ taken: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM "User" WHERE lower("username") = lower(${input.username}))
          OR EXISTS (SELECT 1 FROM "ReservedUser" WHERE lower("username") = lower(${input.username})) AS taken
    `;
    if (availability.taken) {
      res.status(409).json({ error: 'username_unavailable', message: 'That username is unavailable.' });
      return;
    }
    const user = await createUser(input);
    if (user) {
      try {
        const newBilling : Prisma.BillingCreateInput = {
          user: {
            connect: {
              id: user.id,
            },
          },
        };
        await prisma.billing.create({
          data: newBilling,
        });
      } catch (error) {
        console.error(`Failed to create billing doc ${error}`);
      }

      // Auto-follow the official accounts. Users can unfollow manually
      // from the profile page afterwards — this only seeds the follow
      // at signup, it is not enforced.
      try { // in a try-catch since not vital
        const officialAccounts = await prisma.user.findMany({
          where: { username: { in: AUTO_FOLLOW_USERNAMES } },
          select: { id: true },
        });
        const follows = officialAccounts
          .filter((account) => account.id !== user.id)
          .map((account) => ({ followerId: user.id, accountId: account.id }));
        if (follows.length > 0) {
          await prisma.follow.createMany({ data: follows, skipDuplicates: true });
        }
      } catch (error) {
        console.warn('Failed to auto-follow official accounts');
        console.error(error);
      }

    } else {
      throw new Error('User Not Created');
      
    }

    sendJson(res, user || null);
  });

// PATCH updates the authenticated user's row. Identity comes from the
// session token (req.authId), never from the body — the form cannot impersonate.
handler.use(requireAuthMiddleware).patch(async (req, res) => {
  const body = req.body as UpdateUserBody;
  const me = await getUserByAuthId(req.authId, false);
  if (!me) {
    res.status(404).end('User not found');
    return;
  }
  const update: Prisma.UserUpdateInput = {};
  if (typeof body.username === 'string') update.username = body.username;
  if (typeof body.name === 'string') update.name = body.name;
  if (typeof body.bio === 'string') update.bio = body.bio;
  const updated = await updateUser(me.id, update);
  sendJson(res, updated);
});

export default handler;