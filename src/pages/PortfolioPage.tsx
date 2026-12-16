import { LegacyStakingLink } from "@/components/legacy/LegacyStakingLink";
import React, { useState, useCallback, useEffect, useMemo } from "react";
import useSWR from "swr";
import { Link, useNavigate } from "react-router-dom";
import { formatEther, parseEther } from "viem";
import { useStakingContract } from "@/hooks/use-staking-contract";

import { useTotalStaked } from "@/hooks/use-total-staked";
import { useUserRewards } from "@/hooks/use-user-rewards";
import { useRecentHistory } from "@/hooks/use-recent-history";
import { useEpochStatus } from "@/hooks/use-epoch-status";
import { useUnbondingRequests } from "@/hooks/use-unbonding-requests";
import { useInitialBondingPeriod } from "@/hooks/use-initial-bonding-period";
import { useChainTime } from "@/hooks/use-chain-time";
import {
  getUnbondingPayoutAmount,
} from "@/utils/unbonding";

// Sub-components
import { PortfolioStats } from "@/components/portfolio/PortfolioStats";
import { RewardDistributionCard } from "@/components/portfolio/RewardDistributionCard";
import { RecentActivityTable } from "@/components/portfolio/RecentActivityTable";
import { UnstakeConfirmationDialog } from "@/components/portfolio/UnstakeConfirmationDialog";
import { ClaimRewardsDialog } from "@/components/portfolio/ClaimRewardsDialog";
import { formatNumber, formatUtcDateTime } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ConfirmingOverlay } from "@/components/ui/confirming-overlay";
import { TransactionStatusNotice } from "@/components/ui/transaction-status-notice";
import { useWallet } from "@/hooks/use-wallet";
import useNetworkRequest from "@/hooks/use-api";
import { apiEndpoint } from "@/config/apiEndpoints";
import { swrFetcher, resilientSWRConfig } from "@/utils/swr-helpers";
import { PortfolioConnectPrompt } from "@/components/portfolio/PortfolioConnectPrompt";
import { StakingPageHero } from "@/components/layout/StakingPageHero";

// StakingPoolV2._unstake adds one request per pool, including partial exits.
// Mature requests still occupy a slot until claimStake removes them.
const MAX_UNBONDING_REQUESTS = 100;
const MAX_MULTI_UNSTAKE_LIMIT = 200;

