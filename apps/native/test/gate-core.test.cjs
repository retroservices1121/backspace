// Native Gate client tests. Runs against the CommonJS build of
// src/lib/gate-core.ts (see tsconfig.test.json) with a mocked fetch.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createGateClient } = require('../dist/test-build/lib/gate-core.js');

const BASES = {
  prediction: 'https://gate.test/api/v4/prediction',
  event_contracts: 'https://gate.test/api/v4/event_contracts',
};

// A market whose only displayable question is the title on its event record.
const TITLELESS = {
  market_id: 'm1',
  event_id: 'e1',
  outcomes: [{ outcome: 'Yes', token_id: 'y1' }, { outcome: 'No', token_id: 'n1' }],
};

// Event records served only by GET /events/{event_id}. `e-closed` is a
// closed parent event, which the active/closed-filtered discovery list omits.
const EVENTS = {
  e1: { event_id: 'e1', title: { en: 'Event-only title' }, active: true, closed: false },
  'e-closed': { event_id: 'e-closed', title: 'Closed event title', active: false, closed: true },
};
const CLOSED_TITLELESS = { ...TITLELESS, market_id: 'm-closed', event_id: 'e-closed' };

function mockGate(product, { markets = [TITLELESS] } = {}) {
  const calls = [];
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  const fetchImpl = async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    assert.ok(input.startsWith(BASES[product]), `request went to ${product} base: ${input}`);
    const path = url.pathname.slice(new URL(BASES[product]).pathname.length);
    if (path === '/markets') return json({ items: markets, next_cursor: null });
    const detail = /^\/markets\/([^/]+)$/.exec(path);
    const market = detail && markets.find((row) => row.market_id === decodeURIComponent(detail[1]));
    if (market) return json(market);
    if (path === '/events') return json({ items: Object.values(EVENTS).filter((event) => event.active), next_cursor: null });
    const event = /^\/events\/([^/]+)$/.exec(path);
    if (event && EVENTS[decodeURIComponent(event[1])]) {
      assert.equal(url.search, '', 'event-title lookup must not carry active/closed filters');
      return json(EVENTS[decodeURIComponent(event[1])]);
    }
    if (path === '/tokens/prices') return json({ items: [{ token_id: 'y1', price: '0.4' }] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { client: createGateClient(fetchImpl, BASES), calls };
}

for (const product of ['prediction', 'event_contracts']) {
  test(`${product}: list keeps a market titled only by its event`, async () => {
    const { client, calls } = mockGate(product);
    const markets = await client.listMarkets(10, product);
    assert.equal(markets.length, 1);
    assert.equal(markets[0].question, 'Event-only title');
    assert.equal(markets[0].eventTitle, 'Event-only title');
    assert.equal(markets[0].product, product);
    assert.deepEqual(markets[0].outcomes.map((o) => o.price), [0.4, 0.6]);
    assert.ok(calls.some((path) => path.endsWith('/events/e1')));
  });

  test(`${product}: detail opens a market titled only by its event`, async () => {
    const { client } = mockGate(product);
    const market = await client.getMarket('m1', product);
    assert.equal(market.id, 'm1');
    assert.equal(market.question, 'Event-only title');
    assert.equal(market.eventTitle, 'Event-only title');
    assert.equal(market.product, product);
  });

  test(`${product}: a market titled only by a closed event still lists and opens`, async () => {
    const { client, calls } = mockGate(product, { markets: [CLOSED_TITLELESS] });
    const listed = await client.listMarkets(10, product);
    assert.deepEqual(listed.map((m) => [m.id, m.question, m.product]), [['m-closed', 'Closed event title', product]]);
    calls.length = 0;
    const market = await client.getMarket('m-closed', product);
    assert.equal(market.id, 'm-closed');
    assert.equal(market.question, 'Closed event title');
    assert.equal(market.eventTitle, 'Closed event title');
    assert.equal(market.product, product);
    assert.ok(calls.some((path) => path.endsWith('/events/e-closed')));
    assert.ok(!calls.some((path) => path.endsWith('/events')), 'detail does not page the active event catalog');
  });
}

test('question order: question, then title, then event title', async () => {
  const core = require('../dist/test-build/lib/gate-core.js');
  const titles = new Map([['e1', 'Fetched']]);
  const base = { market_id: 'm', event_id: 'e1', outcomes: [{ outcome: 'Yes', token_id: 'y' }] };
  assert.equal(core.normalizeMarket({ ...base, question: 'Q', title: 'T', event_title: 'E' }, titles, new Map(), 'prediction').question, 'Q');
  assert.equal(core.normalizeMarket({ ...base, title: 'T', event_title: 'E' }, titles, new Map(), 'prediction').question, 'T');
  assert.equal(core.normalizeMarket({ ...base, event_title: 'E' }, titles, new Map(), 'prediction').question, 'E');
  assert.equal(core.normalizeMarket(base, titles, new Map(), 'prediction').question, 'Fetched');
  assert.equal(core.normalizeMarket(base, new Map(), new Map(), 'prediction'), null);
});

test('a failed event lookup does not drop titled markets', async () => {
  const fetchImpl = async (input) => {
    const path = new URL(input).pathname;
    if (path.includes('/events')) return { ok: false, status: 500, json: async () => ({}) };
    if (path.endsWith('/markets/m2')) return { ok: true, status: 200, json: async () => ({ ...TITLELESS, market_id: 'm2', question: 'Own question' }) };
    return { ok: true, status: 200, json: async () => ({ items: [] }) };
  };
  const market = await createGateClient(fetchImpl, BASES).getMarket('m2', 'prediction');
  assert.equal(market.question, 'Own question');
  assert.equal(market.eventTitle, null);
});

test('sortMarkets mirrors web /api/markets sorts', () => {
  const { sortMarkets } = require('../dist/test-build/lib/gate-core.js');
  const m = (id, volume, volume24h, closesAt) => ({ id, volume, volume24h, closesAt: closesAt ? new Date(closesAt) : null });
  const rows = [m('a', 10, 1, '2027-03-01'), m('b', 30, 5, null), m('c', 20, 9, '2027-01-01'), m('d', 30, 5, '2027-02-01')];
  const ids = (list) => list.map((row) => row.id).join('');
  assert.equal(ids(sortMarkets(rows, 'trending')), 'cbda');
  assert.equal(ids(sortMarkets(rows, 'volume')), 'bdca');
  assert.equal(ids(sortMarkets(rows, 'volume_asc')), 'acbd');
  assert.equal(ids(sortMarkets(rows, 'closing')), 'cdab');
  assert.equal(ids(rows), 'abcd');
});

test('sortGroups orders events by summed volume or earliest close; leadMarket picks top 24h volume', () => {
  const { sortGroups, leadMarket } = require('../dist/test-build/lib/gate-core.js');
  const m = (id, volume, volume24h, closesAt) => ({ id, volume, volume24h, closesAt: closesAt ? new Date(closesAt) : null });
  const g = (id, markets) => ({ id, title: id, category: 'x', imageUrl: null, markets, volume24h: markets.reduce((s, x) => s + x.volume24h, 0) });
  const groups = [g('one', [m('1', 5, 1, '2027-05-01'), m('2', 5, 1, '2027-01-02')]), g('two', [m('3', 50, 3, '2027-02-01')]), g('three', [m('4', 1, 0, null)])];
  const ids = (list) => list.map((row) => row.id).join(',');
  assert.equal(ids(sortGroups(groups, 'trending')), 'two,one,three');
  assert.equal(ids(sortGroups(groups, 'volume')), 'two,one,three');
  assert.equal(ids(sortGroups(groups, 'volume_asc')), 'three,one,two');
  assert.equal(ids(sortGroups(groups, 'closing')), 'one,two,three');
  assert.equal(leadMarket(g('x', [m('p', 0, 1), m('q', 0, 4), m('r', 0, 4)])).id, 'q');
});

test('searchCatalog matches question or event title from two characters, capped', () => {
  const { searchCatalog } = require('../dist/test-build/lib/gate-core.js');
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: String(i), question: `Will BTC hit ${i}?`, eventTitle: i === 0 ? 'Crypto week' : null }));
  assert.equal(searchCatalog(rows, 'b').length, 0);
  assert.equal(searchCatalog(rows, 'btc').length, 8);
  assert.equal(searchCatalog(rows, 'btc', 3).length, 3);
  assert.deepEqual(searchCatalog(rows, ' CRYPTO ').map((r) => r.id), ['0']);
});

