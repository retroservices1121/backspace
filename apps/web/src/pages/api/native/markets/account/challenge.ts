import { mapGateError, registrationChallenge } from '@backspace/markets/server';
import { gateAccountDeps, gateDeviceType, sendGateAccountError } from '@src/lib/gate/brokerAccount';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export default createHandler().use(requireAuthMiddleware).post(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const result = await registrationChallenge({ ...gateAccountDeps, deviceType: gateDeviceType(req.headers) }, req.authId, req.body?.address);
    return res.json(result);
  } catch (error) {
    sendGateAccountError(res, mapGateError(error, 'register'));
    return undefined;
  }
});
