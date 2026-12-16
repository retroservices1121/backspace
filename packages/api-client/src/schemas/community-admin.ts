import { z } from 'zod';
import { idSchema } from './user';

export const savedCommunitySchema = z.object({ id: idSchema }).loose();
export interface CommunityChanges {
  name?: string;
  description?: string;
  allowJoin?: boolean;
}
export interface RoomSettings {
  name: string;
  description: string;
  type?: string;
  readPermission: string;
  writePermission: string;
}
