// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History
//
// The access token is no longer stored in a JavaScript cookie: it lives in
// memory (lib/auth/client.ts) and the refresh token in an httpOnly cookie.
// This only removes the cookie older builds wrote.

import cookie from 'js-cookie';

export const legacyAuthTokenName = 'firebaseToken';

export const removeLegacyAuthCookie = () => {
  cookie.remove(legacyAuthTokenName);
};
