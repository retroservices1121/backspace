import { MAX_POST_MEDIA_BYTES, type MediaUpload } from '@backspace/api-client';
import type { ImagePickerAsset } from 'expo-image-picker';
import { extensionOf, MIME_BY_EXTENSION, putToPresignedUrl } from './avatar-upload';

/** True when the picker already reports a size above the 10 MB post media limit. */
export function isPostAssetTooLarge(asset: ImagePickerAsset): boolean {
  return typeof asset.fileSize === 'number' && asset.fileSize > MAX_POST_MEDIA_BYTES;
}

/** Describes a picked image for `createPostMedia`, like `toAvatarUpload` does for profile photos. */
export function toPostMediaUpload(asset: ImagePickerAsset): MediaUpload {
  const extension = extensionOf(asset.uri) ?? extensionOf(asset.fileName) ?? asset.mimeType?.split('/')[1] ?? 'jpg';
  const contentType = asset.mimeType || MIME_BY_EXTENSION[extension.toLowerCase()] || 'application/octet-stream';
  return {
    fileName: `post.${extension}`,
    contentType,
    fileExtension: extension,
    async put(uploadUrl, signedContentType) {
      const blob = asset.file ?? (await (await fetch(asset.uri)).blob());
      if (blob.size > MAX_POST_MEDIA_BYTES) throw new Error('That image is larger than 10 MB.');
      await putToPresignedUrl(uploadUrl, blob, signedContentType);
    },
  };
}
