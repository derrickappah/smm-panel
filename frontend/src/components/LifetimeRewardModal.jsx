import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { X, Check, Loader2, Sparkles } from 'lucide-react';
import { useClaimLifetimeReward } from '@/hooks/useLifetimeRewards';

const formatGhs = (value) => {
  const num = Number(value) || 0;
  return Number.isInteger(num) ? `GH₵${num}` : `GH₵${num.toFixed(2)}`;
};

const LifetimeRewardModal = ({ isOpen, onClose, progress }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const claimMutation = useClaimLifetimeReward();
  const [selectedTierId, setSelectedTierId] = useState(null);

  const tiers = useMemo(() => progress?.tiers || [], [progress]);
  const totalDeposited = Number(progress?.total_deposited || 0);
  const nextTier = progress?.next_tier || null;

  // Find first claimable (unlocked & unclaimed) tier
  const firstClaimableTier = useMemo(
    () => tiers.find((t) => t.unlocked && !t.claimed) || null,
    [tiers]
  );

  // Sync selected tier whenever modal opens or tiers update
  useEffect(() => {
    if (!isOpen) return;
    if (firstClaimableTier) {
      setSelectedTierId(firstClaimableTier.id);
    } else if (nextTier) {
      setSelectedTierId(nextTier.id);
    } else if (tiers.length > 0) {
      setSelectedTierId(tiers[0].id);
    }
  }, [isOpen, firstClaimableTier, nextTier, tiers]);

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

  const activeTier =
    tiers.find((t) => t.id === selectedTierId) ||
    firstClaimableTier ||
    nextTier ||
    tiers[0];

  const targetAmount = Number(activeTier?.target_amount || nextTier?.target_amount || 0);
  const amountToGo = Math.max(targetAmount - totalDeposited, 0);
  const progressPercent =
    targetAmount > 0 ? Math.min(100, Math.round((totalDeposited / targetAmount) * 100)) : 0;

  const isSelectedClaimable = Boolean(activeTier?.unlocked && !activeTier?.claimed);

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
    const tierToClaim = isSelectedClaimable ? activeTier : firstClaimableTier;
    if (!tierToClaim) return;
    claimMutation.mutate(tierToClaim.id);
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
        className="relative w-full sm:max-w-[420px] bg-white rounded-t-[28px] sm:rounded-[28px] px-6 pt-3 pb-7 shadow-2xl animate-in slide-in-from-bottom-6 sm:zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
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
          {isSelectedClaimable ? (
            <>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-100 text-purple-700 text-xs font-semibold mb-2">
                <Sparkles className="w-3.5 h-3.5" />
                Milestone Unlocked
              </div>
              <h2 className="text-[24px] font-extrabold text-gray-900 tracking-tight">
                +{formatGhs(activeTier.reward_amount)} ready to claim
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

        {/* Milestone Tier Cards */}
        <div className="grid grid-cols-2 gap-3 mb-6 max-h-[240px] overflow-y-auto pr-0.5">
          {tiers.map((tier) => {
            const isSelected = activeTier?.id === tier.id;
            const isClaimable = tier.unlocked && !tier.claimed;
            const isClaimed = tier.claimed;

            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => setSelectedTierId(tier.id)}
                className={[
                  'relative flex flex-col items-center justify-center rounded-2xl py-4 px-3 border-2 transition-all text-center',
                  isClaimed
                    ? 'border-emerald-200 bg-emerald-50/50 opacity-75'
                    : isSelected || isClaimable
                      ? 'border-purple-500 bg-purple-50/40 shadow-sm'
                      : 'border-gray-200 bg-white hover:border-purple-200',
                ].join(' ')}
              >
                {isClaimed && (
                  <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                )}
                {isClaimable && !isClaimed && (
                  <span className="absolute -top-2 right-2 px-2 py-0.5 rounded-full bg-purple-600 text-white text-[10px] font-bold uppercase tracking-wide shadow-sm">
                    Claim
                  </span>
                )}
                <span className="text-sm font-bold text-gray-800">
                  {formatGhs(tier.target_amount)}
                </span>
                <span className="text-lg font-extrabold text-purple-600 mt-1">
                  + {formatGhs(tier.reward_amount)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Primary CTA */}
        {isSelectedClaimable || firstClaimableTier ? (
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
                Claim +{formatGhs((isSelectedClaimable ? activeTier : firstClaimableTier).reward_amount)}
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
