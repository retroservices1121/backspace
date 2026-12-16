// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

// GET /user/profile?username=|id=  Public profile header for /[username]
// (web) and the native profile screen. Returns `{ user }` with public
// fields only: never authId, legacyAuthId, wallets, email or DOB. Tab
// content (posts, replies, media, likes) comes from /users/[username]/*.

import { Prisma } from '@prisma/client';
import prisma from '@src/api2/prisma';
import { publicUserSelect } from '@src/api2/publicSelects';
import createHandler from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';

const communityCardSelect = Prisma.validator<Prisma.CommunitySelect>()({
  id: true,
  uuid: true,
  name: true,
  description: true,
  avatar: true,
  banner: true,
  archivedAt: true,
});

const profileSelect = Prisma.validator<Prisma.UserSelect>()({
  ...publicUserSelect,
  banner: true,
  featuredCommunityId: true,
  featuredCommunity: { select: communityCardSelect },
  communities: { where: { archivedAt: null }, select: communityCardSelect },
  _count: {
    select: { likesRecieved: true, posts: true, followers: true, following: true },
  },
});

const handler = createHandler();

handler.get(async (req, res) => {
  const { username, id } = req.query;
  let where: Prisma.UserWhereUniqueInput | null = null;
  if (typeof username === 'string' && username.length > 0) {
    where = { username };
  } else if (typeof id === 'string' && /^\d+$/.test(id)) {
    where = { id: BigInt(id) };
  }
  if (!where) {
    res.status(400).json({ error: 'invalid_request', message: 'username or id required' });
    return;
  }
  const user = await prisma.user.findUnique({ where, select: profileSelect });
  // Archived communities stay off the profile card, like the owned list.
  const safe = user && user.featuredCommunity?.archivedAt ? { ...user, featuredCommunity: null } : user;
  sendJson(res.status(200), { user: safe });
});

export default handler;
