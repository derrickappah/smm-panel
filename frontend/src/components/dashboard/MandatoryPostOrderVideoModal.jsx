import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Lock,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  RotateCcw,
  X,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  MANDATORY_WATCH_THRESHOLD,
  advanceFurthestWatchedTime,
  computeWatchProgress,
  evaluateSeekTarget,
  formatVideoTime,
} from '@/lib/postOrderVideoProgress';

const SYNC_INTERVAL_MS = 3000;

const MandatoryPostOrderVideoModal = ({
  watch,
  onSaveProgress,
  onDismissFailed,
  onCompletedClose,
}) => {
  const videoRef = useRef(null);
  const progressBarRef = useRef(null);
  const furthestWatchedRef = useRef(Number(watch?.watched_seconds || 0));
  const lastTickTimeRef = useRef(Number(watch?.watched_seconds || 0));
  const lastSyncedSecondsRef = useRef(Number(watch?.watched_seconds || 0));
  const lastSyncTimestampRef = useRef(0);
  const completionSyncedRef = useRef(Boolean(watch?.completed));
  const hasRestoredInitialTimeRef = useRef(false);

  const [duration, setDuration] = useState(Number(watch?.duration_seconds || 0));
  const [currentTime, setCurrentTime] = useState(Number(watch?.watched_seconds || 0));
  const [furthestWatched, setFurthestWatched] = useState(Number(watch?.watched_seconds || 0));
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [seekWarning, setSeekWarning] = useState('');
  const [isClosing, setIsClosing] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(
    Boolean(watch?.completed) || Number(watch?.max_progress || 0) >= MANDATORY_WATCH_THRESHOLD
  );

  // Reset refs when the active watch item changes
  useEffect(() => {
    if (!watch) return;
    const initialWatched = Number(watch.watched_seconds || 0);
    const initialDuration = Number(watch.duration_seconds || 0);
    const alreadyDone =
      Boolean(watch.completed) || Number(watch.max_progress || 0) >= MANDATORY_WATCH_THRESHOLD;

    furthestWatchedRef.current = initialWatched;
    lastTickTimeRef.current = initialWatched;
    lastSyncedSecondsRef.current = initialWatched;
    lastSyncTimestampRef.current = 0;
    completionSyncedRef.current = alreadyDone;
    hasRestoredInitialTimeRef.current = false;

    setDuration(initialDuration);
    setCurrentTime(initialWatched);
    setFurthestWatched(initialWatched);
    setIsPlaying(false);
    setIsMuted(false);
    setIsBuffering(true);
    setNeedsTapToPlay(false);
    setHasError(false);
    setErrorMessage('');
    setRetryCount(0);
    setSeekWarning('');
    setIsClosing(false);
    setIsUnlocked(alreadyDone);
  }, [watch?.id]);

  // Lock body scroll & block Escape while locked
  useEffect(() => {
    if (!watch) return undefined;
    const prevOverflow = document.body.style.overflow;
    const prevTouchAction = document.body.style.touchAction;
    document.body.style.overflow = 'hidden';
    document.body.style.touchAction = 'none';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!isUnlocked) {
          e.preventDefault();
          e.stopPropagation();
          setSeekWarning('Please watch at least 90% of the video before closing.');
        } else {
          onCompletedClose?.(watch.id);
        }
      }
    };

    const handleBeforeUnload = (e) => {
      if (!isUnlocked) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.body.style.overflow = prevOverflow || '';
      document.body.style.touchAction = prevTouchAction || '';
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [watch, isUnlocked, onCompletedClose]);

  // Clear transient seek warning after 2.5s
  useEffect(() => {
    if (!seekWarning) return undefined;
    const timer = setTimeout(() => setSeekWarning(''), 2500);
    return () => clearTimeout(timer);
  }, [seekWarning]);

  const syncProgressToServer = useCallback(
    async (watchedSec, durSec, force = false) => {
      if (!watch?.id || !onSaveProgress) return null;
      const now = Date.now();
      if (!force && now - lastSyncTimestampRef.current < SYNC_INTERVAL_MS) {
        return null;
      }
      if (!force && watchedSec <= lastSyncedSecondsRef.current + 0.5) {
        return null;
      }

      lastSyncTimestampRef.current = now;
      lastSyncedSecondsRef.current = Math.max(lastSyncedSecondsRef.current, watchedSec);
      const updated = await onSaveProgress({
        watchId: watch.id,
        watchedSeconds: watchedSec,
        durationSeconds: durSec,
      });
      if (updated?.completed) {
        completionSyncedRef.current = true;
        setIsUnlocked(true);
      }
      return updated;
    },
    [watch?.id, onSaveProgress]
  );

  const attemptAutoplay = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;

    try {
      video.muted = false;
      setIsMuted(false);
      await video.play();
      setNeedsTapToPlay(false);
      setIsPlaying(true);
    } catch (err) {
      if (err?.name === 'NotAllowedError') {
        // Browser blocked unmuted autoplay: fall back to muted autoplay so it starts immediately
        try {
          video.muted = true;
          setIsMuted(true);
          await video.play();
          setNeedsTapToPlay(false);
          setIsPlaying(true);
        } catch {
          setNeedsTapToPlay(true);
          setIsPlaying(false);
        }
      } else if (err?.name !== 'AbortError') {
        console.warn('[MandatoryVideo] Autoplay warning:', err);
      }
    }
  }, []);

  const handleLoadedMetadata = (e) => {
    const video = e.currentTarget;
    setIsBuffering(false);
    const mediaDuration = Number.isFinite(video.duration) ? video.duration : 0;
    if (mediaDuration > 0) {
      setDuration(mediaDuration);
    }

    // Resume from previously persisted watched time (clamped safely below end)
    if (!hasRestoredInitialTimeRef.current && furthestWatchedRef.current > 0 && mediaDuration > 0) {
      hasRestoredInitialTimeRef.current = true;
      const resumeAt = Math.min(furthestWatchedRef.current, Math.max(0, mediaDuration - 1));
      try {
        video.currentTime = resumeAt;
        lastTickTimeRef.current = resumeAt;
      } catch {
        // Ignore seek errors before ready
      }
    }

    if (mediaDuration > 0 && computeWatchProgress(furthestWatchedRef.current, mediaDuration) >= MANDATORY_WATCH_THRESHOLD) {
      setIsUnlocked(true);
    }

    attemptAutoplay();
  };

  const handleTimeUpdate = (e) => {
    const video = e.currentTarget;
    const nowTime = video.currentTime || 0;
    const totalDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;

    // Enforce normal 1x playback rate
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
      const progress = computeWatchProgress(furthestWatchedRef.current, totalDuration);
      if (progress >= MANDATORY_WATCH_THRESHOLD) {
        if (!isUnlocked) {
          setIsUnlocked(true);
        }
        if (!completionSyncedRef.current) {
          completionSyncedRef.current = true;
          syncProgressToServer(furthestWatchedRef.current, totalDuration, true);
          return;
        }
      }
      syncProgressToServer(furthestWatchedRef.current, totalDuration, false);
    }
  };

  const enforceAntiSkip = (video) => {
    if (!video || isUnlocked) return;
    const { allowed, clampedTime } = evaluateSeekTarget(video.currentTime, furthestWatchedRef.current);
    if (!allowed) {
      video.currentTime = clampedTime;
      lastTickTimeRef.current = clampedTime;
      setCurrentTime(clampedTime);
      setSeekWarning('Fast-forwarding is disabled until 90% is watched.');
    } else {
      lastTickTimeRef.current = video.currentTime;
    }
  };

  const handleSeeking = (e) => {
    enforceAntiSkip(e.currentTarget);
  };

  const handleSeeked = (e) => {
    enforceAntiSkip(e.currentTarget);
  };

  const handleRateChange = (e) => {
    const video = e.currentTarget;
    if (video.playbackRate !== 1) {
      video.playbackRate = 1;
      setSeekWarning('Playback speed is locked to 1x.');
    }
  };

  const handleEnded = (e) => {
    const video = e.currentTarget;
    const totalDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    setIsPlaying(false);
    if (totalDuration > 0) {
      furthestWatchedRef.current = Math.max(furthestWatchedRef.current, totalDuration);
      setFurthestWatched(furthestWatchedRef.current);
      setIsUnlocked(true);
      syncProgressToServer(furthestWatchedRef.current, totalDuration, true);
    }
  };

  const handleVideoError = (e) => {
    const mediaError = e.currentTarget?.error;
    let msg = 'Unable to load this video.';
    if (mediaError?.code === 2) msg = 'Network connection interrupted while loading the video.';
    else if (mediaError?.code === 3) msg = 'Video decoding error in your browser.';
    else if (mediaError?.code === 4) msg = 'Video file is unavailable or format is not supported.';
    setErrorMessage(msg);
    setHasError(true);
    setIsBuffering(false);
    setIsPlaying(false);
  };

  const handleRetry = () => {
    setHasError(false);
    setErrorMessage('');
    setIsBuffering(true);
    setRetryCount((c) => c + 1);
    setTimeout(() => {
      if (videoRef.current) {
        videoRef.current.load();
        attemptAutoplay();
      }
    }, 50);
  };

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().then(() => {
        setNeedsTapToPlay(false);
        setIsPlaying(true);
      }).catch(() => {});
    } else {
      video.pause();
      setIsPlaying(false);
      if (duration > 0) {
        syncProgressToServer(furthestWatchedRef.current, duration, true);
      }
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
      setSeekWarning('You can rewind, but skipping ahead is locked until 90% is watched.');
    }
  };

  const handleCloseAfterCompletion = async () => {
    if (!isUnlocked || isClosing) return;
    setIsClosing(true);
    try {
      if (duration > 0) {
        await syncProgressToServer(
          Math.max(furthestWatchedRef.current, duration * MANDATORY_WATCH_THRESHOLD),
          duration,
          true
        );
      }
      onCompletedClose?.(watch.id);
    } finally {
      setIsClosing(false);
    }
  };

  const handleDismissOnError = async () => {
    if (!hasError || retryCount < 1 || isClosing) return;
    setIsClosing(true);
    try {
      await onDismissFailed?.(watch.id);
    } finally {
      setIsClosing(false);
    }
  };

  if (!watch) return null;

  const watchRatio = computeWatchProgress(furthestWatched, duration);
  const watchPercent = Math.min(100, Math.round(watchRatio * 100));
  const remainingPercent = Math.max(0, 90 - watchPercent);
  const currentPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const watchedBarPercent = Math.min(100, watchRatio * 100);

  return createPortal(
    <div
      className="fixed inset-0 z-[100000] h-[100dvh] w-full flex flex-col justify-between bg-black/95 backdrop-blur-md select-none overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={watch.video_title || 'Mandatory Order Video'}
    >
      {/* Top Header */}
      <header className="relative z-20 flex items-center justify-between px-4 sm:px-6 py-3 bg-black/90 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isUnlocked ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-400/30' : 'bg-amber-500/20 text-amber-400 border border-amber-400/30'}`}>
            {isUnlocked ? <CheckCircle2 className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <h2 className="text-white text-sm sm:text-base font-bold truncate">
              {watch.video_title || 'Important Order Video'}
            </h2>
            <p className="text-[11px] text-gray-400 truncate">
              Order #{String(watch.order_id).slice(0, 12).toUpperCase()} • {isUnlocked ? '90% watched — unlocked' : 'Must watch 90% to close'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold border ${
              isUnlocked
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                : 'bg-amber-500/20 text-amber-300 border-amber-400/40'
            }`}
          >
            {watchPercent}% / 90%
          </span>

          {isUnlocked && (
            <button
              type="button"
              onClick={handleCloseAfterCompletion}
              disabled={isClosing}
              className="w-10 h-10 flex items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
              aria-label="Close video"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </header>

      {/* Main Video Container */}
      <main className="relative flex-1 min-h-0 flex flex-col items-center justify-center p-3 sm:p-6">
        <div className="w-full max-w-md flex flex-col items-center gap-3">
          <div className="relative h-[62dvh] sm:h-[68dvh] max-w-full aspect-[9/16] rounded-2xl overflow-hidden bg-black ring-1 ring-white/20 shadow-2xl flex items-center justify-center">
            {hasError ? (
              <div className="flex flex-col items-center justify-center p-6 text-center text-white max-w-md">
                <div className="w-12 h-12 rounded-full bg-red-500/20 border border-red-500/30 flex items-center justify-center text-red-400 mb-3">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <p className="text-sm font-bold mb-1">Video Playback Error</p>
                <p className="text-xs text-gray-300 mb-4">{errorMessage}</p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <Button
                    type="button"
                    onClick={handleRetry}
                    className="bg-white text-black hover:bg-gray-200 rounded-full text-xs font-bold px-5"
                  >
                    <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                    Retry Video
                  </Button>
                  {retryCount >= 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleDismissOnError}
                      disabled={isClosing}
                      className="border-white/30 text-white hover:bg-white/10 rounded-full text-xs font-semibold px-5"
                    >
                      Dismiss (Video Unavailable)
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <video
                  key={`${watch.id}-${watch.video_url}-${retryCount}`}
                  ref={videoRef}
                  src={watch.video_url}
                  playsInline
                  webkit-playsinline="true"
                  preload="auto"
                  disablePictureInPicture
                  controlsList="nodownload noplaybackrate"
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={togglePlayPause}
                  onLoadStart={() => setIsBuffering(true)}
                  onLoadedMetadata={handleLoadedMetadata}
                  onCanPlay={() => setIsBuffering(false)}
                  onWaiting={() => setIsBuffering(true)}
                  onPlaying={() => {
                    setIsBuffering(false);
                    setIsPlaying(true);
                    setNeedsTapToPlay(false);
                  }}
                  onPause={() => setIsPlaying(false)}
                  onTimeUpdate={handleTimeUpdate}
                  onSeeking={handleSeeking}
                  onSeeked={handleSeeked}
                  onRateChange={handleRateChange}
                  onEnded={handleEnded}
                  onError={handleVideoError}
                  className="w-full h-full object-contain bg-black cursor-pointer"
                />

                {isBuffering && !needsTapToPlay && (
                  <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/50 pointer-events-none gap-2 text-white">
                    <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
                    <span className="text-xs font-medium">Loading order video...</span>
                  </div>
                )}

                {needsTapToPlay && (
                  <button
                    type="button"
                    onClick={attemptAutoplay}
                    className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 gap-3 text-white cursor-pointer"
                  >
                    <div className="w-16 h-16 rounded-full bg-amber-500 hover:bg-amber-400 flex items-center justify-center shadow-xl">
                      <Play className="w-8 h-8 fill-current translate-x-0.5 text-black" />
                    </div>
                    <span className="text-xs sm:text-sm font-bold bg-black/70 px-4 py-1.5 rounded-full border border-white/20">
                      Tap to Play Mandatory Video
                    </span>
                  </button>
                )}

                {isMuted && isPlaying && !needsTapToPlay && (
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold shadow-lg cursor-pointer animate-pulse"
                  >
                    <VolumeX className="w-4 h-4" />
                    <span>Tap to Unmute</span>
                  </button>
                )}
              </>
            )}
          </div>

          {/* Custom Anti-Skip Player Controls */}
          {!hasError && (
            <div className="w-full bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl px-4 py-3 space-y-2.5 text-white">
              {/* Custom Progress Bar (Rewind allowed, Forward-skip locked until 90%) */}
              <div
                ref={progressBarRef}
                onClick={handleProgressBarClick}
                className="relative h-3 w-full bg-white/15 rounded-full cursor-pointer overflow-visible group"
                title={isUnlocked ? 'Seek anywhere' : 'Rewind allowed; forward skipping is disabled until 90%'}
              >
                {/* Furthest watched fill */}
                <div
                  className={`absolute inset-y-0 left-0 rounded-full transition-all duration-200 ${
                    isUnlocked ? 'bg-emerald-500/45' : 'bg-amber-400/35'
                  }`}
                  style={{ width: `${watchedBarPercent}%` }}
                />
                {/* Current playhead fill */}
                <div
                  className={`absolute inset-y-0 left-0 rounded-full transition-all duration-100 ${
                    isUnlocked ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                  style={{ width: `${currentPercent}%` }}
                />
                {/* 90% Unlock Marker */}
                <div
                  className="absolute top-[-3px] bottom-[-3px] w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)] z-10"
                  style={{ left: '90%' }}
                  title="90% Required Threshold"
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
        </div>
      </main>

      {/* Bottom Footer */}
      <footer className="relative z-20 px-4 sm:px-6 py-3.5 bg-black/90 border-t border-white/10 flex items-center justify-center shrink-0">
        {isUnlocked ? (
          <Button
            type="button"
            onClick={handleCloseAfterCompletion}
            disabled={isClosing}
            className="min-h-[44px] px-8 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm shadow-lg shadow-emerald-500/30 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4 mr-2" />
            {isClosing ? 'Closing...' : 'Close & Continue'}
          </Button>
        ) : (
          <Button
            type="button"
            disabled
            className="min-h-[44px] px-7 rounded-full bg-white/10 text-white/60 border border-white/15 font-semibold text-xs sm:text-sm cursor-not-allowed"
          >
            <Lock className="w-4 h-4 mr-2 text-amber-400" />
            Watch {remainingPercent}% more to close ({watchPercent}% / 90%)
          </Button>
        )}
      </footer>
    </div>,
    document.body
  );
};

export default MandatoryPostOrderVideoModal;
