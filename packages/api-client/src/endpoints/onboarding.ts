import type { ApiClient } from '../client';
import { ApiError, isApiError } from '../errors';
import { MAX_AVATAR_BYTES, MEDIA_HOST } from '../schemas/media';
import type { CreatePrivateBody, CreateUserBody, CreateUserStateBody, SimpleDate, UpdatePrivateBody, UpdateUserBody, UpdateUserStateBody } from '../schemas/onboarding';
import { selfResponseSchema, type User } from '../schemas/user';
import { createAvatarMedia, createDefaultAvatarMedia, createUploadUrl } from './media';

/**
 * POST /user: creates the Backspace User row. Server rejections surface as `ApiError` with the
 * server's `message`. A JSON `null` body means the row was not created.
 */
export async function createUser(client: ApiClient, body: CreateUserBody): Promise<User> {
  const user = await client.request('/user', { method: 'POST', body, schema: selfResponseSchema });
  if (!user) throw new ApiError(500, 'Your profile could not be created. Try again.', 'user_not_created');
  return user;
}

/**
 * Only a 2xx answer carrying the saved row counts as saved. The routes answer failed writes with an error
 * status (409 with a `code` for conflicts, 400 for invalid data, 500 otherwise); this guards the success path.
 */
function assertSavedRow(response: unknown, key: 'user' | 'result', message: string, code: string): void {
  const row = typeof response === 'object' && response !== null ? (response as Record<string, unknown>)[key] : undefined;
  if (typeof row !== 'object' || row === null) throw new ApiError(500, message, code);
}

/**
 * POST /private: the caller's private details (first/last name, date of birth; the server takes the email
 * from the verified Privy identity and ignores a sent one). A response
 * without a non-null `user` object is treated as a failure.
 */
export async function createPrivate(client: ApiClient, body: CreatePrivateBody): Promise<void> {
  const response: unknown = await client.request('/private', { method: 'POST', body });
  assertSavedRow(response, 'user', 'Your private details could not be saved.', 'private_not_created');
}

/** PATCH /private: updates the caller's existing private row (e.g. adds a missing date of birth). */
export async function updatePrivate(client: ApiClient, body: UpdatePrivateBody): Promise<void> {
  const response: unknown = await client.request('/private', { method: 'PATCH', body });
  assertSavedRow(response, 'user', 'Your private details could not be saved.', 'private_not_updated');
}

/** PATCH /user: updates the caller's username and/or display name. A JSON `null` body means nothing was saved. */
export async function updateUser(client: ApiClient, body: UpdateUserBody): Promise<User> {
  const user = await client.request('/user', { method: 'PATCH', body, schema: selfResponseSchema });
  if (!user) throw new ApiError(500, 'Your profile could not be saved. Try again.', 'user_not_updated');
  return user;
}

/** POST /userstate: creates the caller's UserState row. 409 `userstate_exists` when it already has one. */
export async function createUserState(client: ApiClient, body: CreateUserStateBody): Promise<void> {
  const response: unknown = await client.request('/userstate', { method: 'POST', body });
  assertSavedRow(response, 'result', 'Your account could not be finished.', 'userstate_not_created');
}

/** PATCH /userstate: updates the caller's existing UserState row. */
export async function updateUserState(client: ApiClient, body: UpdateUserStateBody): Promise<void> {
  const response: unknown = await client.request('/userstate', { method: 'PATCH', body });
  assertSavedRow(response, 'result', 'Your account could not be finished.', 'userstate_not_updated');
}

/** Marks the caller onboarded: PATCH when a UserState row exists, else POST (falling back to PATCH on a 409). */
export async function markOnboarded(client: ApiClient, authId: string, userStateExists: boolean): Promise<void> {
  if (userStateExists) return updateUserState(client, { onboarded: true });
  try {
    await createUserState(client, { user: { connect: { authId } }, onboarded: true });
  } catch (error) {
    if (!isApiError(error) || error.status !== 409 || error.code !== 'userstate_exists') throw error;
    await updateUserState(client, { onboarded: true });
  }
}

/**
 * A picked profile photo. The JSON calls stay in this package; the raw bytes are sent by `put`, which the
 * app implements (the presigned URL points at R2, not the Backspace API, and must not get the Bearer token).
 */
