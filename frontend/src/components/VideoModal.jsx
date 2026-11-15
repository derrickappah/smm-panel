import React, { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ExternalLink,
  Loader2,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Lock,
  CheckCircle2,
  RotateCcw,
  AlertTriangle,
  Tv,
} from 'lucide-react';
import { parseVideoUrl } from '@/lib/videoUtils';
import {
  advanceFurthestWatchedTime,
  computeWatchProgress,
  evaluateSeekTarget,
  formatVideoTime,
} from '@/lib/postOrderVideoProgress';

const VideoModal = ({ videoUrl, title = 'Video Guide', minWatchRatio = 0, onClose }) => {
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isAutoplayBlocked, setIsAutoplayBlocked] = useState(false);
  const [isPortraitVideo, setIsPortraitVideo] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [furthestWatched, setFurthestWatched] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [seekWarning, setSeekWarning] = useState('');
  const [isUnlocked, setIsUnlocked] = useState(() => !(minWatchRatio > 0));

  const videoRef = useRef(null);
  const progressBarRef = useRef(null);
  const furthestWatchedRef = useRef(0);
  const lastTickTimeRef = useRef(0);
  const isMountedRef = useRef(true);

  const videoInfo = useMemo(() => parseVideoUrl(videoUrl), [videoUrl]);
  const fallbackLink = videoInfo?.directUrl || videoUrl;
  const isDirect = videoInfo?.type === 'direct';
  const isShort = videoInfo?.isShort || isPortraitVideo;
  const requiresWatch = Boolean(minWatchRatio > 0 && isDirect && videoInfo && !hasError);
  const requiredPercent = Math.round(minWatchRatio * 100);
  const canClose = !requiresWatch || isUnlocked;

  const attemptClose = useCallback(() => {
    if (!canClose) {
      setSeekWarning(`Please watch at least ${requiredPercent}% of the video before closing.`);
      return;
    }
    onClose?.();
  }, [canClose, requiredPercent, onClose]);

  // Lock body scroll and handle keyboard shortcuts
  useEffect(() => {
    isMountedRef.current = true;
    const originalOverflow = document.body.style.overflow;
    const originalTouchAction = document.body.style.touchAction;
    
    document.body.style.overflow = 'hidden';
    document.body.style.touchAction = 'none';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!canClose) {
          e.preventDefault();
          e.stopPropagation();
          setSeekWarning(`Please watch at least ${requiredPercent}% of the video before closing.`);
        } else {
          onClose?.();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      isMountedRef.current = false;
      document.body.style.overflow = originalOverflow || '';
      document.body.style.touchAction = originalTouchAction || '';
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose, canClose, requiredPercent]);

  // Clear transient warning message
  useEffect(() => {
    if (!seekWarning) return undefined;
    const timer = setTimeout(() => setSeekWarning(''), 2500);
    return () => clearTimeout(timer);
  }, [seekWarning]);

  // Reset state whenever videoUrl changes
  useEffect(() => {
    furthestWatchedRef.current = 0;
    lastTickTimeRef.current = 0;
    setDuration(0);
    setCurrentTime(0);
    setFurthestWatched(0);
    setIsPlaying(false);
    setIsMuted(false);
    setSeekWarning('');
    setIsUnlocked(!(minWatchRatio > 0));
    setIsLoading(true);
    setHasError(false);
    setErrorMessage('');
    setIsAutoplayBlocked(false);
    setIsPortraitVideo(false);
  }, [videoUrl, retryKey, minWatchRatio]);

  // Attempt safe play on direct video
  const safePlay = useCallback(async () => {
    if (!videoRef.current || videoInfo?.type !== 'direct') return;
    try {
      const playPromise = videoRef.current.play();
      if (playPromise !== undefined) {
        await playPromise;
        if (isMountedRef.current) {
          setIsAutoplayBlocked(false);
          setIsLoading(false);
          setIsPlaying(true);
        }
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err.name === 'NotAllowedError') {
        if (minWatchRatio > 0 && videoRef.current) {
          // Fall back to muted autoplay so watch progress starts immediately on mobile/Safari
          try {
            videoRef.current.muted = true;
            setIsMuted(true);
            await videoRef.current.play();
            if (isMountedRef.current) {
              setIsAutoplayBlocked(false);
              setIsLoading(false);
              setIsPlaying(true);
            }
            return;
          } catch {
            // Fall through to Tap-to-Play overlay
          }
        }
        setIsAutoplayBlocked(true);
        setIsLoading(false);
      } else if (err.name !== 'AbortError') {
        console.warn('Video safePlay error:', err);
      }
    }
  }, [videoInfo, minWatchRatio]);

  const handleTimeUpdate = (e) => {
    if (!requiresWatch) return;
    const video = e.currentTarget;
    const nowTime = video.currentTime || 0;
    const totalDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;

    if (video.playbackRate !== 1) {
      video.playbackRate = 1;
    }

    const nextFurthest = advanceFurthestWatchedTime({
      currentTime: nowTime,
      lastTickTime: lastTickTimeRef.current,
      furthestWatchedTime: furthestWatchedRef.current,
      playbackRate: video.playbackRate,
    });

    lastTickTimeRef.current = nowTime;
    if (nextFurthest > furthestWatchedRef.current) {
      furthestWatchedRef.current = nextFurthest;
      setFurthestWatched(nextFurthest);
    }
    setCurrentTime(nowTime);

    if (totalDuration > 0) {
      if (totalDuration !== duration) setDuration(totalDuration);
      if (computeWatchProgress(furthestWatchedRef.current, totalDuration) >= minWatchRatio) {
        setIsUnlocked(true);
      }
    }
  };

  const enforceAntiSkip = (video) => {
    if (!requiresWatch || !video || isUnlocked) return;
    const { allowed, clampedTime } = evaluateSeekTarget(video.currentTime, furthestWatchedRef.current);
    if (!allowed) {
      video.currentTime = clampedTime;
      lastTickTimeRef.current = clampedTime;
      setCurrentTime(clampedTime);
      setSeekWarning(`Fast-forwarding is disabled until ${requiredPercent}% is watched.`);
    } else {
      lastTickTimeRef.current = video.currentTime;
    }
  };

  const handleRateChange = (e) => {
    if (!requiresWatch) return;
    const video = e.currentTarget;
    if (video.playbackRate !== 1) {
      video.playbackRate = 1;
      setSeekWarning('Playback speed is locked to 1x.');
    }
  };

  const handleEnded = (e) => {
    setIsPlaying(false);
    if (!requiresWatch) return;
    const video = e.currentTarget;
    const totalDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    if (totalDuration > 0) {
      furthestWatchedRef.current = Math.max(furthestWatchedRef.current, totalDuration);
      setFurthestWatched(furthestWatchedRef.current);
      setIsUnlocked(true);
    }
  };

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().then(() => {
        setIsAutoplayBlocked(false);
        setIsPlaying(true);
      }).catch(() => {});
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const handleProgressBarClick = (e) => {
    const bar = progressBarRef.current;
    const video = videoRef.current;
    if (!bar || !video || !duration) return;

    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const targetTime = ratio * duration;

    if (isUnlocked) {
      video.currentTime = targetTime;
      lastTickTimeRef.current = targetTime;
      setCurrentTime(targetTime);
      return;
    }

    const { allowed, clampedTime } = evaluateSeekTarget(targetTime, furthestWatchedRef.current);
    if (allowed) {
      video.currentTime = clampedTime;
      lastTickTimeRef.current = clampedTime;
      setCurrentTime(clampedTime);
    } else {
      setSeekWarning(`You can rewind, but skipping ahead is locked until ${requiredPercent}% is watched.`);
    }
  };

  // Handle direct video error
  const handleVideoError = (e) => {
    if (!isMountedRef.current) return;
    console.warn('Video element error event:', e);
    const mediaError = videoRef.current?.error;
    let msg = 'Unable to play this video stream directly on this browser.';
    if (mediaError) {
      if (mediaError.code === 1) {
        msg = 'Video playback was aborted by the browser.';
      } else if (mediaError.code === 2) {
        msg = 'Network connection interrupted during video streaming.';
      } else if (mediaError.code === 3) {
        msg = 'Media decode error encountered while streaming this format.';
      } else if (mediaError.code === 4) {
        msg = 'Format or codec not natively supported by this browser engine.';
      }
    }
    setErrorMessage(msg);
    setHasError(true);
    setIsLoading(false);
  };

  const handleRetry = () => {
    setHasError(false);
    setIsLoading(true);
    setIsPortraitVideo(false);
    setRetryKey((prev) => prev + 1);
    if (videoRef.current) {
      videoRef.current.load();
      safePlay();
    }
  };

  const getAbsoluteUrl = (url) => {
    if (!url) return '';
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('//') || url.startsWith('blob:') || url.startsWith('data:')) {
      return url;
    }
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`;
    }
    return url;
  };

  const watchRatio = computeWatchProgress(furthestWatched, duration);
  const watchPercent = Math.min(100, Math.round(watchRatio * 100));
  const remainingPercent = Math.max(0, requiredPercent - watchPercent);
  const currentPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const watchedBarPercent = Math.min(100, watchRatio * 100);

  return createPortal(
    <div 
      className="fixed inset-0 z-[99999] h-[100dvh] max-h-[100dvh] w-full flex flex-col justify-between bg-black/95 backdrop-blur-md select-none overflow-hidden animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          attemptClose();
        }
      }}
    >
      {/* Top Header - Safe Area compliant */}
      <header 
        style={{ 
          paddingTop: 'max(env(safe-area-inset-top, 0px), 12px)',
          paddingLeft: 'max(env(safe-area-inset-left, 0px), 16px)',
          paddingRight: 'max(env(safe-area-inset-right, 0px), 16px)'
        }}
        className="relative z-50 flex items-center justify-between py-3 px-4 bg-black/90 sm:bg-black/75 backdrop-blur-lg border-b border-white/10 shrink-0 w-full"
      >
        <div className="flex items-center gap-2.5 min-w-0 pr-3">
          <div className="w-8 h-8 rounded-full bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0 text-indigo-400">
            <Tv size={16} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-white text-sm sm:text-base font-semibold truncate select-none leading-tight">
              {title}
            </h2>
            {requiresWatch ? (
              <span className={`text-[10px] font-medium ${isUnlocked ? 'text-emerald-300' : 'text-amber-300'}`}>
                {isUnlocked
                  ? `${requiredPercent}% watched — you can close now`
                  : `Watch ${requiredPercent}% of the video to close`}
              </span>
            ) : (
              videoInfo?.platformBadge && (
                <span className="text-[10px] text-gray-400 font-medium">
                  {videoInfo.platformBadge}
                </span>
              )
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {requiresWatch && (
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                isUnlocked
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                  : 'bg-amber-500/20 text-amber-300 border-amber-400/40'
              }`}
            >
              {watchPercent}% / {requiredPercent}%
            </span>
          )}
          <button
            onClick={attemptClose}
            type="button"
            className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all shrink-0 shadow-lg border ${
              canClose
                ? 'bg-white/15 hover:bg-white/25 active:bg-white/40 text-white active:scale-90 cursor-pointer border-white/10'
                : 'bg-white/5 text-white/40 cursor-not-allowed border-white/10'
            }`}
            aria-label={canClose ? 'Close video modal' : `Watch ${remainingPercent}% more to unlock close`}
            title={canClose ? 'Close' : `Watch ${remainingPercent}% more to unlock close`}
          >
            {canClose ? <X size={20} className="stroke-[2.5]" /> : <Lock size={17} className="text-amber-400" />}
          </button>
        </div>
      </header>

      {/* Video Player Center Area */}
      <main 
        style={{
          paddingLeft: 'max(env(safe-area-inset-left, 0px), 12px)',
          paddingRight: 'max(env(safe-area-inset-right, 0px), 12px)'
        }}
        className="relative z-10 flex-1 min-h-0 flex flex-col items-center p-3 sm:p-5 w-full overflow-y-auto overflow-x-hidden"
      >
        <div className={`w-full m-auto ${isShort ? 'max-w-[min(340px,calc(62dvh*9/16))] sm:max-w-[min(380px,calc(72dvh*9/16))]' : 'max-w-[min(56rem,calc(62dvh*16/9))] sm:max-w-[min(56rem,calc(72dvh*16/9))]'} flex flex-col items-center justify-center gap-3 transition-all duration-200`}>
          
          <div className={`relative w-full ${isShort ? 'aspect-[9/16] max-h-[62dvh] sm:max-h-[72dvh]' : 'aspect-video max-h-[62dvh] sm:max-h-[72dvh]'} rounded-2xl sm:rounded-3xl overflow-hidden bg-black shadow-2xl ring-1 ring-white/20 flex items-center justify-center animate-in zoom-in-95 duration-200`}>
            
            {/* Missing or Invalid Video URL State */}
            {!videoInfo ? (
              <div className="flex flex-col items-center justify-center p-6 text-center text-white max-w-md mx-auto animate-in fade-in duration-200">
                <div className="w-12 h-12 rounded-full bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold mb-1 text-white">No Video Available</p>
                <p className="text-xs text-gray-300 mb-4 leading-relaxed">
                  No valid video source or link was provided for this guide.
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-6 py-2 bg-white hover:bg-gray-100 text-black text-xs font-bold rounded-full transition-all cursor-pointer shadow-md active:scale-95"
                >
                  Close
                </button>
              </div>
            ) : isDirect ? (
              /* Direct Video File (Supabase Storage, MP4, MOV, WebM, etc.) */
              <>
                {/* Loading buffering indicator */}
                {isLoading && !hasError && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 backdrop-blur-xs gap-2 text-white pointer-events-none transition-opacity duration-200">
                    <Loader2 className="w-8 h-8 animate-spin text-indigo-400" />
                    <span className="text-xs text-white/90 font-medium">Loading video guide...</span>
                  </div>
                )}

                {/* Autoplay Blocked Tap-to-Play Overlay */}
                {isAutoplayBlocked && !hasError && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsAutoplayBlocked(false);
                      if (videoRef.current) {
                        const p = videoRef.current.play();
                        if (p !== undefined) {
                          p.then(() => {
                            if (isMountedRef.current) setIsPlaying(true);
                          }).catch((err) => {
                            if (err.name !== 'AbortError') {
                              console.warn('Video safePlay error on tap:', err);
                            }
                          });
                        }
                      }
                    }}
                    className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/50 backdrop-blur-xs gap-3 text-white cursor-pointer group"
                    aria-label="Tap to play video"
                  >
                    <div className="w-16 h-16 rounded-full bg-indigo-600 group-hover:bg-indigo-500 group-active:scale-95 flex items-center justify-center shadow-xl shadow-indigo-500/40 transition-all">
                      <Play className="w-8 h-8 fill-current translate-x-0.5" />
                    </div>
                    <span className="text-xs sm:text-sm font-semibold tracking-wide bg-black/60 px-3.5 py-1 rounded-full border border-white/20">
                      Tap to Play
                    </span>
                  </button>
                )}

                {requiresWatch && isMuted && isPlaying && !isAutoplayBlocked && !hasError && (
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold shadow-lg cursor-pointer animate-pulse"
                  >
                    <VolumeX className="w-4 h-4" />
                    <span>Tap to Unmute</span>
                  </button>
                )}

                {/* Media Error State with retry & fallback */}
                {hasError ? (
                  <div className="flex flex-col items-center justify-center p-6 text-center text-white max-w-md mx-auto animate-in fade-in duration-200">
                    <div className="w-12 h-12 rounded-full bg-red-500/20 border border-red-500/30 flex items-center justify-center text-red-400 mb-3">
                      <AlertTriangle className="w-6 h-6" />
                    </div>
                    <p className="text-sm font-semibold mb-1 text-white">Playback Error</p>
                    <p className="text-xs text-gray-300 mb-4 leading-relaxed">
                      {errorMessage || 'Video stream could not be loaded on this browser.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleRetry}
                        className="min-h-[44px] px-4 py-2 bg-white/20 hover:bg-white/30 text-white rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                      >
                        <RotateCcw size={13} />
                        <span>Retry</span>
                      </button>
                      {fallbackLink && (
                        <a
                          href={getAbsoluteUrl(fallbackLink)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-4 py-2 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 rounded-full text-xs font-semibold flex items-center gap-1.5 shadow-lg transition-all active:scale-95 cursor-pointer"
                        >
                          <ExternalLink size={13} />
                          <span>Open in External Tab</span>
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <video
                    key={`${videoUrl}-${retryKey}`}
                    ref={videoRef}
                    src={videoInfo?.url || videoUrl}
                    playsInline
                    webkit-playsinline="true"
                    x5-playsinline="true"
                    preload="metadata"
                    controls={!requiresWatch}
                    disablePictureInPicture={requiresWatch}
                    controlsList={requiresWatch ? 'nodownload noplaybackrate' : 'nodownload'}
                    onContextMenu={requiresWatch ? (e) => e.preventDefault() : undefined}
                    onClick={requiresWatch ? togglePlayPause : undefined}
                    className={`w-full h-full max-h-[62dvh] sm:max-h-[72dvh] object-contain bg-black ${requiresWatch ? 'cursor-pointer' : ''}`}
                    onLoadStart={() => setIsLoading(true)}
                    onLoadedMetadata={(e) => {
                      setIsLoading(false);
                      const mediaDuration = Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0;
                      if (mediaDuration > 0) {
                        setDuration(mediaDuration);
                      }
                      if (e.currentTarget.videoHeight > e.currentTarget.videoWidth) {
                        setIsPortraitVideo(true);
                      }
                      if (videoInfo?.startTime && e.currentTarget.currentTime < videoInfo.startTime) {
                        try {
                          e.currentTarget.currentTime = videoInfo.startTime;
                        } catch (err) {
                          console.warn('Could not seek to startTime:', err);
                        }
                      }
                      safePlay();
                    }}
                    onCanPlay={(e) => {
                      setIsLoading(false);
                      if (e.currentTarget.videoHeight > e.currentTarget.videoWidth) {
                        setIsPortraitVideo(true);
                      }
                    }}
                    onWaiting={() => setIsLoading(true)}
                    onPlaying={() => {
                      setIsLoading(false);
                      setIsAutoplayBlocked(false);
                      setIsPlaying(true);
                    }}
                    onPause={() => setIsPlaying(false)}
                    onTimeUpdate={handleTimeUpdate}
                    onSeeking={(e) => enforceAntiSkip(e.currentTarget)}
                    onSeeked={(e) => enforceAntiSkip(e.currentTarget)}
                    onRateChange={handleRateChange}
                    onEnded={handleEnded}
                    onError={handleVideoError}
                  >
                    <source 
                      src={videoInfo?.url || videoUrl} 
                      type={videoInfo?.mimeType || 'video/mp4'} 
                    />
                    Your browser does not support HTML5 video streaming.
                  </video>
                )}
              </>
            ) : (
              /* External Embed (YouTube standard & shorts, Vimeo, Loom) */
              <iframe
                key={videoInfo?.embedUrl}
                src={videoInfo?.embedUrl}
                title={title}
                className="absolute inset-0 w-full h-full border-0 bg-black"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                loading="eager"
              />
            )}
          </div>

          {/* Custom Anti-Skip Controls when minWatchRatio is enforced */}
          {requiresWatch && (
            <div className="w-full bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl px-4 py-3 space-y-2.5 text-white">
              <div
                ref={progressBarRef}
                onClick={handleProgressBarClick}
                className="relative h-3 w-full bg-white/15 rounded-full cursor-pointer overflow-visible group"
                title={
                  isUnlocked
                    ? 'Seek anywhere'
                    : `Rewind allowed; forward skipping is disabled until ${requiredPercent}%`
                }
              >
                <div
                  className={`absolute inset-y-0 left-0 rounded-full transition-all duration-200 ${
                    isUnlocked ? 'bg-emerald-500/45' : 'bg-amber-400/35'
                  }`}
                  style={{ width: `${watchedBarPercent}%` }}
                />
                <div
                  className={`absolute inset-y-0 left-0 rounded-full transition-all duration-100 ${
                    isUnlocked ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                  style={{ width: `${currentPercent}%` }}
                />
                <div
                  className="absolute top-[-3px] bottom-[-3px] w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)] z-10"
                  style={{ left: `${requiredPercent}%` }}
                  title={`${requiredPercent}% Required Threshold`}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer"
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 translate-x-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer"
                    aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                  >
                    {isMuted ? <VolumeX className="w-4 h-4 text-amber-300" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <span className="text-xs font-mono text-gray-200 ml-1">
                    {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
                  </span>
                </div>

                <div className="text-[11px] font-medium text-right">
                  {seekWarning ? (
                    <span className="text-amber-300 font-semibold">{seekWarning}</span>
                  ) : isUnlocked ? (
                    <span className="text-emerald-300 font-semibold">Requirement met! You can now close.</span>
                  ) : (
                    <span className="text-gray-300">Watch {remainingPercent}% more to unlock close</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Embed Fallback Tap-Through Link (for YouTube / Vimeo / Loom) */}
          {!isDirect && videoInfo && (
            <div className="mt-2.5 flex items-center justify-center w-full">
              <a
                href={getAbsoluteUrl(videoInfo.directUrl || fallbackLink)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-white/10 hover:bg-white/20 active:bg-white/30 text-white/90 hover:text-white text-xs font-medium rounded-full transition-all border border-white/15 active:scale-95 shadow-sm min-h-[44px]"
              >
                <ExternalLink size={13} />
                <span>
                  Tap here if video is blocked by {videoInfo.platformName || 'provider'}
                </span>
              </a>
            </div>
          )}
        </div>
      </main>
      
      {/* Bottom Actions Footer - Safe Area compliant */}
      <footer 
        style={{ 
          paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 14px)',
          paddingLeft: 'max(env(safe-area-inset-left, 0px), 16px)',
          paddingRight: 'max(env(safe-area-inset-right, 0px), 16px)'
        }}
        className="relative z-50 p-3 sm:p-4 bg-black/90 sm:bg-black/75 backdrop-blur-lg border-t border-white/10 flex items-center justify-center shrink-0 w-full"
      >
        {canClose ? (
          <button
            type="button"
            onClick={attemptClose}
            className="min-h-[44px] px-10 py-2.5 bg-white hover:bg-gray-100 active:bg-gray-200 text-black text-xs sm:text-sm font-bold rounded-full transition-all shadow-lg active:scale-95 cursor-pointer inline-flex items-center gap-2"
          >
            {requiresWatch && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
            <span>Done</span>
          </button>
        ) : (
          <button
            type="button"
            disabled
            className="min-h-[44px] px-7 py-2.5 bg-white/10 text-white/60 border border-white/15 text-xs sm:text-sm font-semibold rounded-full cursor-not-allowed inline-flex items-center gap-2"
          >
            <Lock className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Watch {remainingPercent}% more to close ({watchPercent}% / {requiredPercent}%)
            </span>
          </button>
        )}
      </footer>
    </div>,
    document.body
  );
};

export default VideoModal;