const PortfolioPage: React.FC = () => {
  const navigate = useNavigate();
  const { isConnected, address } = useWallet();
  const requestApi = useNetworkRequest();
  const { data: legacyState } = useSWR<{ activities?: unknown[]; repair?: { status?: string; amount?: string; strandedPrincipal?: string } | null }>(
    isConnected && address ? apiEndpoint.legacy(address) : null,
    (url) => swrFetcher(requestApi, url),
    { ...resilientSWRConfig, refreshInterval: 30000 },
  );
  const {
    unstakeAll,
    claim,
    isPending: isActionPending,
    isConfirming,
    pendingAction,
    transactionStatus,
    applyNonceRepair,
    isRepairing,
  } = useStakingContract({ checkNonceOnConnect: true });

  const {
    totalStaked,
    totalClaimedAmount,
    weeklyEarnings,
    error: totalStakedError,
    refetch: refetchTotal,
    pools: totalStakedPools,
    isLoading: isLoadingTotal,
    isTakingLonger: isTotalTakingLonger,
  } = useTotalStaked();

  const {
    isLoading: isLoadingRewards,
    isTakingLonger: isRewardsTakingLonger,
    totalPendingRewards,
    poolRewards,
    error: rewardsError,
    refetch: refetchRewards,
  } = useUserRewards();

  const {
    unbondingRequests,
    isLoading: isLoadingUnbonding,
    error: unbondingError,
    refetch: refetchUnbonding,
  } = useUnbondingRequests();

  const {
    history,
    isLoadingHistory,
    isInitialLoading: isHistoryInitialLoading,
    hasMore,
    loadMore,
    error: historyError,
    refetch: refetchHistory,
  } = useRecentHistory();

  const {
    epoch, timeRemaining, loading: isEpochLoading, error: epochError,
    isAwaitingConfirmation, refetch: refetchEpoch,
  } = useEpochStatus();
  const {
    bondingEndsAt, isLoading: isLoadingBonding, error: bondingError, refetch: refetchBonding,
  } = useInitialBondingPeriod();
  const {
    chainTime, isLoading: isLoadingChainTime, error: chainTimeError, refetch: refetchChainTime,
  } = useChainTime();

  const now = chainTime ?? 0;
  const unbondingUnavailable = Boolean(unbondingError || chainTimeError);
  const claimUnavailable = unbondingUnavailable || Boolean(bondingError);
  const loadingClock = isLoadingChainTime || (!now && !chainTimeError);
  const loadingWithdrawals = isLoadingUnbonding || loadingClock;
  const loadingClaim = loadingWithdrawals || isLoadingBonding;
  const isInitialBondingActive =
    Boolean(bondingEndsAt) && now > 0 && now < Number(bondingEndsAt);

  const {
    claimableTooltip,
    totalClaimablePayout,
    totalPendingUnbonding,
    claimablePoolAddresses,
    hasPendingUnbonding,
    latestReleaseTime,
    isClaimLocked,
  } = useMemo(() => {
    let pendingPayoutBig = BigInt(0);
    let maturedPayoutBig = BigInt(0);
    let latestRelease = 0;
    const maturedPools = new Set<string>();
    let hasActiveUnbonding = false;

    unbondingRequests.forEach((req) => {
      if (req.isClaimed) return;

      const reqAmount = getUnbondingPayoutAmount(req);
      const reqReleaseTime = Number(req.releaseTime);

      if (reqReleaseTime > latestRelease) {
        latestRelease = reqReleaseTime;
      }

      if (!now || reqReleaseTime > now) {
        pendingPayoutBig += reqAmount;
        hasActiveUnbonding = true;
      } else {
        maturedPayoutBig += reqAmount;
        if (reqAmount > 0n) {
          maturedPools.add(req.pool);
        }
      }
    });

    const claimablePayoutBig =
      hasActiveUnbonding || isInitialBondingActive ? 0n : maturedPayoutBig;
    const blockedUnbondingBig = hasActiveUnbonding
      ? pendingPayoutBig + maturedPayoutBig
      : pendingPayoutBig;
    const claimablePools =
      hasActiveUnbonding || isInitialBondingActive
        ? new Set<string>()
        : maturedPools;

    const claimablePayoutFormatted = formatEther(claimablePayoutBig);
    const pendingUnbondingFormatted = formatEther(blockedUnbondingBig);
    const claimableTooltip =
      claimablePayoutBig > 0n
        ? `You have ${formatNumber(formatEther(claimablePayoutBig), 2)} BDAG unbonded and available to claim now.`
        : isInitialBondingActive && bondingEndsAt
          ? `Your initial bonding period ends on ${new Date(
              Number(bondingEndsAt) * 1000,
            ).toLocaleString()}.`
          : hasActiveUnbonding && latestRelease > 0
            ? `You have ${formatNumber(
                formatEther(blockedUnbondingBig),
                2,
              )} BDAG unbonding. Claims unlock when the latest unbonding period ends on ${formatUtcDateTime(
                latestRelease * 1000,
              )}.`
            : "";

    const hasPendingUnbonding = hasActiveUnbonding;
    const totalReadyAmount = Number(claimablePayoutFormatted);
    const isClaimLocked =
      totalReadyAmount <= 0 ||
      claimablePools.size === 0 ||
      hasActiveUnbonding ||
      isInitialBondingActive ||
      loadingClaim ||
      claimUnavailable;

    return {
      totalClaimablePayout: claimablePayoutFormatted,
      totalPendingUnbonding: pendingUnbondingFormatted,
      claimablePoolAddresses: Array.from(claimablePools),
      claimableTooltip,
      hasPendingUnbonding,
      latestReleaseTime: latestRelease || null,
      isClaimLocked,
    };
  }, [
    unbondingRequests,
    now,
    bondingEndsAt,
    isInitialBondingActive,
    loadingClaim,
    claimUnavailable,
  ]);

  const [showUnstakeAllDialog, setShowUnstakeAllDialog] = useState(false);
  const [showUnstakeStakeDialog, setShowUnstakeStakeDialog] = useState(false);
  const [showClaimAllDialog, setShowClaimAllDialog] = useState(false);

  // Use the principal strings from the same snapshot as the total. Fetching
  // /staker/pools separately can mix pool amounts from a different block.
  const activeStakedPools = useMemo(
    () => totalStakedPools
      .filter((pool) => Number(pool.amount) > 0)
      .map((pool) => ({ poolAddress: pool.poolAddress, stakedAmount: pool.amount })),
    [totalStakedPools],
  );

  const availableSlots = Math.max(0, MAX_UNBONDING_REQUESTS - unbondingRequests.length);
  const poolLimit = Math.min(MAX_MULTI_UNSTAKE_LIMIT, availableSlots);
  const multipleBatches = activeStakedPools.length > poolLimit;
  const withdrawalPools = useMemo(
    () => activeStakedPools.slice(0, poolLimit),
    [activeStakedPools, poolLimit],
  );
  const withdrawalLimit = multipleBatches
    ? formatEther(withdrawalPools.reduce((sum, pool) => sum + parseEther(pool.stakedAmount), 0n))
    : totalStaked;

  const paidPools = useMemo(
    () => poolRewards.filter((reward) => Number(reward.pendingReward) > 0),
    [poolRewards],
  );
  const rewardPools = useMemo(
    () => paidPools.slice(0, availableSlots),
    [paidPools, availableSlots],
  );
  const multipleRewardBatches = paidPools.length > availableSlots;
  const rewardLimit = multipleRewardBatches
    ? formatEther(rewardPools.reduce((sum, pool) => sum + parseEther(pool.pendingReward), 0n))
    : totalPendingRewards;

  const totalStakedSupportingText = useMemo(() => {
    if (
      !bondingEndsAt ||
      Number(totalStaked || 0) <= 0 ||
      now >= bondingEndsAt
    ) {
      return undefined;
    }

    return `Initial bonding period ends at: ${formatUtcDateTime(
      Number(bondingEndsAt) * 1000,
    )}`;
  }, [bondingEndsAt, now, totalStaked]);

  const claimableUnstakedBdag = useMemo(() => {
    if (isInitialBondingActive) return "0";
    return totalClaimablePayout;
  }, [isInitialBondingActive, totalClaimablePayout]);

  const awaitingUnbondingAmount = useMemo(() => {
    if (!hasPendingUnbonding) return "0";
    return totalPendingUnbonding;
  }, [hasPendingUnbonding, totalPendingUnbonding]);

  const claimSupportingText = useMemo(() => {
    if (!hasPendingUnbonding || !latestReleaseTime) return undefined;
    if (!now || isLoadingChainTime) return "Unbonding release time loading...";

    return `Unbonding period ends ${formatUtcDateTime(
      Number(latestReleaseTime) * 1000,
    )}`;
  }, [hasPendingUnbonding, isLoadingChainTime, latestReleaseTime, now]);

  const hasLegacyState = Boolean(
    legacyState &&
      ((legacyState.activities?.length ?? 0) > 0 ||
        Boolean(legacyState.repair && legacyState.repair.status !== "not_needed")),
  );
  const [retryingBalances, setRetryingBalances] = useState(false);
  const failedReads = [
    { error: totalStakedError, retry: refetchTotal },
    { error: rewardsError, retry: refetchRewards },
    { error: unbondingError, retry: refetchUnbonding },
    { error: chainTimeError, retry: refetchChainTime },
    { error: bondingError, retry: refetchBonding },
    { error: epochError, retry: refetchEpoch },
  ].filter(({ error }) => Boolean(error));
  const retryBalances = async () => {
    if (retryingBalances) return;
    setRetryingBalances(true);
    try {
      const retries = new Set(failedReads.map(({ retry }) => retry));
      await Promise.allSettled(Array.from(retries, retry => retry()));
    } finally {
      setRetryingBalances(false);
    }
  };

  const hasDataServiceError = failedReads.length > 0 || Boolean(historyError);
  const actionsBlocked =
    hasDataServiceError || loadingClaim || isLoadingTotal || isLoadingRewards || isEpochLoading;
  useEffect(() => {
    // A read can fail after a confirmation was opened. Require fresh review.
    setShowUnstakeAllDialog(false);
    setShowUnstakeStakeDialog(false);
  }, [address, actionsBlocked, availableSlots]);
  useEffect(() => {
    setShowClaimAllDialog(false);
  }, [address, actionsBlocked]);

  const confirmUnstakeAll = useCallback(
    async (amount: string) => {
      const poolsWithRewards = rewardPools.map((reward) => ({
        poolAddress: reward.poolAddress,
        stakedAmount: "0",
        rewardAmount: reward.pendingReward,
      }));

      try {
        await unstakeAll(poolsWithRewards, false, amount, "unstakeRewards");
      } catch (err) {
        console.error("Unstake all error:", err);
      } finally {
        setShowUnstakeAllDialog(false);
      }
    },
    [rewardPools, unstakeAll],
  );

  const confirmUnstakeStake = useCallback(
    async (amount: string, isMax: boolean) => {
      const poolsWithStake = withdrawalPools.map((pool) => {
        const reward = poolRewards.find(
          (r) => r.poolAddress.toLowerCase() === pool.poolAddress.toLowerCase(),
        );

        return {
          ...pool,
          rewardAmount: reward?.pendingReward || "0",
        };
      });

      if (poolsWithStake.length === 0) {
        setShowUnstakeStakeDialog(false);
        return;
      }

      try {
        const requestedStakeWei = parseEther(amount || "0");
        const totalStakedWei = parseEther(String(withdrawalLimit || "0"));
        const shouldUnstakeMax =
          isMax ||
          (requestedStakeWei > 0n && requestedStakeWei >= totalStakedWei);
        let remainingStakeWei = requestedStakeWei;
        const contractAmountWei = poolsWithStake.reduce((total, pool) => {
          if (remainingStakeWei === 0n) return total;

          const poolStakeWei = parseEther(pool.stakedAmount || "0");
          const poolRewardWei = parseEther(pool.rewardAmount || "0");
          const stakeFromPoolWei =
            poolStakeWei < remainingStakeWei ? poolStakeWei : remainingStakeWei;

          remainingStakeWei -= stakeFromPoolWei;
          return total + poolRewardWei + stakeFromPoolWei;
        }, 0n);
        const contractAmount = shouldUnstakeMax
          ? undefined
          : formatEther(contractAmountWei);

        await unstakeAll(
          poolsWithStake,
          shouldUnstakeMax,
          contractAmount,
          "unstakeStake",
        );
      } catch (err) {
        console.error("Unstake stake error:", err);
      } finally {
        setShowUnstakeStakeDialog(false);
      }
    },
    [withdrawalPools, poolRewards, withdrawalLimit, unstakeAll],
  );

  const handleClaimAllReward = useCallback(async () => {
    if (isClaimLocked || claimablePoolAddresses.length === 0) {
      setShowClaimAllDialog(false);
      return;
    }

    // claimStake settles all matured unbonding across pools in a single call.
    try {
      await claim(claimablePoolAddresses[0]);
    } catch (err) {
      console.error("Claim all error:", err);
    } finally {
      setShowClaimAllDialog(false);
    }
  }, [claimablePoolAddresses, claim, isClaimLocked]);

  if (!isConnected || !address) {
    return <PortfolioConnectPrompt />;
  }

  return (
    <div className="relative min-h-[calc(100vh-3.5rem)] sm:min-h-[calc(100vh-4rem)]">
      <ConfirmingOverlay active={isConfirming} />
      <div className="page-shell">
        <StakingPageHero kind="portfolio" eyebrow="Your staking home" title="Portfolio" description="View and manage your staked BDAG and rewards across all pools." />
        <div className="mb-6"><LegacyStakingLink /></div>
        <TransactionStatusNotice
          transaction={transactionStatus}
          onApplyRepair={applyNonceRepair}
          isApplyingRepair={isRepairing}
        />
        {hasLegacyState && (
          <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-warning/30 bg-warning/[.06] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-warning">This wallet has pre-fork staking history.</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Review old unbonding requests or any indexed stranded-principal repair before starting another exit.</p>
            </div>
            <Link to="/legacy" className="inline-flex min-h-10 items-center justify-center rounded-md border border-warning/40 px-4 text-sm font-medium text-warning hover:bg-warning/10">Review legacy positions</Link>
          </div>
        )}
        {hasDataServiceError && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/30 bg-warning/[.06] p-4 text-sm text-warning">
            <p role="status">
              {failedReads.length > 0
                ? "Some portfolio data is unavailable. Staking actions are paused until the missing data loads."
                : "Staking actions are paused. Retry recent activity below to continue."}
            </p>
            {failedReads.length > 0 && (
              <Button variant="outline" disabled={retryingBalances} onClick={retryBalances}>
                {retryingBalances ? "Retrying…" : "Retry balances"}
              </Button>
            )}
          </div>
        )}
        <PortfolioStats
          isLoadingTotal={isLoadingTotal}
          totalStaked={totalStakedError ? null : totalStaked}
          totalStakedSupportingText={
            bondingError || chainTimeError || loadingClock || isLoadingBonding
              ? undefined
              : totalStakedSupportingText
          }
          isLoadingRewards={isLoadingRewards}
          totalPendingRewards={rewardsError ? null : totalPendingRewards}
          totalClaimedAmount={totalStakedError ? null : totalClaimedAmount}
          totalClaimable={claimUnavailable ? null : claimableUnstakedBdag}
          weeklyEarnings={totalStakedError ? null : weeklyEarnings}
          awaitingUnbondingAmount={unbondingUnavailable ? null : awaitingUnbondingAmount}
          isLoadingUnbonding={loadingWithdrawals}
          isLoadingClaim={loadingClaim}
          claimTooltip={claimableTooltip}
          claimSupportingText={claimSupportingText}
          isTakingLonger={
            (isTotalTakingLonger && !totalStakedError) ||
            (isRewardsTakingLonger && !rewardsError)
          }
        />
        <RewardDistributionCard
          timeRemaining={timeRemaining}
          epoch={epoch}
          epochError={epochError}
          isAwaitingEpoch={isAwaitingConfirmation}
          totalStaked={totalStaked}
          totalPendingRewards={totalPendingRewards}
          isActionPending={isActionPending || actionsBlocked}
          isConfirmingTx={isConfirming}
          pendingAction={pendingAction}
          isLoading={
            isLoadingTotal ||
            isLoadingRewards ||
            isLoadingUnbonding ||
            isEpochLoading
          }
          isClaimLocked={isClaimLocked}
          unbondingFull={availableSlots === 0 && !unbondingError}
          latestReleaseTime={latestReleaseTime}
          hasPendingUnbonding={hasPendingUnbonding}
          claimableAmount={totalClaimablePayout}
          onUnstakeAll={() => {
            setShowUnstakeAllDialog(true);
          }}
          onUnstakeStake={() => {
            setShowUnstakeStakeDialog(true);
          }}
          onClaimAll={() => setShowClaimAllDialog(true)}
          onStake={() => navigate("/stake")}
        />

        <RecentActivityTable
          history={history}
          error={historyError}
          onRetry={refetchHistory}
          isLoadingHistory={isLoadingHistory}
          isInitialLoading={isHistoryInitialLoading}
          hasMore={hasMore}
          onLoadMore={loadMore}
        />
      </div>

      {showUnstakeAllDialog && !actionsBlocked && availableSlots > 0 && (
        <UnstakeConfirmationDialog
          isOpen
          onClose={() => setShowUnstakeAllDialog(false)}
          onConfirm={confirmUnstakeAll}
          title="Confirm Reward Unstake"
          description={multipleRewardBatches
            ? `You can unstake rewards from ${availableSlots} more ${availableSlots === 1 ? "pool" : "pools"}. Max covers this batch only. Confirm one transaction per pool, then claim when eligible to free up space.`
            : "This will move your earned rewards into unbonding. You may need to confirm one transaction per reward pool."}
          maxAvailable={rewardLimit || 0}
          isPending={isActionPending}
          isConfirming={isConfirming && pendingAction === "unstakeRewards"}
        />
      )}

      {showUnstakeStakeDialog && !actionsBlocked && availableSlots > 0 && (
        <UnstakeConfirmationDialog
          isOpen
          onClose={() => setShowUnstakeStakeDialog(false)}
          onConfirm={confirmUnstakeStake}
          title="Confirm Stake Unstake"
          description={multipleBatches
            ? `This request covers up to ${poolLimit} ${poolLimit === 1 ? "pool" : "pools"}. Max covers this batch only. Pending rewards are included first. Claim when eligible to free up space.`
            : "This will move your staked BDAG into unbonding. Pending rewards in those pools are included first by the staking contract, so the unbonding amount may be higher than the stake amount entered."}
          maxAvailable={withdrawalLimit || 0}
          isPending={isActionPending}
          isConfirming={isConfirming && pendingAction === "unstakeStake"}
        />
      )}

      {showClaimAllDialog && !actionsBlocked && (
        <ClaimRewardsDialog
          isOpen
          onClose={() => setShowClaimAllDialog(false)}
          onConfirm={handleClaimAllReward}
          totalClaimable={totalClaimablePayout}
          isDisabled={isClaimLocked}
          isPending={isActionPending}
          isConfirming={isConfirming && pendingAction === "claim"}
        />
      )}

    </div>
  );
};

export default PortfolioPage;
