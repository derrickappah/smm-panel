import React, { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { UploadCloud, Trash2, CheckCircle, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { uploadPostOrderVideoFile } from '@/lib/videoUpload';

/**
 * Reusable admin configuration card for mandatory post-order videos.
 * Used in Service Create/Edit, Promotion Package Create/Edit, and Global Admin Settings.
 */
const PostOrderVideoConfigCard = ({
  enabled = false,
  videoUrl = '',
  videoTitle = '',
  onChange,
  heading = 'Post-Order Mandatory Video',
  description = 'Automatically plays after a customer places an order for this item. Cannot be closed until 90% is watched.',
  folder = 'post-order-videos',
  titlePlaceholder = 'e.g. Important Instructions After Ordering',
}) => {
  const fileInputRef = useRef(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const handleToggle = (checked) => {
    onChange({
      post_order_video_enabled: Boolean(checked),
      post_order_video_url: videoUrl,
      post_order_video_title: videoTitle,
    });
  };

  const handleUrlChange = (nextUrl) => {
    onChange({
      post_order_video_enabled: enabled,
      post_order_video_url: nextUrl,
      post_order_video_title: videoTitle,
    });
  };

  const handleTitleChange = (nextTitle) => {
    onChange({
      post_order_video_enabled: enabled,
      post_order_video_url: videoUrl,
      post_order_video_title: nextTitle,
    });
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadProgress(5);
    try {
      const publicUrl = await uploadPostOrderVideoFile(file, {
        folder,
        onProgress: setUploadProgress,
      });

      onChange({
        post_order_video_enabled: true,
        post_order_video_url: publicUrl,
        post_order_video_title: videoTitle,
      });
      toast.success('Mandatory post-order video uploaded!');
    } catch (err) {
      console.error('[PostOrderVideoConfigCard] Upload error:', err);
      toast.error(err.message || 'Failed to upload video file');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const isActiveAndConfigured = Boolean(enabled && videoUrl?.trim());

  return (
    <div className="p-4 border-2 border-amber-200/80 rounded-xl bg-amber-50/40 space-y-3">
      <div className="flex items-start sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5">
          <div className="p-1.5 bg-amber-600 text-white rounded-lg shrink-0 mt-0.5 sm:mt-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div>
            <Label className="text-sm font-semibold text-amber-950">{heading}</Label>
            <p className="text-xs text-amber-800/90">{description}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isActiveAndConfigured && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800 border border-green-300">
              <CheckCircle className="w-3.5 h-3.5" />
              90% Lock Active
            </span>
          )}
          <Switch
            checked={Boolean(enabled)}
            onCheckedChange={handleToggle}
            aria-label={`Toggle ${heading}`}
          />
        </div>
      </div>

      {enabled && (
        <div className="space-y-3 pt-1">
          <div>
            <Label className="text-xs font-medium text-gray-700 mb-1 block">
              Modal Title (Optional)
            </Label>
            <Input
              placeholder={titlePlaceholder}
              value={videoTitle || ''}
              onChange={(e) => handleTitleChange(e.target.value)}
              className="bg-white text-xs"
            />
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-medium text-gray-700 mb-1 block">
                Upload Direct Video File (.mp4, .mov, .webm)
              </Label>
              <input
                type="file"
                ref={fileInputRef}
                accept="video/mp4,video/quicktime,video/webm,video/mkv"
                onChange={handleFileUpload}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="w-full bg-white border-amber-300 hover:bg-amber-100/60 text-amber-950 flex items-center justify-center gap-2"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                    <span>Uploading ({uploadProgress}%)...</span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="w-4 h-4 text-amber-600" />
                    <span>Upload Video File</span>
                  </>
                )}
              </Button>
            </div>

            <div>
              <Label className="text-xs font-medium text-gray-700 mb-1 block">
                Or Paste Direct Video URL (.mp4 / .webm)
              </Label>
              <div className="flex gap-2">
                <Input
                  placeholder="https://.../video.mp4"
                  value={videoUrl || ''}
                  onChange={(e) => handleUrlChange(e.target.value)}
                  className="bg-white text-xs"
                />
                {videoUrl && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleUrlChange('')}
                    className="text-red-600 hover:bg-red-50 border-red-200 px-2.5 shrink-0"
                    title="Clear mandatory video"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
              </div>
            </div>
          </div>

          {!videoUrl?.trim() && (
            <p className="text-xs text-amber-700 font-medium">
              Upload a video file or paste a direct `.mp4`/`.webm` URL to activate the mandatory post-order player.
            </p>
          )}

          {videoUrl?.trim() && (
            <div className="pt-2 border-t border-amber-200/70">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-900 mb-1.5">
                Admin Video Preview:
              </p>
              <div className="bg-black rounded-xl overflow-hidden max-w-md border border-amber-200">
                <video
                  key={videoUrl}
                  src={videoUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-52 object-contain"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default PostOrderVideoConfigCard;
