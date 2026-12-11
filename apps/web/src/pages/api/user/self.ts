// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { hasDateOfBirth } from '@src/api2/private';
import { getMyUser } from '@src/api2/user';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    //AuthId is guaranteed based on middleware
    const myAuthId = req.authId;
    //Only allow fetching the requesting user's data
    const user = await getMyUser({ authId: myAuthId });
    // `hasDateOfBirth` lets clients (the native onboarding gate) tell whether
    // onboarding is finished without interpreting the dob column defaults.
    const profile = user ? { ...user, hasDateOfBirth: hasDateOfBirth(user.private) } : null;
    sendJson(res.status(200), profile);
  });

export default handler;
