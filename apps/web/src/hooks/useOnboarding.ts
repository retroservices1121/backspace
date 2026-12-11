// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { useEffect, useState } from 'react';
import { MediaUse } from '@prisma/client';
import { useAxios } from '@src/hooks/useAxios';
import useUser from '@src/hooks/useUser';
import { dateOfBirthError } from '@src/lib/dateOfBirth';
import { mediaStorage } from '@src/lib/media';
import { CreateMediaBody } from '@src/types/requests/media';
import { CreatePrivateUserBody, CreateUserBody, CreateUserStateBody } from '@src/types/requests/user';
import { getFileExtension } from '@src/utils/common_utils';
import { defaultAvatar } from '@src/utils/constants';
import { v4 as uuidv4 } from 'uuid';

import { RootState,  useAppSelector } from 'store/store';
import { OnboardingFields, OnboardingFormState } from 'types/auth';

/** The parts of GET /user/self that say which onboarding writes already committed. */
type ExistingUser = {
  uuid: string;
  avatar?: unknown;
  private?: unknown;
  hasDateOfBirth?: boolean;
  state?: { onboarded?: boolean } | null;
};

/** Throws unless a write answered with the saved row: only that counts as saved. */
function requireSavedRow(row: unknown): void {
  if (typeof row !== 'object' || row === null) throw new Error('Your details could not be saved. Try again.');
}

/** The `code` of a 409 answer (see apps/web/src/lib/prismaWriteError.ts), else undefined. */
function conflictCode(error: unknown): string | undefined {
  const response = (error as { response?: { status?: number; data?: { code?: unknown } } })?.response;
  return response?.status === 409 && typeof response.data?.code === 'string' ? response.data.code : undefined;
}

export const useOnboarding = () => {
  const axios = useAxios();
  const { user } = useUser();
  const auth  = useAppSelector((state: RootState) => state.auth);
  const [isOnboarded, setIsOnboarded] = useState<boolean>(user?.state?.onboarded);
  const [reservedUsername, setReservedUsername] = useState<string | null>(null);

  // If this email pre-claimed a username on the landing-page waitlist,
  // surface it so the form can pre-fill. The check endpoint already
  // treats the caller's own reservation as available, so they can submit
  // it without a conflict.
  useEffect(() => {
    if (!auth?.authId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await axios.get('waitlist/me');
        if (cancelled) return;
        if (data?.found && data.username) {
          setReservedUsername(data.username);
        }
      } catch {
        // Anonymous, or no Privy email — nothing to pre-fill.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth?.authId]);

  const checkUsername = async (username: string) => {
    // /api/waitlist/check is the consolidated check: format + User table
    // + ReservedUser + WaitlistEntry (excluding caller's own reservation).
    const { data } = await axios.get(
      `waitlist/check?u=${encodeURIComponent(username)}`,
    );
    return Boolean(data?.available);
  };

  /**
   * Reloads the caller's own User row (GET /user/self). A previous attempt may have created it even if its
   * response was lost, so every submit starts here. Throws when it cannot be loaded: nothing is written
   * until it is known whether the row exists.
   */
  const loadExistingUser = async (): Promise<ExistingUser | null> => {
    const { data } = await axios.get<ExistingUser | '' | null>('user/self');
    return data === '' ? null : data ?? null;
  };

  /**
   * POST /user. A lost response or a 409 may still mean this account's row was created, so a failure is
   * followed by a reload; the row is resumed if it exists, otherwise the error is rethrown.
   */
  const createUser = async (body: CreateUserBody): Promise<ExistingUser | null> => {
    try {
      const { data } = await axios.post('user', body);
      return data ?? null;
    } catch (error) {
      const existing = await loadExistingUser().catch(() => null);
      if (!existing) throw error;
      return existing;
    }
  };

  /**
   * Creates the profile, or finishes one a previous attempt left part-way. The date of birth is checked
   * against the /api/private rules before anything is written. POST /user is only sent when the reload
   * shows no row; after that only the missing writes run, in order, and the onboarded flag is set last,
   * once the avatar and private details (with the date of birth) are saved.
   * @param existing the caller's row from `loadExistingUser`, or null when it has none
   */
  const submitOnboarding = async (formState: OnboardingFormState, existing: ExistingUser | null) => {
    const dob = formState[OnboardingFields.DateOfBirth];
    const dobProblem = dateOfBirthError(dob);
    if (dobProblem) throw new Error(dobProblem);

    const firstName = formState[OnboardingFields.Firstname];
    const lastName = formState[OnboardingFields.Lastname];
    const profile = existing ?? await createUser({
      username: formState[OnboardingFields.Username],
      name: `${firstName} ${lastName}`,
      authId: auth.authId,
      uuid: uuidv4(),
    });
    if (!profile) return false;
    const connectMe = { connect: { authId: auth.authId } };

    // Avatar: the picked photo, else (or if its upload fails) a default one.
    if (!profile.avatar) {
      const ms = mediaStorage(MediaUse.AVATAR);
      const profilePicture = formState[OnboardingFields.ProfilePic];
      const upload = profilePicture instanceof File ? await ms.uploadFile(profilePicture, profile.uuid) : null;
      const picked = upload?.ok && profilePicture instanceof File
        ? { path: upload.path, fileExtension: getFileExtension(profilePicture) }
        : { path: defaultAvatar(), fileExtension: 'PNG' };
      const newMedia : CreateMediaBody = { type: MediaUse.AVATAR, host: ms.host, ...picked, avatarUser: connectMe };
      requireSavedRow((await axios.post('media', newMedia)).data);
    }

    // Private details. Date of birth is optional on the web form — only sent when picked.
    // Each write must answer 2xx with the saved row; anything else throws (see requireSavedRow).
    const dobFields = dob ? { dobYear: dob.year, dobMonth: dob.month, dobDay: dob.day } : {};
    if (!profile.private) {
      const newPrivateUser : CreatePrivateUserBody = {
        user: connectMe,
        firstName,
        lastName,
        email: auth.email,
        ...dobFields,
      };
      try {
        requireSavedRow((await axios.post('private', newPrivateUser)).data?.user);
      } catch (error) {
        // 409 private_exists: an earlier POST committed but its response was lost. Update the row instead.
        if (conflictCode(error) !== 'private_exists') throw error;
        requireSavedRow((await axios.patch('private', { firstName, lastName, ...dobFields })).data?.user);
      }
    } else if (dob && !profile.hasDateOfBirth) {
      requireSavedRow((await axios.patch('private', dobFields)).data?.user);
    }

    // The onboarded flag goes last, once every required write has succeeded. A row left by an earlier
    // attempt (onboarded: false) is updated; a POST that finds one (409) falls back to PATCH.
    if (!profile.state?.onboarded) {
      const update = { onboarded: true };
      if (profile.state) {
        requireSavedRow((await axios.patch('userstate', update)).data?.result);
      } else {
        try {
          const newUserState : CreateUserStateBody = { user: connectMe, ...update };
          requireSavedRow((await axios.post('userstate', newUserState)).data?.result);
        } catch (error) {
          if (conflictCode(error) !== 'userstate_exists') throw error;
          requireSavedRow((await axios.patch('userstate', update)).data?.result);
        }
      }
    }
    return true;
  };

  return {
    isOnboarded,
    checkUsername,
    loadExistingUser,
    submit: submitOnboarding,
    reservedUsername,
  };
};
