// GET lists stored wallets. Keep the old sync POST read-only for older
// clients. A client-supplied address is not proof of wallet ownership.
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import HttpStatus from 'http-status-codes';
import { sendJson } from '@src/lib/sendJson';

const handler = createHandler({ logRequestBody: false });
handler.use(requireAuthMiddleware);

handler.use(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  const user = await prisma.user.findUnique({
    where: { authId: req.authId },
    select: { id: true },
  });
  if (!user) return res.status(HttpStatus.NOT_FOUND).end('user not found');

  const wallets = await prisma.wallet.findMany({
    where: { userId: user.id },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    // Safe, display-only fields. id is a BigInt, so serialize through sendJson.
    select: {
      id: true,
      uuid: true,
      chain: true,
      address: true,
      isPrimary: true,
      custodial: true,
      source: true,
      verifiedAt: true,
      createdAt: true,
    },
  });
  sendJson(res.status(200), wallets);
});

export default handler;
