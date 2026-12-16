// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { MediaUse, StorageLocation } from '@prisma/client';
import { authorizedCommunityMediaId, communityMediaRelation } from '@src/api2/communityMedia';
import { createMedia, upsertMedia } from '@src/api2/media';
import { ownsPostPath } from '@src/lib/postMedia';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';
import { ConflictCodes, sendWriteError } from '@src/lib/prismaWriteError';
import type { NextApiRequest, NextApiResponse } from 'next';

// 409 when the owner already has a Media row of this kind (e.g. an avatar).
const MEDIA_EXISTS = { code: 'media_exists', message: 'That media already exists.' };
const CONFLICTS: ConflictCodes = { default: MEDIA_EXISTS };

const handler = createHandler({ logRequestBody: false });

function forbidMediaWrite(res: NextApiResponse) {
  res.status(403).json({ code: 'forbidden', message: 'You cannot change this media.' });
}

async function saveMedia(req: NextApiRequest & { authId: string }, res: NextApiResponse) {
  const { type, host, path, fileExtension, ...extra } = req.body ?? {};
  const communityRelation = communityMediaRelation(type);
  const userRelation = type === MediaUse.AVATAR ? 'avatarUser'
    : type === MediaUse.BANNER ? 'bannerUser' : undefined;
  const relation = communityRelation ?? userRelation;
  if (!relation && (req.method !== 'POST' || type !== MediaUse.POST)) {
    res.status(400).json({ code: 'invalid', message: 'Invalid media type.' });
    return;
  }

  try {
    let relationId: bigint;
    if (communityRelation) {
      if (Object.keys(extra).length || Object.keys(req.query).some((key) => key !== 'relationId')) {
        return forbidMediaWrite(res);
      }
      const communityId = await authorizedCommunityMediaId(req.authId, req.query.relationId);
      if (communityId === null) return forbidMediaWrite(res);
      relationId = communityId;
    } else {
      const user = await prisma.user.findUnique({ where: { authId: req.authId }, select: { id: true, uuid: true } });
      if (!user || Object.keys(req.query).some((key) =>
        key !== 'relationId' || !userRelation || req.query[key] !== user.id.toString())) {
        return forbidMediaWrite(res);
      }

      if (type === MediaUse.POST && !ownsPostPath(user.uuid, host, path)) {
        return forbidMediaWrite(res);
      }

      // Older onboarding and settings clients send a relation connect by authId.
      for (const key of Object.keys(extra)) {
        const value = extra[key];
        if (key !== userRelation || value?.connect?.authId !== req.authId ||
          Object.keys(value).length !== 1 || Object.keys(value.connect).length !== 1) {
          return forbidMediaWrite(res);
        }
      }
      relationId = user.id;
    }

    if (!Object.values(StorageLocation).includes(host) ||
      typeof path !== 'string' || !path || typeof fileExtension !== 'string') {
      res.status(400).json({ code: 'invalid', message: 'Invalid media details.' });
      return;
    }

    const data = { type, host, path, fileExtension };
    const media = req.method === 'PUT'
      ? await upsertMedia(type, relationId, data)
      : await createMedia(relation ? { ...data, [relation]: { connect: { id: relationId } } } : data);
    sendJson(res, media);
  } catch (error) {
    sendWriteError(res, error, `${req.method} /api/media`, CONFLICTS);
  }
}

handler.use(requireAuthMiddleware).post(saveMedia).put(saveMedia);

export default handler;
