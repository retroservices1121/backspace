// EVM helpers for Gate wallet registration and withdrawals.
//
// Server-side verification only: nothing here ever holds or derives a user
// private key. Registration signatures are produced by the user's own CDP
// embedded wallet on the client; the server only recovers the signer from
// the signature to check it matches the address the client claims.
//
// Uses @noble/curves + @noble/hashes (audited, dependency-free, CommonJS
// compatible). Keep TypeScript 4.6 compatible: apps/web compiles this file.

import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x([0-9a-fA-F]{2})*$/;

/** Lowercased 0x address, or null when the input is not a 20-byte hex address. */
export function normalizeEvmAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  return ADDRESS.test(value) ? value.toLowerCase() : null;
}

export function isEvmAddress(raw: unknown): raw is string {
  return normalizeEvmAddress(raw) !== null;
}

export function hexToBytes(hex: string): Uint8Array {
  if (!HEX.test(hex)) throw new Error('Expected 0x-prefixed, even-length hex.');
  const body = hex.slice(2);
  const out = new Uint8Array(body.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(body.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '0x';
  for (let i = 0; i < bytes.length; i += 1) out += (bytes[i] as number).toString(16).padStart(2, '0');
  return out;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

export function keccak256(bytes: Uint8Array): Uint8Array {
  return keccak_256(bytes);
}

/**
 * EIP-191 version 0x45 (`personal_sign`) digest:
 * keccak256("\x19Ethereum Signed Message:\n" + byteLength + message).
 * Gate's registration message is signed as its UTF-8 bytes.
 */
export function hashPersonalMessage(message: string): Uint8Array {
  const body = utf8(message);
  return keccak256(concat(utf8(`\x19Ethereum Signed Message:\n${body.length}`), body));
}

/** Address of an uncompressed (65-byte, 0x04-prefixed) secp256k1 public key. */
export function addressFromPublicKey(publicKey: Uint8Array): string {
  if (publicKey.length !== 65 || publicKey[0] !== 4) throw new Error('Expected an uncompressed secp256k1 public key.');
  return bytesToHex(keccak256(publicKey.subarray(1)).subarray(12));
}

export type SplitSignature = { r: string; s: string; v: 27 | 28 };

/**
 * Split a 65-byte `r || s || v` signature. Accepts v as 27/28 or 0/1 and
 * always returns 27/28 (what Gate's withdraw/submit documents).
 * Returns null for anything malformed.
 */
export function splitSignature(signature: unknown): SplitSignature | null {
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature.trim())) return null;
  const hex = signature.trim().toLowerCase();
  const vByte = parseInt(hex.slice(130, 132), 16);
  const v = vByte === 0 || vByte === 27 ? 27 : vByte === 1 || vByte === 28 ? 28 : null;
  if (v === null) return null;
  return { r: `0x${hex.slice(2, 66)}`, s: `0x${hex.slice(66, 130)}`, v };
}

/** Recover the signer address (lowercase) from a digest and 65-byte signature, or null. */
export function recoverAddressFromDigest(digest: Uint8Array, signature: unknown): string | null {
  const parts = splitSignature(signature);
  if (!parts || digest.length !== 32) return null;
  try {
    const compact = `${parts.r.slice(2)}${parts.s.slice(2)}`;
    const point = secp256k1.Signature.fromCompact(compact).addRecoveryBit(parts.v - 27).recoverPublicKey(digest);
    return addressFromPublicKey(point.toRawBytes(false));
  } catch {
    return null;
  }
}

/** Signer of an EIP-191 `personal_sign` signature over `message`, or null. */
export function recoverPersonalSignAddress(message: string, signature: unknown): string | null {
  if (typeof message !== 'string' || !message) return null;
  return recoverAddressFromDigest(hashPersonalMessage(message), signature);
}

/** True only when the signature recovers to `address` (case-insensitive). */
export function verifyPersonalSign(message: string, signature: unknown, address: string): boolean {
  const expected = normalizeEvmAddress(address);
  const recovered = recoverPersonalSignAddress(message, signature);
  return Boolean(expected && recovered && expected === recovered);
}

/**
 * Decode Gate's withdraw/sign_data `data` (UTF-8 hex of the EIP-712
 * TypedData JSON) into an object. Throws on anything that is not a
 * TypedData-shaped JSON document. This is signing input, never onchain
 * calldata.
 */
export type Eip712TypedData = {
  domain: Record<string, unknown>;
  types: Record<string, Array<{ name: string; type: string }>>;
  primaryType: string;
  message: Record<string, unknown>;
};

export function decodeTypedDataHex(hex: unknown): Eip712TypedData {
  if (typeof hex !== 'string' || !HEX.test(hex) || hex.length < 4) throw new Error('Withdrawal signing data is not hex.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(hexToBytes(hex)));
  } catch {
    throw new Error('Withdrawal signing data is not UTF-8 JSON.');
  }
  const value = parsed as Partial<Eip712TypedData> | null;
  if (!value || typeof value !== 'object'
    || !value.domain || typeof value.domain !== 'object'
    || !value.types || typeof value.types !== 'object'
    || typeof value.primaryType !== 'string' || !value.primaryType
    || !value.message || typeof value.message !== 'object'
    || !Array.isArray((value.types as Record<string, unknown>)[value.primaryType])) {
    throw new Error('Withdrawal signing data is not EIP-712 TypedData.');
  }
  return value as Eip712TypedData;
}

// ---------------------------------------------------------------------------
// ERC-20 calldata (deposit approval). Built server-side so clients only
// forward prepared transactions to the user's own wallet for signing.
// ---------------------------------------------------------------------------

function word(hexBody: string): string {
  if (hexBody.length > 64) throw new Error('Value does not fit in 32 bytes.');
  return hexBody.padStart(64, '0');
}

/** `approve(spender, amount)` calldata. */
export function erc20ApproveCalldata(spender: string, amount: bigint): string {
  const to = normalizeEvmAddress(spender);
  if (!to) throw new Error('Invalid spender address.');
  if (amount < BigInt(0)) throw new Error('Negative amount.');
  return `0x095ea7b3${word(to.slice(2))}${word(amount.toString(16))}`;
}

/** `allowance(owner, spender)` calldata for an eth_call. */
export function erc20AllowanceCalldata(owner: string, spender: string): string {
  const a = normalizeEvmAddress(owner);
  const b = normalizeEvmAddress(spender);
  if (!a || !b) throw new Error('Invalid address.');
  return `0xdd62ed3e${word(a.slice(2))}${word(b.slice(2))}`;
}

// ---------------------------------------------------------------------------
// EIP-712 digest (eth_signTypedData_v4). Used to bind a withdrawal signature
// to the exact TypedData the server validated, and to recover its signer.
// ---------------------------------------------------------------------------

const DOMAIN_FIELDS: Array<{ name: string; type: string }> = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
  { name: 'salt', type: 'bytes32' },
];

