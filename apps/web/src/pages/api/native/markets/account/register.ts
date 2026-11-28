import { completeRegistration, mapGateError } from '@backspace/markets/server';
import { gateAccountDeps, gateDeviceType, sendGateAccountError } from '@src/lib/gate/brokerAccount';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export default createHandler({ logRequestBody: false }).use(requireAuthMiddleware).post(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const result = await completeRegistration({ ...gateAccountDeps, deviceType: gateDeviceType(req.headers) }, req.authId, req.body ?? {});
    return res.json({ registered: result.active, address: result.address });
  } catch (error) {
    sendGateAccountError(res, mapGateError(error, 'register'));
    return undefined;
  }
});
