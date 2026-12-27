import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { X, Loader2, Sparkles, PartyPopper } from 'lucide-react';
import { useClaimLifetimeReward } from '@/hooks/useLifetimeRewards';

const CONFETTI_PIECES = Array.from({ length: 24 }, (_, i) => ({
  id: i,
  left: `${8 + ((i * 37) % 84)}%`,
  delay: `${(i % 6) * 0.08}s`,
  duration: `${1.1 + (i % 4) * 0.25}s`,
  color: ['#9333EA', '#F59E0B', '#10B981', '#EC4899', '#3B82F6', '#A855F7'][i % 6],
  rotate: `${(i * 45) % 360}deg`,
  size: i % 3 === 0 ? 10 : 7,
}));

const formatGhs = (value) => {
  const num = Number(value) || 0;
  return Number.isInteger(num) ? `GH₵${num}` : `GH₵${num.toFixed(2)}`;
};

const LifetimeRewardModal = ({ isOpen, onClose, progress }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const claimMutation = useClaimLifetimeReward();
  const [celebrationAmount, setCelebrationAmount] = useState(null);

  const tiers = useMemo(() => progress?.tiers || [], [progress]);
  const totalDeposited = Number(progress?.total_deposited || 0);

  // Show only one tier at a time: the first unclaimed tier
  const currentTier = useMemo(
    () => tiers.find((t) => !t.claimed) || null,
    [tiers]
  );

  useEffect(() => {
    if (!celebrationAmount) return;
    const timer = setTimeout(() => {
      setCelebrationAmount(null);
      if (!currentTier) onClose();
    }, 3200);
    return () => clearTimeout(timer);
  }, [celebrationAmount, currentTier, onClose]);

  useEffect(() => {
    if (!isOpen) setCelebrationAmount(null);
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !progress) return null;
  if (!currentTier && celebrationAmount === null) return null;

  const targetAmount = Number(currentTier?.target_amount || 0);
  const amountToGo = Math.max(targetAmount - totalDeposited, 0);
  const progressPercent =
    targetAmount > 0 ? Math.min(100, Math.round((totalDeposited / targetAmount) * 100)) : 0;

  const isClaimable = Boolean(currentTier?.unlocked && !currentTier?.claimed);

  const handleDepositNow = () => {
    onClose();
    if (location.pathname === '/dashboard') {
      const depositSection = document.getElementById('deposit-section');
      if (depositSection) {
        depositSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    navigate('/dashboard', { state: { scrollToDeposit: true } });
  };

  const handleClaim = () => {
    if (!currentTier || !isClaimable) return;
    claimMutation.mutate(currentTier.id, {
      onSuccess: (data) => {
        setCelebrationAmount(data?.reward_amount ?? currentTier.reward_amount);
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] animate-in fade-in duration-200 cursor-default"
      onClick={onClose}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Lifetime Deposit Rewards"
    >
      <div
        className="relative w-full sm:max-w-[420px] bg-white rounded-t-[28px] sm:rounded-[28px] px-6 pt-3 pb-7 shadow-2xl animate-in slide-in-from-bottom-6 sm:zoom-in-95 duration-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Confetti Celebration Overlay */}
        {celebrationAmount !== null && (
          <>
            <style>{`
              @keyframes lr-confetti-fall {
                0% { transform: translateY(-20px) rotate(0deg) scale(0.8); opacity: 1; }
                75% { opacity: 1; }
                100% { transform: translateY(320px) rotate(540deg) scale(1); opacity: 0; }
              }
              @keyframes lr-pop-in {
                0% { transform: scale(0.5); opacity: 0; }
                60% { transform: scale(1.08); opacity: 1; }
                100% { transform: scale(1); opacity: 1; }
              }
            `}</style>
            <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
              {CONFETTI_PIECES.map((p) => (
                <span
                  key={p.id}
                  style={{
                    position: 'absolute',
                    top: '-10px',
                    left: p.left,
                    width: `${p.size}px`,
                    height: `${p.size * 0.6}px`,
                    backgroundColor: p.color,
                    borderRadius: '2px',
                    transform: `rotate(${p.rotate})`,
                    animation: `lr-confetti-fall ${p.duration} cubic-bezier(0.22, 1, 0.36, 1) ${p.delay} forwards`,
                  }}
                />
              ))}
            </div>
            <div className="absolute inset-0 z-10 bg-white/95 backdrop-blur-sm flex flex-col items-center justify-center px-6 text-center">
              <div
                style={{ animation: 'lr-pop-in 0.45s ease-out forwards' }}
                className="w-16 h-16 rounded-full bg-gradient-to-br from-purple-500 to-violet-600 text-amber-300 flex items-center justify-center shadow-lg shadow-purple-500/30 mb-4"
              >
                <PartyPopper className="w-8 h-8" />
              </div>
              <h3 className="text-2xl font-extrabold text-gray-900 tracking-tight">
                +{formatGhs(celebrationAmount)} Claimed!
              </h3>
              <p className="text-sm text-gray-500 mt-1.5 mb-6">
                Your bonus has been added to your wallet balance.
              </p>
              <button
                type="button"
                onClick={() => {
                  setCelebrationAmount(null);
                  if (!currentTier) onClose();
                }}
                className="px-7 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-sm shadow-md shadow-purple-500/25 transition-all"
              >
                Awesome!
              </button>
            </div>
          </>
        )}
        {/* Top drag handle pill */}
        <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-3" />

        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close rewards modal"
          className="absolute top-4 right-4 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Headline */}
        <div className="text-center mt-2 mb-5">
          {isClaimable ? (
            <>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-100 text-purple-700 text-xs font-semibold mb-2">
                <Sparkles className="w-3.5 h-3.5" />
                Milestone Unlocked
              </div>
              <h2 className="text-[24px] font-extrabold text-gray-900 tracking-tight">
                +{formatGhs(currentTier.reward_amount)} ready to claim
              </h2>
            </>
          ) : (
            <h2 className="text-[24px] font-extrabold text-gray-900 tracking-tight">
              {formatGhs(amountToGo)} to go
            </h2>
          )}
        </div>

        {/* Progress Bar */}
        <div className="mb-6">
          <div className="w-full h-2.5 bg-purple-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-purple-600 to-violet-500 rounded-full transition-all duration-500 ease-out"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between mt-2 text-xs font-medium text-gray-500">
            <span>{formatGhs(Math.min(totalDeposited, targetAmount))}</span>
            <span>{formatGhs(targetAmount)}</span>
          </div>
        </div>

        {/* Current Milestone Tier Card (one at a time) */}
        {currentTier && (
          <div className="mb-6">
            <div className="relative flex flex-col items-center justify-center rounded-2xl py-5 px-4 border-2 border-purple-500 bg-purple-50/40 shadow-sm text-center">
              {isClaimable && (
                <span className="absolute -top-2.5 right-3 px-2.5 py-0.5 rounded-full bg-purple-600 text-white text-[10px] font-bold uppercase tracking-wide shadow-sm">
                  Ready to Claim
                </span>
              )}
              <span className="text-sm font-bold text-gray-800">
                Deposit {formatGhs(currentTier.target_amount)}
              </span>
              <span className="text-2xl font-extrabold text-purple-600 mt-1">
                Get {formatGhs(currentTier.reward_amount)} FREE
              </span>
            </div>
          </div>
        )}

        {/* Primary CTA */}
        {isClaimable ? (
          <button
            type="button"
            disabled={claimMutation.isPending}
            onClick={handleClaim}
            className="w-full py-3.5 px-5 rounded-xl bg-purple-600 hover:bg-purple-700 active:scale-[0.99] text-white font-semibold text-base shadow-md shadow-purple-500/25 transition-all flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {claimMutation.isPending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Claiming...
              </>
            ) : (
              <>
                Claim +{formatGhs(currentTier.reward_amount)}
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleDepositNow}
            className="w-full py-3.5 px-5 rounded-xl bg-purple-600 hover:bg-purple-700 active:scale-[0.99] text-white font-semibold text-base shadow-md shadow-purple-500/25 transition-all"
          >
            Deposit now
          </button>
        )}
      </div>
    </div>
  );
};

export default LifetimeRewardModal;
