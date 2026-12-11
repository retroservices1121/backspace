// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { createMedia, upsertMedia } from '@src/api2/media';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { ConflictCodes, sendWriteError } from '@src/lib/prismaWriteError';
import { CreateMediaBody } from '@src/types/requests/media';

// 409 when the owner already has a Media row of this kind (e.g. an avatar).
const MEDIA_EXISTS = { code: 'media_exists', message: 'That media already exists.' };
const CONFLICTS: ConflictCodes = { default: MEDIA_EXISTS };

const handler = createHandler();

handler
  .use(requireAuthMiddleware) // must be signed in
  .post(async (req, res) => {
    const { 
      body,
    } = req;
    const bodyTyped = body as CreateMediaBody;
    // Answers 200 with the saved row only when the write committed; a failed write gets an error status.
    try {
      const media = await createMedia(bodyTyped);
      res.json(media);
    } catch (error) {
      sendWriteError(res, error, 'POST /api/media', CONFLICTS);
    }
  })
  .put(async (req, res) => {
    const { 
      query: { relationId }, //Todo i don't love this
      body,
    } = req;
    const bodyTyped = body as CreateMediaBody;
    const media = await upsertMedia(bodyTyped.type, BigInt(relationId as string), bodyTyped);
    res.json(media);
  });

export default handler;