export interface AvatarUpload {
  /** Sent to POST /media/upload-url; only its extension is used for the storage path. */
  fileName: string;
  /** Signed into the upload URL; `put` must send exactly this Content-Type. */
  contentType: string;
  /** Stored on the Media row, like web `getFileExtension(file)`. */
  fileExtension: string;
  /** Size in bytes, when known before reading the file. */
  size?: number;
  /** PUTs the file bytes to `uploadUrl` with only `Content-Type: contentType`. Throws on failure. */
  put(uploadUrl: string, contentType: string): Promise<void>;
}

/** Everything the writes after POST /user need. `uuid` and `authId` belong to the User row. */
export interface OnboardingFollowUpInput {
  /** Privy user id (DID). */
  authId: string;
  /** UUID of the User row; also the avatar owner id. */
  uuid: string;
  /** Required by the `profile` step (PATCH /user); ignored otherwise. */
  username?: string;
  displayName: string;
  email?: string | null;
  /** Picked profile photo. Omitted or null → a random stock default avatar, like web. */
  avatar?: AvatarUpload | null;
  /** Date of birth. Required by the `private` and `dateOfBirth` steps, which fail without it. */
  dateOfBirth?: SimpleDate | null;
  /** Whether the User row already has a UserState row (GET /user/self `state`); the `userstate` step then PATCHes it. */
  userStateExists?: boolean;
}

export interface CompleteOnboardingInput extends OnboardingFollowUpInput {
  username: string;
  /** Freshly generated v4 UUID for the new User row; also the avatar owner id. */
  uuid: string;
  dateOfBirth: SimpleDate;
}

/**
 * A write that follows POST /user:
 * - `media`: the avatar Media row.
 * - `profile`: PATCH /user with username and display name (only for a User row missing either).
 * - `private`: POST /private, the private row including the date of birth (PATCH when it already exists).
 * - `dateOfBirth`: PATCH /private with the date of birth (the private row exists without one).
 * - `userstate`: the onboarded flag (PATCH /userstate when the row exists, else POST). Runs last, only
 *   once every other step has succeeded.
 */
export type OnboardingFollowUp = 'media' | 'profile' | 'private' | 'dateOfBirth' | 'userstate';

/** Every write that can follow POST /user, in the order they run. A new account needs all but `profile` and `dateOfBirth`. */
export const ONBOARDING_FOLLOW_UPS: readonly OnboardingFollowUp[] = ['media', 'profile', 'private', 'dateOfBirth', 'userstate'];

/** The writes a freshly created User row needs. */
const NEW_ACCOUNT_FOLLOW_UPS: readonly OnboardingFollowUp[] = ['media', 'private', 'userstate'];

export interface OnboardingFollowUpResult {
  /**
   * True only when a picked photo could not be uploaded or saved and the stock default avatar row was then
   * written instead. Always false when no Media row was written.
   */
  photoUploadFailed: boolean;
  /**
   * Follow-ups still outstanding. If `'media'` is present no avatar row exists and nothing after it was
   * attempted: the whole remaining list comes back, media first, so it can be retried as-is.
   */
  failedFollowUps: OnboardingFollowUp[];
}

export interface CompleteOnboardingResult extends OnboardingFollowUpResult {
  user: User;
}

/** Splits a display name into first name (first token) and last name (the remainder, possibly empty). */
export function splitDisplayName(displayName: string): { firstName: string; lastName: string } {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
}

/** Upload-url → PUT → POST /media for a picked photo (apps/web/src/lib/media.ts uploadFile). */
async function uploadAvatar(client: ApiClient, avatar: AvatarUpload, ownerId: string, authId: string): Promise<void> {
  if (avatar.size !== undefined && avatar.size > MAX_AVATAR_BYTES) throw new ApiError(413, 'File is too large to upload.', 'file_too_large');
  const { uploadUrl, path } = await createUploadUrl(client, { type: 'AVATAR', id: ownerId, fileName: avatar.fileName, contentType: avatar.contentType });
  await avatar.put(uploadUrl, avatar.contentType);
  await createAvatarMedia(client, { type: 'AVATAR', host: MEDIA_HOST, path, fileExtension: avatar.fileExtension, avatarUser: { connect: { authId } } });
}

/** Writes the avatar Media row: the picked photo, else (or if that fails) the stock default. Throws if neither is written. */
async function attachAvatar(client: ApiClient, input: OnboardingFollowUpInput): Promise<{ photoUploadFailed: boolean }> {
  if (input.avatar) {
    try {
      await uploadAvatar(client, input.avatar, input.uuid, input.authId);
      return { photoUploadFailed: false };
    } catch {
      // Fall through to the default avatar.
    }
  }
  await createDefaultAvatarMedia(client, input.authId);
  return { photoUploadFailed: Boolean(input.avatar) };
}

