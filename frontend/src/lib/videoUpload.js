import { supabase } from './supabase';
import { isJwtAuthError } from './sessionExpiry';

const VALID_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/mkv',
  'video/x-matroska',
];

const VALID_VIDEO_EXTENSIONS = ['mp4', 'mov', 'webm', 'mkv'];
const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100MB

/**
 * Ensures an authenticated Supabase session is present before calling Storage.
 */
async function ensureActiveStorageSession(client) {
  const { data: sessionData } = await client.auth.getSession();
  if (sessionData?.session?.access_token) {
    return sessionData.session;
  }

  const { data: refreshData, error: refreshError } = await client.auth.refreshSession();
  if (refreshError || !refreshData?.session?.access_token) {
    throw new Error(
      'Your login session has expired. Please log out and sign back in, then try uploading again.'
    );
  }
  return refreshData.session;
}

/**
 * Uploads a single Storage target and retries once with a refreshed JWT if Storage
 * rejects the token with `"exp" claim timestamp check failed` or another JWT auth error.
 */
async function uploadTargetWithSessionRetry({
  client,
  bucket,
  path,
  file,
  hasRefreshed,
}) {
  const uploadOnce = () =>
    client.storage.from(bucket).upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'video/mp4',
    });

  let { error: uploadError } = await uploadOnce();
  let refreshedNow = false;

  if (uploadError && isJwtAuthError(uploadError) && !hasRefreshed) {
    refreshedNow = true;
    const { data: refreshData, error: refreshError } = await client.auth.refreshSession();
    if (refreshError || !refreshData?.session?.access_token) {
      throw new Error(
        `Your login session has expired (${uploadError.message}). Please log out and sign back in, then try uploading again.`
      );
    }
    const retryResult = await uploadOnce();
    uploadError = retryResult.error;
    if (uploadError && isJwtAuthError(uploadError)) {
      throw new Error(
        `Your login session has expired (${uploadError.message}). Please log out and sign back in, then try uploading again.`
      );
    }
  }

  return { uploadError, refreshedNow };
}

/**
 * Validates and uploads a video file to Supabase Storage with automatic session refresh
 * retry on expired JWT errors (`"exp" claim timestamp check failed`).
 */
export async function uploadVideoFile(
  file,
  {
    folder = 'post-order-videos',
    buildTargets,
    onProgress,
    client = supabase,
  } = {}
) {
  if (!file) {
    throw new Error('No video file selected.');
  }

  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  if (!VALID_VIDEO_MIME_TYPES.includes(file.type) && !VALID_VIDEO_EXTENSIONS.includes(extension)) {
    throw new Error('Please upload a valid video file (.mp4, .mov, .webm, .mkv).');
  }

  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error('Video file size must be less than 100MB.');
  }

  onProgress?.(10);

  await ensureActiveStorageSession(client);

  onProgress?.(20);

  const cleanFileName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const uniqueName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${cleanFileName}`;

  const uploadTargets = typeof buildTargets === 'function'
    ? buildTargets(uniqueName)
    : [
        { bucket: 'service-videos', path: `${folder}/${uniqueName}` },
        { bucket: 'service-videos', path: uniqueName },
        { bucket: 'storage', path: `video-tutorials/${uniqueName}` },
      ];

  let lastErrorMsg = '';
  let hasRefreshed = false;

  for (const target of uploadTargets) {
    onProgress?.(45);
    const { uploadError, refreshedNow } = await uploadTargetWithSessionRetry({
      client,
      bucket: target.bucket,
      path: target.path,
      file,
      hasRefreshed,
    });

    if (refreshedNow) {
      hasRefreshed = true;
    }

    if (!uploadError) {
      const { data: urlData } = client.storage
        .from(target.bucket)
        .getPublicUrl(target.path);

      if (urlData?.publicUrl) {
        onProgress?.(100);
        return urlData.publicUrl;
      }
    } else {
      lastErrorMsg = uploadError.message;
      console.warn(`[VideoUpload] Failed for ${target.bucket}/${target.path}:`, uploadError);
    }
  }

  throw new Error(
    lastErrorMsg || 'Failed to upload video to storage bucket. Please check Supabase storage policies or paste a direct video URL.'
  );
}

/**
 * Validates and uploads a direct post-order mandatory video file to Supabase Storage.
 * Returns the public URL on success or throws a descriptive Error.
 */
export async function uploadPostOrderVideoFile(file, options = {}) {
  return uploadVideoFile(file, options);
}
