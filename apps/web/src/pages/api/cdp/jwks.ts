import { cdpJwks, readCdpJwtConfig } from '@backspace/markets/server';
import createHandler from '@src/lib/nextconnect';

export default createHandler().get((_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    return res.json(cdpJwks(readCdpJwtConfig()));
  } catch {
    return res.status(503).json({ keys: [] });
  }
});
