import React from 'react';
import { ReactLayoutComponentType } from 'react-layout';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { MediaUse } from '@prisma/client';
import settingsLayout from '@src/layouts/settingsLayout';
import axios from '@src/lib/axios';
import { dateOfBirthError } from '@src/lib/dateOfBirth';
import { mediaStorage } from '@src/lib/media';
import { logErrorSafely } from '@src/lib/safeErrorLog';
import { CreateMediaBody } from '@src/types/requests/media';
import { getFileExtension } from '@src/utils/common_utils';

import AccountForm from 'components/Settings/AccountForm';
import { RootState } from 'store/store';
import { AccountFields, AccountFormState } from 'types/settings';

import type { UpdateUserBody } from '../api/user';
import type { UpdatePrivateBody } from '../api/private';

const Account: ReactLayoutComponentType = () => {
  const userUuid = useSelector((state: RootState) => state.user.uuid);
  const authId = useSelector((state: RootState) => state.user.authId);

  const handleSubmit = async (form: AccountFormState) => {
    if (!userUuid || !authId) {
      toast.error('Error saving changes.');
      return;
    }

    const userUpdate: UpdateUserBody = {};
    if (form[AccountFields.Username]) userUpdate.username = form[AccountFields.Username];
    if (form[AccountFields.DisplayName]) userUpdate.name = form[AccountFields.DisplayName];
    // Allow clearing the bio explicitly; treat undefined as "no change".
    if (typeof form[AccountFields.Description] === 'string') userUpdate.bio = form[AccountFields.Description];

    const privateUpdate: UpdatePrivateBody = {};
    if (form[AccountFields.Firstname]) privateUpdate.firstName = form[AccountFields.Firstname];
    if (form[AccountFields.Lastname]) privateUpdate.lastName = form[AccountFields.Lastname];
    if (form[AccountFields.PhoneNumber]) privateUpdate.phone = form[AccountFields.PhoneNumber];
    const dob = form[AccountFields.DateOfBirth];
    // Same rules as /api/private: reject before sending anything, so nothing is half saved.
    const dobProblem = dateOfBirthError(dob);
    if (dobProblem) {
      toast.error(dobProblem);
      return;
    }
    if (dob) {
      privateUpdate.dobYear = dob.year;
      privateUpdate.dobMonth = dob.month;
      privateUpdate.dobDay = dob.day;
    }

    const hasPrivateUpdate = Object.keys(privateUpdate).length > 0;
    // Private details (incl. date of birth) are saved first, on their own: if the server rejects them,
    // nothing else has been written yet and the reason is shown.
    if (hasPrivateUpdate) {
      try {
        const { data } = await axios().patch('/private', privateUpdate);
        if (typeof data?.user !== 'object' || data.user === null) throw new Error('No saved row');
      } catch (error) {
        logErrorSafely('Saving private details failed', error);
        toast.error(`Your private details were not saved: ${serverMessage(error) ?? 'try again.'}`);
        return;
      }
    }

    try {
      const requests: Promise<unknown>[] = [];
      if (Object.keys(userUpdate).length > 0) {
        requests.push(axios().patch('/user', userUpdate));
      }

      // Avatar / banner uploads — same flow as useOnboarding, with PUT
      // instead of POST so the upsert replaces an existing Media row.
      const profilePic = form[AccountFields.ProfilePic];
      if (profilePic instanceof File) {
        requests.push(
          uploadUserMedia(userUuid, profilePic, MediaUse.AVATAR),
        );
      }
      const bannerPic = form[AccountFields.BannerPic];
      if (bannerPic instanceof File) {
        requests.push(
          uploadUserMedia(userUuid, bannerPic, MediaUse.BANNER),
        );
      }

      if (requests.length === 0 && !hasPrivateUpdate) {
        toast.info('No changes to save.');
        return;
      }
      await Promise.all(requests);
      toast.info('Saved');
    } catch (error) {
      logErrorSafely('Saving account changes failed', error);
      const message = error instanceof MediaSaveError
        ? error.message
        : serverMessage(error) ?? 'Error saving changes.';
      toast.error(hasPrivateUpdate ? `Private details saved. ${message}` : message);
    }
  };

  return (
    <div className="font-display text-ink">
      <AccountForm onSubmit={handleSubmit} />
    </div>
  );
};

/** The `message` of an API error answer (see lib/prismaWriteError), if it has one. */
function serverMessage(error: unknown): string | undefined {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof message === 'string' && message ? message : undefined;
}

class MediaSaveError extends Error {
  constructor(message: string) {
    super(message);
    Object.setPrototypeOf(this, MediaSaveError.prototype);
  }
}

async function uploadUserMedia(
  userUuid: string,
  file: File,
  type: typeof MediaUse.AVATAR | typeof MediaUse.BANNER,
) {
  const label = type === MediaUse.AVATAR ? 'avatar' : 'banner';
  const ms = mediaStorage(type);
  const result = await ms.uploadFile(file, userUuid);
  if (!result.ok) throw new MediaSaveError(`Your ${label} could not be uploaded.`);

  try {
    const body: CreateMediaBody = {
      type,
      host: ms.host,
      path: result.path,
      fileExtension: getFileExtension(file),
    };
    const { data } = await axios().put('/media', body);
    if (typeof data?.id !== 'string' || !data.id) throw new Error('No saved row');
  } catch (error) {
    logErrorSafely(`Saving ${label} failed`, error);
    throw new MediaSaveError(`Your ${label} could not be saved. ${serverMessage(error) ?? 'Try again.'}`);
  }
}

Account.Layout = settingsLayout;

export default Account;
