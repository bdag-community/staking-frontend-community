import { useEffect, useState } from "react";
import useSWR from "swr";
import { ENV } from "@/config/env";
import { apiEndpoint } from "@/config/apiEndpoints";
import useNetworkRequest from "./use-api";

type IndexObservation = {
  chainId: number;
  scope: "mainnet-activation" | "full-history";
  observedAt: string;
  status: "ready" | "catching-up";
  legacy?: { eventHistoryComplete?: boolean };
};

const refreshInterval = 15_000;
const maxAge = 45_000;
const clockSkew = 5_000;

export function useStakingIndexStatus() {
  const mainnet = Number(ENV.CHAIN.ID) === 1404;
  const requestApi = useNetworkRequest();
  const { data, error, isLoading } = useSWR<IndexObservation | null>(
    mainnet ? apiEndpoint.indexingStatus : null,
    async (endpoint: string) => {
      const response = await requestApi({ endpoint });
      // An unavailable observation is data, so polling can recover on its next run.
      return response.success ? response.data ?? null : null;
    },
    { refreshInterval, revalidateOnFocus: true },
  );
  const [expiredAt, setExpiredAt] = useState<number | null>(null);
  const observedAt = typeof data?.observedAt === "string" ? Date.parse(data.observedAt) : NaN;
  const expiresAt = observedAt + maxAge;

  useEffect(() => {
    if (!Number.isFinite(expiresAt)) return;
    const delay = expiresAt - Date.now();
    if (delay <= 0 || delay > maxAge + clockSkew) return;
    const timer = window.setTimeout(() => setExpiredAt(expiresAt), delay);
    return () => window.clearTimeout(timer);
  }, [expiresAt]);

  if (!mainnet) return { ready: true, message: null, legacyHistoryIncomplete: false };

  const now = Date.now();
  const current = !error && data?.chainId === 1404 &&
    (data.scope === "mainnet-activation" || data.scope === "full-history") &&
    (data.status === "ready" || data.status === "catching-up") &&
    observedAt <= now + clockSkew && now < expiresAt && expiredAt !== expiresAt;
  const ready = current && data.status === "ready";
  const message = ready ? null
    : current ? "Mainnet pool indexing is catching up."
    : isLoading ? "Checking Mainnet pool indexing…"
    : "Mainnet pool figures are temporarily unavailable.";

  return { ready, message, legacyHistoryIncomplete: current && data.legacy?.eventHistoryComplete === false };
}
