import { isCdpJwtConfigured } from '@backspace/markets/server';
import { gateAccountDeps } from '@src/lib/gate/brokerAccount';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export default createHandler().use(requireAuthMiddleware).get(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const account = await gateAccountDeps.store.findByAuthId(req.authId, 'evm');
  const brokerConfigured = gateAccountDeps.configured();
  const walletAuthConfigured = isCdpJwtConfigured();
  return res.json({
    configured: brokerConfigured && walletAuthConfigured,
    brokerConfigured,
    walletAuthConfigured,
    registered: Boolean(account?.active && account.registeredAt),
    address: account?.registeredAt ? account.address : null,
  });
});
