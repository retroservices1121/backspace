import { gateAccountDeps } from '@src/lib/gate/brokerAccount';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export default createHandler().use(requireAuthMiddleware).get(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const account = await gateAccountDeps.store.findByAuthId(req.authId, 'evm');
  return res.json({
    configured: gateAccountDeps.configured(),
    registered: Boolean(account?.active && account.registeredAt),
    address: account?.address ?? null,
  });
});
