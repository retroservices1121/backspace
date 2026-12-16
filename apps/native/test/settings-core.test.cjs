// Settings helpers tests. Runs against the CommonJS build of src/features/settings/settings-core.ts
// (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  addressKey, PRIVACY_URL, SUPPORT_EMAIL, TERMS_URL, accountDeletionMailto, chainLabel, displayWallets, shortAddress, versionLabel,
} = require('../dist/test-build/features/settings/settings-core.js');

test('legal links and support address match the web constants', () => {
  assert.equal(TERMS_URL, 'https://www.backspacethat.com/terms-conditions');
  assert.equal(PRIVACY_URL, 'https://www.backspacethat.com/privacy');
  assert.equal(SUPPORT_EMAIL, 'support@backspacethat.com');
});

test('account deletion mailto mirrors web subject and body', () => {
  assert.equal(accountDeletionMailto('42'), 'mailto:support@backspacethat.com?subject=Account%20removal&body=Account%20id%3A%2042');
  assert.equal(accountDeletionMailto(null), 'mailto:support@backspacethat.com?subject=Account%20removal&body=Account%20id%3A%20');
});

test('shortAddress keeps short values and elides long ones', () => {
  assert.equal(shortAddress('0xabc'), '0xabc');
  assert.equal(shortAddress('0x1234567890abcdef1234567890abcdef12345678'), '0x1234…5678');
  assert.equal(shortAddress('  0x1234567890abcdef  ', 4, 2), '0x12…ef');
});

test('chainLabel', () => {
  assert.equal(chainLabel('base'), 'Base');
  assert.equal(chainLabel('EVM'), 'EVM');
  assert.equal(chainLabel('zora'), 'Zora');
  assert.equal(chainLabel(' '), 'Wallet');
});

test('displayWallets orders primary, then embedded, then others and removes duplicates', () => {
  const rows = displayWallets([
    { uuid: 'a', chain: 'evm', address: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', custodial: false },
    { uuid: 'b', chain: 'evm', address: '0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', custodial: true },
    { uuid: 'c', chain: 'evm', address: '0xcccccccccccccccccccccccccccccccccccccccc', custodial: false },
    { uuid: 'd', chain: 'EVM', address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', custodial: false },
    { uuid: 'e', chain: 'evm', address: '   ' },
  ], '0xCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC');
  assert.deepEqual(rows.map((r) => r.key), ['c', 'b', 'a']);
  assert.equal(rows[0].primary, true);
  assert.equal(rows[1].embedded, true);
});

test('displayWallets falls back to isPrimary without a primary address', () => {
  const rows = displayWallets([
    { uuid: 'a', chain: 'evm', address: '0x1' },
    { uuid: 'b', chain: 'evm', address: '0x2', isPrimary: true },
  ], null);
  assert.deepEqual(rows.map((r) => [r.key, r.primary]), [['b', true], ['a', false]]);
});

test('versionLabel', () => {
  assert.equal(versionLabel('1.0.0', '42'), '1.0.0 (42)');
  assert.equal(versionLabel('1.0.0', '1.0.0'), '1.0.0');
  assert.equal(versionLabel('1.0.0', null), '1.0.0');
  assert.equal(versionLabel(null, '7'), 'Build 7');
  assert.equal(versionLabel(undefined, undefined), 'Unknown');
});

test('displayWallets adds the registered trading wallet when no stored wallet has it', () => {
  const rows = displayWallets([], null, '0xAbC0000000000000000000000000000000000001');
  assert.deepEqual(rows, [{ key: 'trading:0xabc0000000000000000000000000000000000001', chain: 'evm', address: '0xAbC0000000000000000000000000000000000001', embedded: true, primary: false }]);
});

test('displayWallets deduplicates the trading wallet against stored wallets (case-insensitive)', () => {
  const rows = displayWallets(
    [{ uuid: 'w1', chain: 'base', address: '0xabc0000000000000000000000000000000000001', custodial: false }, { uuid: 'w2', chain: 'solana', address: 'Sol111' }],
    '0xABC0000000000000000000000000000000000001',
    '0xABC0000000000000000000000000000000000001',
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].key, 'w1');
  assert.equal(rows[0].embedded, true);
  assert.equal(rows[0].primary, true);
});

test('displayWallets marks the added trading wallet primary when it matches the primary address', () => {
  const rows = displayWallets([{ uuid: 'w2', chain: 'solana', address: 'Sol111' }], '0xdddddddddddddddddddddddddddddddddddddddf', '0xDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDF');
  assert.equal(rows[0].address, '0xDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDF');
  assert.equal(rows[0].primary, true);
  assert.equal(rows[1].key, 'w2');
});

test('addressKey lowercases only EVM hex addresses', () => {
  assert.equal(addressKey(' 0xAbC0000000000000000000000000000000000001 '), '0xabc0000000000000000000000000000000000001');
  assert.equal(addressKey('So1AnaBase58Addr'), 'So1AnaBase58Addr');
  assert.equal(addressKey('0xABC'), '0xABC');
});

test('displayWallets keeps case-distinct non-EVM addresses as separate rows', () => {
  const rows = displayWallets([
    { uuid: 's1', chain: 'solana', address: 'AbcDef111' },
    { uuid: 's2', chain: 'solana', address: 'abcdef111' },
  ], null);
  assert.deepEqual(rows.map((r) => r.key), ['s1', 's2']);
});
