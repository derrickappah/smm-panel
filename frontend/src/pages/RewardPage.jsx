import React, { useState, useEffect, useMemo } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
    AlertCircle,
    ArrowLeft,
    ArrowRight,
    CheckCircle2,
    Clock,
    Eye,
    Gift,
    Heart,
    Loader2,
    Lock,
    RefreshCw,
    Unlock,
    Wallet,
} from 'lucide-react';
import Navbar from '@/components/Navbar';
import SEO from '@/components/SEO';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { supabase } from '@/lib/supabase';
import { useRewardEligibility } from '@/hooks/useRewardEligibility';
import { cn } from '@/lib/utils';
import posthog from '@/lib/posthog';

const TIKTOK_LINK_REGEX =
    /^(https?:\/\/)?((vm|vt|www)\.)?tiktok\.com\/(@[a-zA-Z0-9._-]+\/video\/\d+|[a-zA-Z0-9._-]+)/;

function getUtcResetCountdown() {
    const now = new Date();
    const nextReset = new Date(
        Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate() + 1,
            0,
            0,
            0
        )
    );
    const diff = Math.max(0, nextReset - now);
    return {
        hours: Math.floor(diff / (1000 * 60 * 60)),
        minutes: Math.floor((diff / (1000 * 60)) % 60),
        seconds: Math.floor((diff / 1000) % 60),
    };
}

const formatTwoDigits = (val) => String(val).padStart(2, '0');

