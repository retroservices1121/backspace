// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Author(s): See Git History
import { fetchBaseQuery } from '@reduxjs/toolkit/dist/query';

import { getAccessToken } from '@src/lib/auth/client';

// The Backspace access token comes from the in-memory session (refreshed
// first when it is about to expire).
export const baseQuery = fetchBaseQuery({
  baseUrl: '/api/',
  prepareHeaders: async (headers) => {
    const token = await getAccessToken();
    if (token) {
      headers.set('authorization', `Bearer ${token}`);
    }
    return headers;
  },
});
