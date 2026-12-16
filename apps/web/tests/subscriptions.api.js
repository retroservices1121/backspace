jest.mock('../src/lib/ablyClient', () => ({ ablyClient: jest.fn() }));

test.each(['unsubscribe', 'replace'])('recovery stops after %s', async action => {
  jest.resetModules();
  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  const channel = {
    state: 'failed',
    unsubscribe: jest.fn(),
    attach: jest.fn().mockResolvedValue(undefined),
    subscribe: jest.fn().mockResolvedValue(undefined),
  };
  require('../src/lib/ablyClient').ablyClient.mockReturnValue({
    connection: { once: () => new Promise(() => {}) },
    channels: { get: () => channel },
    auth: { authorize: () => pending },
  });
  const { subscribe, unsubscribe } = require('../src/hooks/usePubSub').default();
  await subscribe('chat', jest.fn(), 'message');
  if (action === 'replace') {
    channel.state = 'attached';
    await subscribe('chat', jest.fn(), 'message');
  } else {
    await unsubscribe('chat', 'message');
  }
  resume();
  await new Promise(resolve => setImmediate(resolve));
  expect(channel.attach).not.toHaveBeenCalled();
  expect(channel.subscribe).toHaveBeenCalledTimes(action === 'replace' ? 1 : 0);
});
