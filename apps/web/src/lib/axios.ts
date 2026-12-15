// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { type TokenSession, tokenSession } from '@backspace/shared';
import axios, { AxiosRequestConfig } from 'axios';

import { currentAccessToken, getAccessToken, refreshAfterUnauthorized } from './auth/client';

type RetryConfig = AxiosRequestConfig & { _bsRetried?: boolean; _bsOrigin?: TokenSession };

/**
 * Axios instance for /api. Adds the Backspace access token (refreshed first
 * when it is about to expire) and retries once after a 401 with a freshly
 * rotated token. Pass `token` to force a specific bearer.
 */
const instance = (token?: string | null) => {
  const client = axios.create({
    baseURL: '/api',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...(token ?? currentAccessToken() ? { 'Authorization': `Bearer ${token ?? currentAccessToken()}` } : {}),
    },
    timeout: 30000,
  });

  if (typeof window !== 'undefined' && token === undefined) {
    client.interceptors.request.use(async (config) => {
      const request = config as RetryConfig;
      if (request._bsRetried) return config; // Keep the bearer checked by the response interceptor.
      const fresh = await getAccessToken();
      request._bsOrigin = tokenSession(fresh);
      config.headers = { ...(config.headers ?? {}) };
      if (fresh) config.headers.Authorization = `Bearer ${fresh}`;
      else delete config.headers.Authorization;
      return config;
    });
    client.interceptors.response.use(undefined, async (error) => {
      const config = error?.config as RetryConfig | undefined;
      if (error?.response?.status !== 401 || !config || config._bsRetried || !config._bsOrigin) throw error;
      const fresh = await refreshAfterUnauthorized(config._bsOrigin);
      if (!fresh) throw error;
      config._bsRetried = true;
      config.headers = { ...(config.headers ?? {}), Authorization: `Bearer ${fresh}` };
      return client.request(config);
    });
  }

  return client;
};

export default instance;
