// Copyright 2021 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { toast } from 'react-toastify';
import { MediaUse, Prisma } from '@prisma/client';
import useCommunity from '@src/hooks/entities/useCommunities';
import { useAxios } from '@src/hooks/useAxios';
import useMedia from '@src/hooks/useMedia';
import { mediaStorage } from '@src/lib/media';
import { useModal } from '@src/lib/Modal';
import { Modals } from '@src/utils/constants';
import { Field, Form, Formik } from 'formik';
import * as Yup from 'yup';

import { ErrorMessage, FormInput, FormTextarea } from 'components/FormInput';
// Probably don't import this from here either in the future
import { ImageHeader } from 'components/Settings/styledAgain';
import UploadBanner from 'components/Settings/UploadBanner';
// TODO consolidate this and the other UploadPfp into a single component and put it in src/components
import UploadPfp from 'components/Settings/UploadPfp';
import { Button } from 'styles/form';
import { Space } from 'styles/layout';
import { CommunityInfoFields, CommunityInfoState } from 'types/communitySettings';
import { FormDebug } from 'utils/FormDebug';

import { CommunitySettingsTabs } from '../components';
import Layout from '../components/Layout';


// This file is way worse than it could be. A refactor to how images are handled inside of community needs to be done.
const CommunityInfoSchema = Yup.object().shape({
  [CommunityInfoFields.Name]: Yup.string()
    .min(1, 'is too short')
    .max(250, 'is too long')
    .required('is required'),
});

type Props = {};

const CommunityInfo: React.FC<Props> = () => {
  const axios = useAxios();
  const settingModal = useModal(Modals.CommunitySettings);
  const { current: { community }, run } = useCommunity();

  const handleUpdate = async (state: CommunityInfoState) => {
    settingModal.close();
    const toastId = toast.loading('Updating Community Info');
    const errors: string[] = [];
    const images = [
      { file: state[CommunityInfoFields.ProfilePic], type: MediaUse.COMMUNITY_AVATAR, label: 'avatar' },
      { file: state[CommunityInfoFields.BannerPic], type: MediaUse.COMMUNITY_BANNER, label: 'banner' },
    ];
    for (const { file, type, label } of images) {
      if (!(file instanceof File)) continue;

      toast.update(toastId, { render: `Setting community ${label}` });
      const ms = mediaStorage(type);
      let errorMessage = `Could not upload the community ${label}`;
      try {
        const result = await ms.uploadFile(file, community.id.toString());
        if (!result.ok) {
          errors.push(errorMessage);
          continue;
        }

        errorMessage = `Could not save the community ${label}`;
        await axios.put(`/media?relationId=${community.id}`, ms.getMediaRecord(result.path, file));
      } catch {
        errors.push(errorMessage);
      }
    }

    const name = state[CommunityInfoFields.Name];
    const description = state[CommunityInfoFields.Description];
    if (name !== community.name || description !== community.description) {
      const communityUpdate: Prisma.CommunityUpdateInput = { name, description };
      try {
        await axios.put(`/community/${community.id}`, communityUpdate);
      } catch {
        errors.push('Problem updating community info');
      }
    }

    // Refresh any changes that were saved before a later step failed.
    run.init();
    toast.update(toastId, {
      render: errors.length ? errors.join('. ') : 'Successfully updated community',
      isLoading: false,
      type: errors.length ? 'error' : 'success',
      autoClose: 3000,
    });
  };

  const banner = useMedia(community.banner);
  const avatar = useMedia(community.avatar);


  return (
    <Layout title={CommunitySettingsTabs.CommunityInfo}>
      <Formik
        enableReinitialize
        onSubmit={handleUpdate}
        validationSchema={CommunityInfoSchema}
        initialValues={{
          name: community.name,
          description: community.description,
        }}
      >
        <Form
          onChange={console.log}
        >
          <FormDebug name='Community Settings - Info'/>
          <ImageHeader>
            <Field
              name={CommunityInfoFields.BannerPic}
              component={UploadBanner}
              preview={banner}
            />

            <Field
              name={CommunityInfoFields.ProfilePic}
              component={UploadPfp}
              preview={avatar}
            />
          </ImageHeader>

          <Space direction='column'/>
          <Space direction='column'/>

          <Field
            name={CommunityInfoFields.Name}
            as={FormInput}
            label="Name"
            placeholder="Elon Musk"
          />
          <ErrorMessage name={CommunityInfoFields.Name}>
            {msg => `Community name ${msg}`}
          </ErrorMessage>

          <Field
            name={CommunityInfoFields.Description}
            as={FormTextarea}
            label="Description"
            placeholder="Tell us about your community"
            height="10em"
          />

          <Button>Save Changes</Button>
        </Form>
      </Formik>

    </Layout>
  );
};

export default CommunityInfo;