const RewardPage = ({ user, onLogout }) => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [selectedTier, setSelectedTier] = useState(null);
    const [rewardType, setRewardType] = useState('likes');
    const [link, setLink] = useState('');
    const [linkError, setLinkError] = useState('');
    const [timeLeft, setTimeLeft] = useState(() => getUtcResetCountdown());

    const {
        data: eligibilityResponse,
        isLoading: checkingEligibility,
        isFetching,
        error: eligibilityError,
        refetch,
    } = useRewardEligibility(true);

    const eligibilityData = eligibilityResponse?.data;
    const tiers = useMemo(() => eligibilityData?.tiers || [], [eligibilityData]);
    const currentDeposit = Number(eligibilityData?.current || 0);

    useEffect(() => {
        const timer = setInterval(() => {
            setTimeLeft(getUtcResetCountdown());
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    const claimMutation = useMutation({
        mutationFn: async ({ personalLink, type, tierId }) => {
            const {
                data: { session },
                error: sessionError,
            } = await supabase.auth.getSession();
            if (sessionError || !session) throw new Error('Not authenticated');

            const { data, error } = await supabase.rpc('claim_reward_tier', {
                tier_id_param: tierId,
                link_param: personalLink,
                reward_type_param: type,
            });

            if (error) throw new Error(error.message || 'Failed to claim reward');
            return data;
        },
        onSuccess: (data, variables) => {
            posthog?.capture?.('reward_claimed', {
                reward_type: variables.type,
            });
            toast.success(data?.message || 'Reward claimed successfully.');
            queryClient.invalidateQueries({ queryKey: ['reward-eligibility'] });
            setLink('');
            setLinkError('');
            setSelectedTier(null);
        },
        onError: (error) => {
            toast.error(error.message || 'Unable to claim reward. Please try again.');
        },
    });

    const nextLockedTier = useMemo(
        () => tiers.find((t) => !t.isUnlocked),
        [tiers]
    );

    const unlockedUnclaimedCount = useMemo(
        () => tiers.filter((t) => t.isUnlocked && !t.isClaimed).length,
        [tiers]
    );

    const claimedCount = useMemo(
        () => tiers.filter((t) => t.isClaimed).length,
        [tiers]
    );

    const progressToNext = useMemo(() => {
        if (!nextLockedTier) return tiers.length > 0 ? 100 : 0;
        const required = parseFloat(nextLockedTier.required_amount) || 0;
        if (required <= 0) return 100;
        return Math.min((currentDeposit / required) * 100, 100);
    }, [nextLockedTier, currentDeposit, tiers.length]);

    const amountRemaining = useMemo(() => {
        if (!nextLockedTier) return 0;
        return Math.max(0, parseFloat(nextLockedTier.required_amount) - currentDeposit);
    }, [nextLockedTier, currentDeposit]);

    const handleOpenClaim = (tier) => {
        setSelectedTier(tier);
        setRewardType('likes');
        setLink('');
        setLinkError('');
    };

    const handleCloseDialog = (open) => {
        if (!open && !claimMutation.isPending) {
            setSelectedTier(null);
            setLink('');
            setLinkError('');
        }
    };

    const handleSubmitClaim = (e) => {
        e.preventDefault();
        const trimmed = link.trim();
        if (!trimmed) {
            setLinkError('Enter a TikTok video link to continue.');
            return;
        }
        if (!TIKTOK_LINK_REGEX.test(trimmed)) {
            setLinkError(
                'Enter a valid TikTok video URL (e.g. https://www.tiktok.com/@user/video/... or vt.tiktok.com/...).'
            );
            return;
        }
        if (!selectedTier) return;

        setLinkError('');
        claimMutation.mutate({
            personalLink: trimmed,
            type: rewardType,
            tierId: selectedTier.id,
        });
    };

    const handleGoToDeposit = () => {
        navigate('/dashboard', { state: { scrollToDeposit: true } });
    };

    return (
        <div className="min-h-screen bg-gray-50 text-gray-900">
            <SEO
                title="Daily Rewards"
                description="Track your daily deposit progress and claim free TikTok likes or views on BoostUp GH."
                canonical="/reward"
                noindex={true}
            />
            <Navbar user={user} onLogout={onLogout} />

            <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-24 md:pt-8 pb-16">
                {/* Page Header */}
                <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                    <div>
                        <button
                            type="button"
                            onClick={() => navigate('/dashboard')}
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-900 transition-colors mb-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                        >
                            <ArrowLeft className="w-4 h-4" />
                            Back to Dashboard
                        </button>
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">
                            Daily Rewards
                        </h1>
                        <p className="text-sm sm:text-base text-gray-600 mt-1 max-w-2xl">
                            Deposits made today unlock free TikTok likes or views. Tiers reset every day at 00:00 UTC.
                        </p>
                    </div>

                    <div
                        className="inline-flex items-center gap-2.5 self-start sm:self-auto bg-white border border-gray-200 rounded-lg px-3.5 py-2 text-sm shadow-sm"
                        aria-label="Time remaining until daily reset"
                    >
                        <Clock className="w-4 h-4 text-indigo-600 flex-shrink-0" />
                        <span className="text-gray-500 text-xs font-medium">Resets in</span>
                        <span className="font-mono font-semibold text-gray-900 tabular-nums">
                            {formatTwoDigits(timeLeft.hours)}:
                            {formatTwoDigits(timeLeft.minutes)}:
                            {formatTwoDigits(timeLeft.seconds)}
                        </span>
                    </div>
                </header>

                {/* Live Deposit Progress & Balance Strip */}
                <section
                    aria-label="Daily progress and wallet summary"
                    className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-8 reward-enter"
                >
                    <div className="lg:col-span-2 bg-white border border-gray-200 rounded-xl p-5 sm:p-6 shadow-sm flex flex-col justify-between gap-5">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                                <p className="text-sm font-medium text-gray-500">
                                    Today&apos;s Qualifying Deposits
                                </p>
                                {checkingEligibility ? (
                                    <div className="h-9 w-36 bg-gray-100 rounded-md animate-pulse mt-1" />
                                ) : (
                                    <p className="text-3xl font-bold tracking-tight text-gray-900 tabular-nums mt-0.5">
                                        GHS {currentDeposit.toFixed(2)}
                                    </p>
                                )}
                            </div>

                            {!checkingEligibility && tiers.length > 0 && (
                                <div className="flex items-center gap-2 text-xs font-medium">
                                    {unlockedUnclaimedCount > 0 ? (
                                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200">
                                            <Gift className="w-3.5 h-3.5" />
                                            {unlockedUnclaimedCount} ready to claim
                                        </span>
                                    ) : claimedCount === tiers.length ? (
                                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                                            <CheckCircle2 className="w-3.5 h-3.5" />
                                            All tiers claimed today
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-gray-100 text-gray-700 border border-gray-200">
                                            {claimedCount} of {tiers.length} claimed
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="space-y-2">
                            <Progress
                                value={checkingEligibility ? 0 : progressToNext}
                                className="h-2.5 bg-gray-100"
                                indicatorClassName="bg-indigo-600 transition-transform duration-300"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
                                {checkingEligibility ? (
                                    <span>Checking today&apos;s deposit progress...</span>
                                ) : nextLockedTier ? (
                                    <>
                                        <span>
                                            Deposit{' '}
                                            <strong className="font-semibold text-gray-900 tabular-nums">
                                                GHS {amountRemaining.toFixed(2)}
                                            </strong>{' '}
                                            more to unlock{' '}
                                            <strong className="font-semibold text-gray-900">
                                                {nextLockedTier.name}
                                            </strong>
                                        </span>
                                        <span className="tabular-nums text-gray-500">
                                            Target: GHS {parseFloat(nextLockedTier.required_amount).toFixed(2)}
                                        </span>
                                    </>
                                ) : tiers.length > 0 ? (
                                    <span className="text-emerald-700 font-medium">
                                        You&apos;ve unlocked every reward tier for today.
                                    </span>
                                ) : (
                                    <span>No active deposit targets right now.</span>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Wallet Balance & Quick Deposit */}
                    <div className="bg-white border border-gray-200 rounded-xl p-5 sm:p-6 shadow-sm flex flex-col justify-between gap-5">
                        <div>
                            <div className="flex items-center justify-between">
                                <p className="text-sm font-medium text-gray-500">Wallet Balance</p>
                                <Wallet className="w-4 h-4 text-gray-400" />
                            </div>
                            <p className="text-3xl font-bold tracking-tight text-gray-900 tabular-nums mt-1">
                                ₵{Number(user?.balance || 0).toFixed(2)}
                            </p>
                        </div>

                        <Button
                            onClick={handleGoToDeposit}
                            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg reward-press"
                        >
                            <span>Deposit Funds</span>
                            <ArrowRight className="w-4 h-4 ml-2" />
                        </Button>
                    </div>
                </section>

                {/* Reward Tiers Section */}
                <section aria-labelledby="tiers-heading" className="space-y-4">
                    <div className="flex items-center justify-between">
                        <h2
                            id="tiers-heading"
                            className="text-lg font-semibold text-gray-900"
                        >
                            Today&apos;s Reward Tiers
                        </h2>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => refetch()}
                            disabled={isFetching}
                            className="text-gray-600 hover:text-gray-900 h-8 px-2.5"
                        >
                            <RefreshCw
                                className={cn('w-3.5 h-3.5 mr-1.5', isFetching && 'animate-spin')}
                            />
                            Refresh
                        </Button>
                    </div>

                    {checkingEligibility ? (
                        <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-200">
                            {[1, 2, 3].map((idx) => (
                                <div
                                    key={idx}
                                    className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                                >
                                    <div className="flex items-center gap-3.5">
                                        <div className="w-10 h-10 rounded-lg bg-gray-100 animate-pulse" />
                                        <div className="space-y-2">
                                            <div className="h-4 w-32 bg-gray-100 rounded animate-pulse" />
                                            <div className="h-3 w-44 bg-gray-100 rounded animate-pulse" />
                                        </div>
                                    </div>
                                    <div className="h-9 w-28 bg-gray-100 rounded-lg animate-pulse" />
                                </div>
                            ))}
                        </div>
                    ) : eligibilityError ? (
                        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
                            <AlertCircle className="w-8 h-8 text-red-500 mx-auto mb-3" />
                            <h3 className="text-base font-semibold text-gray-900">
                                Couldn&apos;t load reward tiers
                            </h3>
                            <p className="text-sm text-gray-600 mt-1 max-w-md mx-auto">
                                {eligibilityError.message || 'Check your connection and try again.'}
                            </p>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => refetch()}
                                className="mt-4"
                            >
                                Try Again
                            </Button>
                        </div>
                    ) : tiers.length === 0 ? (
                        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
                            <Gift className="w-8 h-8 text-gray-400 mx-auto mb-3" />
                            <h3 className="text-base font-semibold text-gray-900">
                                No reward tiers active right now
                            </h3>
                            <p className="text-sm text-gray-600 mt-1 max-w-md mx-auto">
                                Daily deposit rewards are currently being updated. Check back shortly or contact support if you need help.
                            </p>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {tiers.map((tier, index) => {
                                const requiredAmount = parseFloat(tier.required_amount) || 0;
                                const likesCount = parseInt(tier.reward_likes, 10) || 0;
                                const viewsCount = parseInt(tier.reward_views, 10) || 0;
                                const isClaimed = Boolean(tier.isClaimed);
                                const isUnlocked = Boolean(tier.isUnlocked);

                                return (
                                    <div
                                        key={tier.id}
                                        style={{ animationDelay: `${Math.min(index * 40, 200)}ms` }}
                                        className={cn(
                                            'reward-enter reward-tier-row rounded-xl border p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4',
                                            isClaimed
                                                ? 'bg-emerald-50/40 border-emerald-200'
                                                : isUnlocked
                                                    ? 'bg-white border-indigo-200 shadow-sm reward-tier-unlocked'
                                                    : 'bg-white border-gray-200'
                                        )}
                                    >
                                        {/* Left: Status Icon + Tier Info */}
                                        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                                            <div
                                                className={cn(
                                                    'w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 border',
                                                    isClaimed
                                                        ? 'bg-emerald-100 border-emerald-200 text-emerald-700'
                                                        : isUnlocked
                                                            ? 'bg-indigo-50 border-indigo-200 text-indigo-600'
                                                            : 'bg-gray-100 border-gray-200 text-gray-500'
                                                )}
                                            >
                                                {isClaimed ? (
                                                    <CheckCircle2 className="w-5 h-5" />
                                                ) : isUnlocked ? (
                                                    <Unlock className="w-5 h-5" />
                                                ) : (
                                                    <Lock className="w-4 h-4" />
                                                )}
                                            </div>

                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <h3 className="text-base font-semibold text-gray-900">
                                                        {tier.name}
                                                    </h3>
                                                    <span className="text-xs font-medium text-gray-500 tabular-nums">
                                                        • Deposit GHS {requiredAmount.toFixed(2)}
                                                    </span>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-sm text-gray-700">
                                                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                                                        <Heart className="w-3.5 h-3.5 text-indigo-600" />
                                                        <strong className="font-semibold text-gray-900">
                                                            {likesCount.toLocaleString()}
                                                        </strong>{' '}
                                                        TikTok Likes
                                                    </span>
                                                    <span className="text-gray-300" aria-hidden="true">
                                                        or
                                                    </span>
                                                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                                                        <Eye className="w-3.5 h-3.5 text-indigo-600" />
                                                        <strong className="font-semibold text-gray-900">
                                                            {viewsCount.toLocaleString()}
                                                        </strong>{' '}
                                                        TikTok Views
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Right: Action / State */}
                                        <div className="flex items-center justify-end md:flex-shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-gray-100">
                                            {isClaimed ? (
                                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-100 px-3 py-1.5 rounded-md">
                                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                                    Claimed
                                                </span>
                                            ) : isUnlocked ? (
                                                <Button
                                                    type="button"
                                                    onClick={() => handleOpenClaim(tier)}
                                                    className="w-full sm:w-auto h-9 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg reward-press"
                                                >
                                                    Claim Reward
                                                    <ArrowRight className="w-4 h-4 ml-1.5" />
                                                </Button>
                                            ) : (
                                                <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
                                                    <span className="text-xs font-medium text-gray-500 tabular-nums">
                                                        GHS {Math.max(0, requiredAmount - currentDeposit).toFixed(2)} left
                                                    </span>
                                                    <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 bg-gray-100 border border-gray-200 px-2.5 py-1 rounded-md">
                                                        Locked
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>

                {/* Concise Rules Footer */}
                <section
                    aria-label="How daily rewards work"
                    className="mt-10 pt-6 border-t border-gray-200 grid grid-cols-1 sm:grid-cols-3 gap-6 text-sm"
                >
                    <div>
                        <h3 className="font-semibold text-gray-900">Cumulative daily deposits</h3>
                        <p className="text-gray-600 mt-1">
                            Every confirmed deposit you make today counts toward unlocking higher tiers before 00:00 UTC.
                        </p>
                    </div>
                    <div>
                        <h3 className="font-semibold text-gray-900">Choose Likes or Views</h3>
                        <p className="text-gray-600 mt-1">
                            Each unlocked tier can be claimed once per day for either free TikTok likes or free TikTok views.
                        </p>
                    </div>
                    <div>
                        <h3 className="font-semibold text-gray-900">Public TikTok link required</h3>
                        <p className="text-gray-600 mt-1">
                            Paste a public TikTok video URL when claiming so delivery starts immediately on your post.
                        </p>
                    </div>
                </section>
            </main>

            {/* Focused Claim Dialog */}
            <Dialog open={Boolean(selectedTier)} onOpenChange={handleCloseDialog}>
                <DialogContent className="sm:max-w-[460px] p-0 overflow-hidden bg-white border border-gray-200 shadow-xl rounded-xl">
                    {selectedTier && (
                        <>
                            <DialogHeader className="p-6 pb-4 border-b border-gray-100 text-left">
                                <DialogTitle className="text-lg font-semibold text-gray-900">
                                    Claim {selectedTier.name}
                                </DialogTitle>
                                <DialogDescription className="text-sm text-gray-600">
                                    Choose your reward type and paste the TikTok video link to boost.
                                </DialogDescription>
                            </DialogHeader>

                            <form onSubmit={handleSubmitClaim} className="p-6 pt-5 space-y-5">
                                <div className="space-y-2.5">
                                    <Label className="text-xs font-semibold text-gray-700 uppercase tracking-wide">
                                        Reward Type
                                    </Label>
                                    <div className="grid grid-cols-2 gap-3">
                                        <button
                                            type="button"
                                            onClick={() => setRewardType('likes')}
                                            className={cn(
                                                'flex flex-col items-start p-3.5 rounded-lg border text-left reward-press focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500',
                                                rewardType === 'likes'
                                                    ? 'bg-indigo-50/70 border-indigo-600 ring-1 ring-indigo-600'
                                                    : 'bg-white border-gray-200 hover:bg-gray-50'
                                            )}
                                        >
                                            <Heart
                                                className={cn(
                                                    'w-5 h-5 mb-2',
                                                    rewardType === 'likes'
                                                        ? 'text-indigo-600 fill-indigo-600'
                                                        : 'text-gray-400'
                                                )}
                                            />
                                            <span className="text-lg font-bold text-gray-900 tabular-nums">
                                                {parseInt(selectedTier.reward_likes, 10).toLocaleString()}
                                            </span>
                                            <span className="text-xs font-medium text-gray-600">
                                                Free TikTok Likes
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => setRewardType('views')}
                                            className={cn(
                                                'flex flex-col items-start p-3.5 rounded-lg border text-left reward-press focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500',
                                                rewardType === 'views'
                                                    ? 'bg-indigo-50/70 border-indigo-600 ring-1 ring-indigo-600'
                                                    : 'bg-white border-gray-200 hover:bg-gray-50'
                                            )}
                                        >
                                            <Eye
                                                className={cn(
                                                    'w-5 h-5 mb-2',
                                                    rewardType === 'views'
                                                        ? 'text-indigo-600'
                                                        : 'text-gray-400'
                                                )}
                                            />
                                            <span className="text-lg font-bold text-gray-900 tabular-nums">
                                                {parseInt(selectedTier.reward_views, 10).toLocaleString()}
                                            </span>
                                            <span className="text-xs font-medium text-gray-600">
                                                Free TikTok Views
                                            </span>
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label
                                        htmlFor="reward-tiktok-link"
                                        className="text-xs font-semibold text-gray-700 uppercase tracking-wide"
                                    >
                                        TikTok Video Link
                                    </Label>
                                    <Input
                                        id="reward-tiktok-link"
                                        type="url"
                                        placeholder="https://www.tiktok.com/@username/video/..."
                                        value={link}
                                        onChange={(e) => {
                                            setLink(e.target.value);
                                            if (linkError) setLinkError('');
                                        }}
                                        aria-invalid={Boolean(linkError)}
                                        className={cn(
                                            'h-11 bg-white',
                                            linkError && 'border-red-500 focus-visible:ring-red-500'
                                        )}
                                    />
                                    {linkError && (
                                        <p className="text-xs text-red-600" role="alert">
                                            {linkError}
                                        </p>
                                    )}
                                </div>

                                <div className="flex items-center justify-end gap-2.5 pt-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => handleCloseDialog(false)}
                                        disabled={claimMutation.isPending}
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={claimMutation.isPending || !link.trim()}
                                        className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-5 reward-press"
                                    >
                                        {claimMutation.isPending ? (
                                            <>
                                                <Loader2 className="w-4 h-4 animate-spin mr-2" />
                                                Claiming...
                                            </>
                                        ) : (
                                            <>
                                                <Gift className="w-4 h-4 mr-2" />
                                                Confirm Claim
                                            </>
                                        )}
                                    </Button>
                                </div>
                            </form>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default RewardPage;
