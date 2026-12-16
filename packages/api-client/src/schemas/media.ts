import { z } from 'zod';

/** Largest avatar upload web accepts (apps/web/src/utils/constants.ts MAX_BYTES). */
export const MAX_AVATAR_BYTES = 10_000_000;

/** Storage host for every new upload (apps/web/src/lib/media.ts DEFAULT_HOST). */
export const MEDIA_HOST = 'R2';

/** Media uses POST /api/media/upload-url accepts (apps/web/src/pages/api/media/upload-url.ts). */
export type MediaUse = 'AVATAR' | 'BANNER' | 'POST' | 'COMMUNITY_AVATAR' | 'COMMUNITY_BANNER';

/** Largest post image native uploads (same 10 MB limit web uses for media). */
export const MAX_POST_MEDIA_BYTES = 10_000_000;

/** Body of POST /api/media/upload-url (apps/web/src/pages/api/media/upload-url.ts). */
export interface CreateUploadUrlBody {
  type: MediaUse;
  /** Owning entity id; for avatars and post media, the caller's User uuid. */
  id: string;
  /** Only its extension is used, to build the storage path. */
  fileName: string;
  /** Must match the Content-Type of the later PUT. */
  contentType: string;
}

/** Response of POST /api/media/upload-url. `uploadUrl` is a short-lived presigned R2 PUT URL. */
export const uploadUrlResponseSchema = z
  .object({
    uploadUrl: z.string().min(1),
    path: z.string().min(1),
    host: z.string().optional(),
    expiresIn: z.number().optional(),
  })
  .loose();

export type UploadUrlResponse = z.infer<typeof uploadUrlResponseSchema>;

/** Body of POST /api/media for an avatar, shaped like the web onboarding client (hooks/useOnboarding.ts). */
export interface CreateAvatarMediaBody {
  type: 'AVATAR';
  host: typeof MEDIA_HOST;
  path: string;
  fileExtension: string;
  avatarUser: { connect: { authId: string } };
}

/** Body of POST /api/media for a post attachment (web `usePost.createPost`): no relation, linked by `mediaId`. */
export interface CreatePostMediaBody {
  type: 'POST';
  host: typeof MEDIA_HOST;
  path: string;
  fileExtension: string;
}

/** POST /api/media answers the saved Media row; only its id is needed. */
export const createdMediaSchema = z.object({ id: z.union([z.string(), z.number()]).transform(String) }).loose();
