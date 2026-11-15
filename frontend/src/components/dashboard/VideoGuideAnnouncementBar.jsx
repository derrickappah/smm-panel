import React, { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import VideoModal from '@/components/VideoModal';
import { PHONE_VIDEO_GUIDES } from '@/data/tutorialGuides';
import { trackMetaEvent } from '@/lib/metaPixel';

const ROTATE_INTERVAL_MS = 3500;

/**
 * Rotating announcement bar displayed between the dashboard stats and deposit cards.
 * Cycles through the phone tutorial guides and opens the corresponding VideoModal on click.
 */
const VideoGuideAnnouncementBar = ({ className = '' }) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [activeVideo, setActiveVideo] = useState(null);

  useEffect(() => {
    if (isPaused || activeVideo) return undefined;

    const intervalId = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % PHONE_VIDEO_GUIDES.length);
    }, ROTATE_INTERVAL_MS);

    return () => clearInterval(intervalId);
  }, [isPaused, activeVideo]);

  const currentItem = PHONE_VIDEO_GUIDES[activeIndex];
  const { Icon } = currentItem;

  const handleOpenVideo = () => {
    trackMetaEvent('ViewContent', {
      content_name: currentItem.modalTitle,
      content_category: 'Dashboard Guide Video',
    });
    setActiveVideo({
      url: currentItem.videoUrl,
      title: currentItem.modalTitle,
    });
  };

  return (
    <>
      <style>{`
        @keyframes announcement-bar-pulse {
          0% {
            box-shadow: 0 0 0 0 rgba(139, 92, 246, 0.45), 0 4px 12px -2px rgba(139, 92, 246, 0.12);
            transform: scale(1);
          }
          50% {
            box-shadow: 0 0 0 8px rgba(139, 92, 246, 0.12), 0 8px 20px -4px rgba(139, 92, 246, 0.25);
            transform: scale(1.012);
          }
          100% {
            box-shadow: 0 0 0 14px rgba(139, 92, 246, 0), 0 4px 12px -2px rgba(139, 92, 246, 0.12);
            transform: scale(1);
          }
        }
        .announcement-bar-pulse {
          animation: announcement-bar-pulse 2s ease-in-out infinite;
          will-change: transform, box-shadow;
        }
        .announcement-bar-pulse:hover,
        .announcement-bar-pulse:focus-within {
          animation-play-state: paused;
        }
        @media (prefers-reduced-motion: reduce) {
          .announcement-bar-pulse {
            animation: none;
          }
        }
      `}</style>

      <div
        className={`w-full rounded-2xl bg-[#f5f3ff]/80 border border-purple-200/70 p-1.5 shadow-sm ${
          activeVideo ? '' : 'announcement-bar-pulse'
        } ${className}`}
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onFocus={() => setIsPaused(true)}
        onBlur={() => setIsPaused(false)}
      >
        <button
          type="button"
          onClick={handleOpenVideo}
          className="w-full bg-white hover:bg-gray-50/70 active:scale-[0.995] rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between gap-3 border border-purple-100/80 shadow-xs transition-all duration-200 cursor-pointer group text-left"
          aria-label={`Watch video: ${currentItem.titlePrefix}${currentItem.highlightText}${currentItem.titleSuffix}`}
        >
          <div
            key={currentItem.id}
            className="flex items-center gap-3 min-w-0 flex-1 animate-in fade-in slide-in-from-bottom-1 duration-300"
          >
            <div
              className={`w-9 h-9 rounded-xl ${currentItem.iconBg} flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105`}
            >
              <Icon className={`w-4 h-4 sm:w-5 sm:h-5 ${currentItem.iconColor}`} strokeWidth={2.2} />
            </div>

            <p className="text-[13px] sm:text-[15px] font-semibold text-gray-900 leading-snug truncate">
              {currentItem.titlePrefix}
              <span className={`${currentItem.highlightColor} font-bold`}>
                {currentItem.highlightText}
              </span>
              {currentItem.titleSuffix}
            </p>
          </div>

          <ChevronRight
            className={`w-5 h-5 ${currentItem.chevronColor} shrink-0 transition-transform duration-200 group-hover:translate-x-0.5`}
            strokeWidth={2.2}
          />
        </button>
      </div>

      {activeVideo && (
        <VideoModal
          videoUrl={activeVideo.url}
          title={activeVideo.title}
          minWatchRatio={0.5}
          onClose={() => setActiveVideo(null)}
        />
      )}
    </>
  );
};

export default VideoGuideAnnouncementBar;
