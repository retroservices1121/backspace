// The SDK exposes types via package exports and pulls in TypeScript 5 syntax.
// Keep this declaration to the web adapter's calls until web upgrades its compiler.
// Runtime imports still use the SDK's browser export.
declare module '@coinbase/cdp-core' {
  type Hex = `0x${string}`;

  export function initialize(config: {
    projectId: string;
    ethereum: { createOnLogin: 'eoa' };
    customAuth: { getJwt: () => Promise<string> };
  }): Promise<void>;

  export function authenticateWithJWT(): Promise<{
    user: { evmAccountObjects?: { address: Hex }[] };
  }>;

  export function signEvmMessage(input: { evmAccount: Hex; message: string }): Promise<{ signature: Hex }>;

  export function signEvmTypedData(input: {
    evmAccount: Hex;
    typedData: {
      domain: { name?: string; version?: string; chainId?: number; salt?: Hex; verifyingContract?: Hex };
      types: Record<string, unknown>;
      primaryType: string;
      message: Record<string, unknown>;
    };
  }): Promise<{ signature: Hex }>;

  export function signOut(): Promise<void>;

  export function sendEvmTransaction(input: {
    evmAccount: Hex;
    network: 'base' | 'arbitrum' | 'ethereum';
    transaction: { type: 'eip1559'; chainId: number; to: Hex; data: Hex; value: bigint };
    idempotencyKey: string;
  }): Promise<{ transactionHash: Hex }>;
}
