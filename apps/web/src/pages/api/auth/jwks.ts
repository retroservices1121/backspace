// GET /api/auth/jwks — public keys for Backspace access tokens (ES256).
// apps/admin verifies admin sessions against this.

import { loadSigningKey, publicJwks } from '@backspace/auth';
import createHandler from '@src/lib/nextconnect';

export default createHandler({ logRequestBody: false }).get((_req, res) => {
  try {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(publicJwks(loadSigningKey()));
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ keys: [] });
  }
});