type Eip712Types = Record<string, Array<{ name: string; type: string }>>;

function baseTypeName(type: string): string {
  const bracket = type.indexOf('[');
  return bracket === -1 ? type : type.slice(0, bracket);
}

function typeDependencies(primary: string, types: Eip712Types, found: Set<string> = new Set()): Set<string> {
  if (found.has(primary) || !types[primary]) return found;
  found.add(primary);
  for (const field of types[primary]!) typeDependencies(baseTypeName(field.type), types, found);
  return found;
}

/** `Primary(type name,...)Dep(...)` with dependencies sorted by name. */
export function encodeEip712Type(primary: string, types: Eip712Types): string {
  const deps = [...typeDependencies(primary, types)].filter((name) => name !== primary).sort();
  return [primary, ...deps]
    .map((name) => `${name}(${types[name]!.map((field) => `${field.type} ${field.name}`).join(',')})`)
    .join('');
}

function toBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?(?:\d+|0x[0-9a-fA-F]+)$/.test(value.trim())) {
    const text = value.trim();
    return text.startsWith('-') ? -BigInt(text.slice(1)) : BigInt(text);
  }
  throw new Error('EIP-712 integer value is malformed.');
}

function uintWord(value: bigint): Uint8Array {
  return hexToBytes(`0x${value.toString(16).padStart(64, '0')}`);
}

