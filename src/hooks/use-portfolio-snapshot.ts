import { createContext } from "react";
import { parseEther } from "viem";
import { useMatch } from "react-router-dom";
import useSWR, { type SWRResponse } from "swr";
import { apiEndpoint } from "@/config/apiEndpoints";
import { ENV } from "@/config/env";
import type { RecentHistory, TotalStakedResponse, UserRewardsResponse } from "@/utils/interface";
import { resilientSWRConfig, swrFetcher } from "@/utils/swr-helpers";
import useNetworkRequest from "./use-api";
import { useWallet } from "./use-wallet";

interface PortfolioSnapshot {
  chainId: number;
  address: string;
  blockNumber: number;
  blockHash: string;
  indexedThroughBlock: number;
  observedAt: string;
  balances: TotalStakedResponse;
  rewards: UserRewardsResponse;
  history: RecentHistory | null;
}

const isAmount = (value: unknown): value is string =>
  typeof value === "string" && /^\d+(?:\.\d{1,18})?$/.test(value);
const isAddress = (value: unknown) =>
  typeof value === "string" && /^0x[\da-f]{40}$/i.test(value);

// The positions also feed the withdrawal dialog. Compare exact wei before
// displaying them, including pools with only an unbonding balance left.
function positionsMatch({ balances, rewards }: PortfolioSnapshot) {
  if (!Array.isArray(balances?.pools) || !Array.isArray(rewards?.pools) ||
      !isAmount(balances.totalStaked) || !isAmount(rewards.totalPendingRewards)) return false;

  const positions = new Map<string, bigint>();
  let principal = 0n, pending = 0n;
  for (const pool of balances.pools) {
    if (!isAddress(pool?.poolAddress) || !isAmount(pool.amount)) return false;
    const key = pool.poolAddress.toLowerCase();
    if (positions.has(key)) return false;
    const amount = parseEther(pool.amount);
    principal += amount;
    positions.set(key, amount);
  }
  for (const pool of rewards.pools) {
    if (!isAddress(pool?.poolAddress) || !isAmount(pool.pendingReward)) return false;
    const key = pool.poolAddress.toLowerCase();
    const principalAtPool = positions.get(key);
    if (!principalAtPool) return false;
    if ("stakedAmount" in pool && (!isAmount(pool.stakedAmount) ||
        parseEther(pool.stakedAmount) !== principalAtPool)) return false;
    positions.delete(key);
    pending += parseEther(pool.pendingReward);
  }
  return ![...positions.values()].some(value => value > 0n) &&
    principal === parseEther(balances.totalStaked) && pending === parseEther(rewards.totalPendingRewards);
}

function checkedPortfolio(data: PortfolioSnapshot | undefined, address: string) {
  const gap = data ? data.blockNumber - data.indexedThroughBlock : NaN;
  if (
    data?.chainId !== 1404 || data.address !== address ||
    !Number.isSafeInteger(data.blockNumber) || !/^0x[\da-f]{64}$/i.test(data.blockHash) ||
    !Number.isSafeInteger(data.indexedThroughBlock) || data.indexedThroughBlock < 0 ||
    gap < 64 || gap > 256 || !Number.isFinite(Date.parse(data.observedAt)) ||
    !positionsMatch(data) || !isAmount(data.balances.totalClaimedAmount) ||
    !isAmount(data.balances.weeklyEarnings) ||
    (data.history !== null && (!Array.isArray(data.history?.activities) ||
      data.history.activities.some(row => !isAddress(row?.stakerAddress) || row.stakerAddress.toLowerCase() !== address)))
  ) {
    throw new Error("Unable to verify the portfolio for this wallet. Please retry.");
  }
  return data;
}

export const PortfolioSnapshotContext = createContext<SWRResponse<PortfolioSnapshot, Error> | null>(null);

// Start the wallet read in the layout, before the lazy Portfolio page loads.
// The header and page share one retry and one refresh after a transaction.
export function usePortfolioSnapshot() {
  const match = useMatch("/portfolio");
  const { address, isConnected } = useWallet();
  const request = useNetworkRequest();
  const wallet = match && !ENV.LEGACY_ONLY && Number(ENV.CHAIN.ID) === 1404 && isConnected
    ? address?.toLowerCase() : undefined;
  const result = useSWR<PortfolioSnapshot, Error>(
    wallet ? apiEndpoint.portfolio(wallet) : null,
    async (url: string) => checkedPortfolio(await swrFetcher<PortfolioSnapshot>(request, url), wallet),
    { ...resilientSWRConfig, keepPreviousData: false },
  );
  return wallet ? result : null;
}
