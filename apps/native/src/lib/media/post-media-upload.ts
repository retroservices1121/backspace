import type { MediaUpload } from '@backspace/api-client';
import type { ImagePickerAsset } from 'expo-image-picker';
import { putToPresignedUrl } from './avatar-upload';
import { assetContentType, assetExtension, postAssetKind, postAssetLimit, postAssetSizeError } from './post-media-core';

export { postAssetKind, postAssetSizeError };

/**
 * Describes a picked image, GIF or video for `createPostMedia` (web `usePost.createPost`: presigned R2
 * PUT, then POST /media), like `toAvatarUpload` does for profile photos.
 */
export function toPostMediaUpload(asset: ImagePickerAsset): MediaUpload {
  const extension = assetExtension(asset);
  const contentType = assetContentType(asset);
  const limit = postAssetLimit(postAssetKind(asset));
  return {
    fileName: `post.${extension}`,
    contentType,
    fileExtension: extension,
    async put(uploadUrl, signedContentType) {
      const blob = asset.file ?? (await (await fetch(asset.uri)).blob());
      if (blob.size > limit) throw new Error(postAssetSizeError({ ...asset, fileSize: blob.size }) ?? 'That file is too large.');
      await putToPresignedUrl(uploadUrl, blob, signedContentType);
    },
  };
}
