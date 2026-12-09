import { act, cleanup, renderHook } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStakingIndexStatus } from "@/hooks/use-staking-index-status";

const state = vi.hoisted(() => ({ env: { CHAIN: { ID: "1404" } }, request: vi.fn() }));
vi.mock("@/config/env", () => ({ ENV: state.env }));
vi.mock("@/hooks/use-api", () => ({ default: () => state.request }));

const snapshot = () => ({
  chainId: 1404,
  scope: "mainnet-activation",
  observedAt: new Date().toISOString(),
  status: "ready",
  legacy: { eventHistoryComplete: false },
});

const wrapper = () => {
  const cache = new Map();
  return ({ children }: { children: React.ReactNode }) =>
    <SWRConfig value={{ provider: () => cache }}>{children}</SWRConfig>;
};

const flush = async () => { await act(async () => { await Promise.resolve(); }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
  state.env.CHAIN.ID = "1404";
  state.request.mockReset();
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("releases ready Mainnet data only while the index observation remains fresh", async () => {
  const response = { success: true, data: snapshot() };
  state.request.mockResolvedValueOnce(response).mockImplementation(() => new Promise(() => {}));
  const { result } = renderHook(useStakingIndexStatus, { wrapper: wrapper() });
  expect(result.current.ready).toBe(false);
  await flush();
  expect(result.current.ready).toBe(true);
  expect(result.current.legacyHistoryIncomplete).toBe(true);
  expect(state.request).toHaveBeenCalledWith({ endpoint: "/indexing/status" });
  await act(async () => { await vi.advanceTimersByTimeAsync(45_001); });
  expect(result.current.ready).toBe(false);
});

it.each([
  [{ chainId: 1043 }, /temporarily unavailable/],
  [{ scope: "unverified" }, /temporarily unavailable/],
  [{ status: "unknown" }, /temporarily unavailable/],
  [{ observedAt: "invalid" }, /temporarily unavailable/],
  [{ status: "catching-up" }, /catching up/],
])("holds back indexed data for %j", async (overrides, explanation) => {
  state.request.mockResolvedValue({ success: true, data: { ...snapshot(), ...overrides } });
  const { result } = renderHook(useStakingIndexStatus, { wrapper: wrapper() });
  await flush();
  expect(result.current.ready).toBe(false);
  expect(result.current.message).toMatch(explanation);
});

it("does not require the Mainnet status endpoint on Testnet", async () => {
  state.env.CHAIN.ID = "1043";
  const { result } = renderHook(useStakingIndexStatus, { wrapper: wrapper() });
  await flush();
  expect(result.current.ready).toBe(true);
  expect(state.request).not.toHaveBeenCalled();
});