test('closingIn formats like web MarketPicker', () => {
  const { closingIn } = require('../dist/test-build/lib/gate-core.js');
  const now = new Date('2026-12-16T00:00:00Z');
  assert.equal(closingIn(null, now), null);
  assert.equal(closingIn(new Date('2026-12-15T00:00:00Z'), now), 'closed');
  assert.equal(closingIn(new Date('2026-12-16T05:30:00Z'), now), '5h');
  assert.equal(closingIn(new Date('2026-12-19T01:00:00Z'), now), '3d');
});

test('getMarketAnyProduct falls back to Event Contracts and reports the product', async () => {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname === '/api/v4/event_contracts/markets/ec1') {
      return { ok: true, status: 200, json: async () => ({ ...TITLELESS, market_id: 'ec1', question: 'EC question' }) };
    }
    if (url.pathname.endsWith('/tokens/prices')) return { ok: true, status: 200, json: async () => ({ items: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const client = createGateClient(fetchImpl, BASES);
  const market = await client.getMarketAnyProduct('ec1');
  assert.equal(market.id, 'ec1');
  assert.equal(market.product, 'event_contracts');
  assert.ok(calls[0].startsWith('/api/v4/prediction/markets/ec1'), 'tries Prediction first');

  const { client: prediction } = mockGate('prediction');
  assert.equal((await prediction.getMarketAnyProduct('m1')).product, 'prediction');
});
