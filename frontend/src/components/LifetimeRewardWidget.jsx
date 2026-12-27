import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Gift } from 'lucide-react';
import { useLifetimeRewards } from '@/hooks/useLifetimeRewards';
import LifetimeRewardModal from './LifetimeRewardModal';

const HIDDEN_PATHS = ['/support', '/auth', '/login', '/register', '/reset-password'];

const trackGiftIconClick = (user, unclaimedCount) => {
  try {
    if (typeof window === 'undefined') return;
    fetch('/api/auth/log-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        action_type: 'lifetime_reward_icon_click',
        description: 'Clicked floating lifetime reward gift icon',
        severity: 'info',
        user_id: user?.id || null,
        metadata: {
          icon: 'lifetime_reward_gift',
          user_id: user?.id || null,
          email: user?.email || null,
          unclaimed_count: unclaimedCount,
          path: window.location.pathname,
        },
      }),
    }).catch(() => {});
  } catch {
    // Non-blocking telemetry
  }
};

const LifetimeRewardWidget = ({ user, isDragging = false, hasDragged = false }) => {
  const location = useLocation();
  const [isModalOpen, setIsModalOpen] = useState(false);

  const isHiddenRoute =
    location.pathname.startsWith('/admin') ||
    HIDDEN_PATHS.some((p) => location.pathname === p);

  const shouldFetch = Boolean(user?.id) && !isHiddenRoute;
  const { data: progress } = useLifetimeRewards(shouldFetch);

  if (!shouldFetch || !progress) return null;
  if (!progress.enabled) return null;
  if (!Array.isArray(progress.tiers) || progress.tiers.length === 0) return null;
  // Hide completely once all active tiers have been claimed (unless modal is currently open showing celebration)
  if (progress.all_claimed && !isModalOpen) return null;

  const unclaimedCount = Number(progress.unclaimed_count || 0);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (!hasDragged) {
            trackGiftIconClick(user, unclaimedCount);
            setIsModalOpen(true);
          }
        }}
        aria-label="Open Lifetime Deposit Rewards"
        title="Lifetime Deposit Rewards"
        style={{
          cursor: isDragging ? 'grabbing' : 'pointer',
          width: '56px',
          height: '56px',
        }}
        className="group relative rounded-full bg-gradient-to-br from-purple-600 to-violet-700 hover:from-purple-500 hover:to-violet-600 text-white shadow-lg shadow-purple-600/35 flex items-center justify-center transition-transform duration-200 hover:scale-105 active:scale-95 focus:outline-none focus:ring-2 focus:ring-purple-400 focus:ring-offset-2"
      >
        <Gift className="w-7 h-7 text-amber-300 drop-shadow-sm pointer-events-none select-none" strokeWidth={2.2} />

        {unclaimedCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white animate-bounce pointer-events-none">
            {unclaimedCount}
          </span>
        )}
      </button>

      <LifetimeRewardModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        progress={progress}
      />
    </>
  );
};

export default LifetimeRewardWidget;
