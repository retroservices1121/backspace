import { CdpJwtNotConfiguredError, readCdpJwtConfig, signCdpJwt } from '@backspace/markets/server';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export default createHandler().use(requireAuthMiddleware).get(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const config = readCdpJwtConfig();
    const user = await prisma.user.findUnique({ where: { authId: req.authId }, select: { uuid: true } });
    if (!user) return res.status(404).json({ error: 'Finish setting up your Backspace account first.' });
    return res.json(signCdpJwt(config, user.uuid));
  } catch (error) {
    if (error instanceof CdpJwtNotConfiguredError) {
      return res.status(503).json({ code: error.code, error: error.message });
    }
    throw error;
  }
});
