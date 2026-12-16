import { unstable_serialize, useSWRConfig } from "swr";
import { unstable_serialize as infiniteKey } from "swr/infinite";
import { apiEndpoint } from "@/config/apiEndpoints";
import { useCallback } from "react";
import { useWallet } from "./use-wallet";

// A stake can finish on one page and be indexed after the user navigates
// to another. Keep a single follow-up schedule per wallet and SWR provider.
const schedules = new WeakMap<object, Map<string, number[]>>();

export const useRefreshBalances = () => {
  const { address, refresh: refreshWallet } = useWallet();
  const { cache, mutate } = useSWRConfig();

  const refresh = useCallback((skipBusy = false) => {
    if (!address) return;

    void refreshWallet();
    // Scheduled refreshes can wait for the next interval. A one-off epoch
    // refresh must supersede any pending response from the previous epoch.
    for (const key of [
      apiEndpoint.portfolio(address),
      apiEndpoint.totalStaked(address),
      apiEndpoint.rewards(address),
      apiEndpoint.stakedPools(address),
      apiEndpoint.globalStats,
      infiniteKey(() => apiEndpoint.recentHistory(address)),
    ]) {
      if (!skipBusy || !cache.get(key)?.isValidating) void mutate(key);
    }
    void mutate((key: unknown) =>
      Array.isArray(key) &&
      (key[0] === "unbondingRequests" || key[0] === "initialBondingPeriod") &&
      typeof key[key.length - 1] === "string" &&
      key[key.length - 1].toLowerCase() === address.toLowerCase() &&
      (!skipBusy || !cache.get(unstable_serialize(key))?.isValidating),
    );
  }, [address, cache, mutate, refreshWallet]);

  const refreshWithIntervals = useCallback(() => {
    if (!address) return;
    const wallet = address.toLowerCase();
    const pending = schedules.get(cache) ?? new Map<string, number[]>();
    schedules.set(cache, pending);
    pending.get(wallet)?.forEach(id => window.clearTimeout(id));

    refresh(true);
    // Activity follows confirmation and indexing. Keep a later catch-up
    // read without starting a new balance request every few seconds.
    const delays = [15_000, 45_000, 90_000];
    pending.set(wallet, delays.map((delay, i) => window.setTimeout(() => {
      if (i === delays.length - 1) pending.delete(wallet);
      refresh(true);
    }, delay)));
  }, [address, cache, refresh]);

  return { refresh, refreshWithIntervals };
};
