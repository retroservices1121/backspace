// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

// GET /search/users/:search  Prefix search on username / display name.
// Signed-in only. Returns public profile fields only: never authId,
// legacyAuthId, wallet addresses, emails or DOB.

import { Prisma } from '@prisma/client';
import prisma from '@src/api2/prisma';
import { publicUserSelect } from '@src/api2/publicSelects';
import { sendJson } from '@src/lib/sendJson';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

const MAX_RESULTS = 25;

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const search = req.query.search;
    if (typeof search !== 'string' || search.length === 0) {
      res.json([]);
      return;
    }
    const users = await prisma.user.findMany({
      where: {
        OR: [
          { username: { startsWith: search } },
          { name: { startsWith: search } },
        ],
      },
      select: publicUserSelect,
      orderBy: {
        username: Prisma.SortOrder.asc,
      },
      take: MAX_RESULTS,
    });
    sendJson(res, users);
  });


export default handler;