function requireDateOfBirth(input: OnboardingFollowUpInput): SimpleDate {
  if (!input.dateOfBirth) throw new ApiError(400, 'Add your date of birth.', 'date_of_birth_required');
  return input.dateOfBirth;
}

/**
 * Runs the writes that follow POST /user: those a new account needs by default, or only those a previous
 * attempt left outstanding. The avatar Media row goes first and gates the rest: if neither the picked
 * photo nor the default avatar can be written, nothing else runs and the full remaining list is returned.
 * After that, the profile and private writes run in parallel; the onboarded flag is written only once
 * all of them have succeeded (otherwise it is reported as outstanding without being attempted).
 * Failures are reported, not thrown.
 *
 * Never calls POST /user, so it is safe to retry once the User row exists.
 */
export async function runOnboardingFollowUps(
  client: ApiClient,
  input: OnboardingFollowUpInput,
  followUps: readonly OnboardingFollowUp[] = NEW_ACCOUNT_FOLLOW_UPS,
): Promise<OnboardingFollowUpResult> {
  const remaining = ONBOARDING_FOLLOW_UPS.filter((step) => followUps.includes(step));
  let photoUploadFailed = false;
  if (remaining.includes('media')) {
    try {
      ({ photoUploadFailed } = await attachAvatar(client, input));
    } catch {
      return { photoUploadFailed: false, failedFollowUps: remaining };
    }
  }

  const connect = { connect: { authId: input.authId } };
  const { firstName, lastName } = splitDisplayName(input.displayName);
  const writes: Record<Exclude<OnboardingFollowUp, 'media' | 'userstate'>, () => Promise<unknown>> = {
    profile: () => {
      if (!input.username) throw new ApiError(400, 'Add a username.', 'username_required');
      return updateUser(client, { username: input.username, name: input.displayName });
    },
    private: async () => {
      const dob = requireDateOfBirth(input);
      const details = { firstName, lastName, dobYear: dob.year, dobMonth: dob.month, dobDay: dob.day };
      try {
        await createPrivate(client, { user: connect, ...details, ...(input.email ? { email: input.email } : {}) });
      } catch (error) {
        // 409 private_exists: an earlier POST committed but its response was lost. Update the row instead.
        if (!isApiError(error) || error.status !== 409 || error.code !== 'private_exists') throw error;
        await updatePrivate(client, details);
      }
    },
    dateOfBirth: () => {
      const dob = requireDateOfBirth(input);
      return updatePrivate(client, { dobYear: dob.year, dobMonth: dob.month, dobDay: dob.day });
    },
  };
  const steps = remaining.filter((step): step is Exclude<OnboardingFollowUp, 'media' | 'userstate'> => step !== 'media' && step !== 'userstate');
  const results = await Promise.allSettled(steps.map((step) => Promise.resolve().then(writes[step])));
  const failedFollowUps: OnboardingFollowUp[] = steps.filter((_, index) => results[index]?.status === 'rejected');
  if (remaining.includes('userstate')) {
    // The onboarded flag goes last, and only once the avatar, profile and private details are saved.
    if (failedFollowUps.length > 0) {
      failedFollowUps.push('userstate');
    } else {
      try {
        await markOnboarded(client, input.authId, input.userStateExists === true);
      } catch {
        failedFollowUps.push('userstate');
      }
    }
  }
  return { photoUploadFailed, failedFollowUps };
}

/**
 * Mirrors the web onboarding submit (apps/web/src/hooks/useOnboarding.ts): POST /user, then the avatar
 * Media row, then POST /private (with the required date of birth), then POST /userstate once that
 * succeeded (see `runOnboardingFollowUps`).
 *
 * Unlike web (which writes no Media row when an upload fails), a failed photo falls back to the stock
 * default avatar, and `photoUploadFailed` is set once that default row has been written.
 *
 * Once the User row exists, follow-up failures are reported in `failedFollowUps` instead of thrown:
 * retrying POST /user would only collide with the row that was just created. Retry them with
 * `runOnboardingFollowUps(client, input, failedFollowUps)`.
 */
export async function completeOnboarding(client: ApiClient, input: CompleteOnboardingInput): Promise<CompleteOnboardingResult> {
  const user = await createUser(client, { username: input.username, name: input.displayName, authId: input.authId, uuid: input.uuid });
  return { user, ...(await runOnboardingFollowUps(client, input)) };
}
