import { supabase } from '@/lib/supabase';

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
 * Validates and uploads a direct video file to Supabase Storage.
 * Returns the public URL on success or throws a descriptive Error.
 */
export async function uploadPostOrderVideoFile(file, { folder = 'post-order-videos', onProgress } = {}) {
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

  onProgress?.(15);

  const cleanFileName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const uniqueName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${cleanFileName}`;

  const uploadTargets = [
    { bucket: 'service-videos', path: `${folder}/${uniqueName}` },
    { bucket: 'service-videos', path: uniqueName },
    { bucket: 'storage', path: `video-tutorials/${uniqueName}` },
  ];

  let lastErrorMsg = '';
  for (const target of uploadTargets) {
    onProgress?.(45);
    const { error: uploadError } = await supabase.storage
      .from(target.bucket)
      .upload(target.path, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type || 'video/mp4',
      });

    if (!uploadError) {
      const { data: urlData } = supabase.storage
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
