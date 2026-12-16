import { z } from 'zod';
import { idSchema } from './user';

/**
 * A wallet row from GET /api/wallets (apps/web/src/pages/api/wallets/index.ts). Only the fields the app
 * displays are kept; anything else the server sends (e.g. userId) is dropped by the schema.
 */
export const walletSchema = z.object({
  id: idSchema.optional(),
  uuid: z.string(),
  chain: z.string(),
  address: z.string(),
  isPrimary: z.boolean().optional().default(false),
  /** Embedded (created for the user, e.g. Coinbase CDP) rather than externally connected. */
  custodial: z.boolean().optional().default(false),
  source: z.string().nullable().optional(),
  verifiedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
});

export const walletListSchema = z.array(walletSchema);

/** GET /api/users/me/primary-wallet: the caller's preferred trading wallet address, or null. */
export const primaryWalletSchema = z.object({ address: z.string().nullable() });

export type Wallet = z.infer<typeof walletSchema>;
export type PrimaryWallet = z.infer<typeof primaryWalletSchema>;
