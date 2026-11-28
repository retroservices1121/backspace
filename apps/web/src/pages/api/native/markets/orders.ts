import { type PlaceOrderAccept, mapGateError, parseAccountProduct, parseGateOrder, summarizeOrderAccept } from '@backspace/markets/server';
import { gateAccountRequest, gateDeviceType, sendGateAccountError } from '@src/lib/gate/brokerAccount';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

const handler = createHandler();
handler.use(requireAuthMiddleware).post(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const input = req.body ?? {};
  const parsed = parseGateOrder(input);
  if ('error' in parsed) return res.status(400).json({ error: parsed.error });
  const product = parseAccountProduct(input.product ?? req.query.product);
  try {
    const result = await gateAccountRequest<PlaceOrderAccept>(req.authId, product, 'orders', {
      method: 'POST', body: parsed.order, deviceType: gateDeviceType(req.headers),
    });
    return res.status(200).json(summarizeOrderAccept(product, result, parsed.order));
  } catch (error) {
    sendGateAccountError(res, mapGateError(error));
    return undefined;
  }
});
export default handler;