function encodeEip712Value(type: string, value: unknown, types: Eip712Types): Uint8Array {
  const array = /^(.*)\[(\d*)\]$/.exec(type);
  if (array) {
    if (!Array.isArray(value)) throw new Error('EIP-712 array value is malformed.');
    if (array[2] && Number(array[2]) !== value.length) throw new Error('EIP-712 fixed array length mismatch.');
    return keccak256(concat(...value.map((item) => encodeEip712Value(array[1]!, item, types))));
  }
  if (types[type]) return hashEip712Struct(type, value, types);
  if (type === 'string') {
    if (typeof value !== 'string') throw new Error('EIP-712 string value is malformed.');
    return keccak256(utf8(value));
  }
  if (type === 'bytes') {
    if (typeof value !== 'string') throw new Error('EIP-712 bytes value is malformed.');
    return keccak256(hexToBytes(value));
  }
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw new Error('EIP-712 bool value is malformed.');
    return uintWord(value ? BigInt(1) : BigInt(0));
  }
  if (type === 'address') {
    const address = normalizeEvmAddress(value);
    if (!address) throw new Error('EIP-712 address value is malformed.');
    return hexToBytes(`0x${address.slice(2).padStart(64, '0')}`);
  }
  const fixedBytes = /^bytes(\d+)$/.exec(type);
  if (fixedBytes) {
    const size = Number(fixedBytes[1]);
    if (size < 1 || size > 32 || typeof value !== 'string') throw new Error('EIP-712 bytesN value is malformed.');
    const bytes = hexToBytes(value);
    if (bytes.length !== size) throw new Error('EIP-712 bytesN length mismatch.');
    const out = new Uint8Array(32);
    out.set(bytes);
    return out;
  }
  const integer = /^(u?)int(\d*)$/.exec(type);
  if (integer) {
    const bits = integer[2] ? Number(integer[2]) : 256;
    if (bits < 8 || bits > 256 || bits % 8 !== 0) throw new Error('EIP-712 integer type is invalid.');
    const n = toBigInt(value);
    const one = BigInt(1);
    if (integer[1] === 'u') {
      if (n < BigInt(0) || n >= (one << BigInt(bits))) throw new Error('EIP-712 uint out of range.');
      return uintWord(n);
    }
    const limit = one << BigInt(bits - 1);
    if (n < -limit || n >= limit) throw new Error('EIP-712 int out of range.');
    return uintWord(n < BigInt(0) ? (one << BigInt(256)) + n : n);
  }
  throw new Error('Unsupported EIP-712 type.');
}

function hashEip712Struct(primary: string, value: unknown, types: Eip712Types): Uint8Array {
  const fields = types[primary];
  if (!fields || !value || typeof value !== 'object') throw new Error('EIP-712 struct value is malformed.');
  const record = value as Record<string, unknown>;
  const parts: Uint8Array[] = [keccak256(utf8(encodeEip712Type(primary, types)))];
  for (const field of fields) parts.push(encodeEip712Value(field.type, record[field.name], types));
  return keccak256(concat(...parts));
}

/**
 * EIP-712 signing digest: keccak256(0x1901 || domainSeparator || hashStruct(message)).
 * When `types.EIP712Domain` is absent, the domain type is derived from the
 * domain keys present, in the standard order (as wallets and viem do).
 * Throws for malformed or unsupported data.
 */
export function hashTypedData(data: Eip712TypedData): Uint8Array {
  const types: Eip712Types = { ...data.types };
  if (!types.EIP712Domain) {
    types.EIP712Domain = DOMAIN_FIELDS.filter((field) => data.domain[field.name] !== undefined);
  }
  const domainSeparator = hashEip712Struct('EIP712Domain', data.domain, types);
  if (data.primaryType === 'EIP712Domain') return keccak256(concat(Uint8Array.of(0x19, 0x01), domainSeparator));
  return keccak256(concat(Uint8Array.of(0x19, 0x01), domainSeparator, hashEip712Struct(data.primaryType, data.message, types)));
}

/** Signer of an EIP-712 signature over `data`, or null. */
export function recoverTypedDataAddress(data: Eip712TypedData, signature: unknown): string | null {
  try {
    return recoverAddressFromDigest(hashTypedData(data), signature);
  } catch {
    return null;
  }
}
