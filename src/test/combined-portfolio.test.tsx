import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { useTotalStaked } from "@/hooks/use-total-staked";
import { useUserRewards } from "@/hooks/use-user-rewards";
import { useRecentHistory } from "@/hooks/use-recent-history";
import { useRefreshBalances } from "@/hooks/use-refresh-balances";

const state = vi.hoisted(() => ({
  address: "", chain: { ID: "1404" }, request: vi.fn(), refresh: vi.fn(),
}));
vi.mock("@/config/env", () => ({ ENV: { CHAIN: state.chain } }));
vi.mock("@/hooks/use-wallet", () => ({
  useWallet: () => ({ address: state.address, isConnected: !!state.address, refresh: state.refresh }),
}));
vi.mock("@/hooks/use-api", () => ({ default: () => state.request }));
vi.mock("@/hooks/use-contract-version", () => ({ useContractVersion: () => ({ version: "2" }) }));
vi.mock("@/components/layout/NetworkNotice", () => ({ NetworkNotice: () => null }));
vi.mock("@/components/layout/AppSidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/layout/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/wallet/ConnectButton", () => ({ ConnectButton: () => null }));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarProvider: ({ children }: React.PropsWithChildren) => children,
  SidebarTrigger: () => null,
}));

const first = "0x" + "A1".repeat(20);
const second = "0x" + "b2".repeat(20);
const poolAddress = "0x" + "03".repeat(20);
const key = "/portfolio/" + first.toLowerCase();
const historyKey = "/staker/recentHistory/" + first;
const page = (id: number, nextCursor: string | null = null) => ({
  activities: [{ stakerAddress: state.address.toLowerCase(), id, amount: "7.0", txHash: "0x" + "01".repeat(32) }],
  nextCursor,
});
const snapshot = (amount = "7.000000000000000001") => ({
  chainId: 1404,
  address: state.address.toLowerCase(),
  blockNumber: 164,
  blockHash: "0x" + "ab".repeat(32),
  indexedThroughBlock: 100,
  observedAt: new Date().toISOString(),
  balances: {
    totalStaked: amount, totalClaimedAmount: "0.0", totalUnbonding: "0.0", weeklyEarnings: "0.5",
    pools: [{ poolAddress, amount, unbondingAmount: "0.0" }],
  },
  rewards: {
    totalPendingRewards: "1.5", pools: [{ poolAddress, pendingReward: "1.5", stakedAmount: amount }],
  },
  history: page(4, "older"),
});
const success = (data: unknown) => ({ success: true, data });
const calls = () => state.request.mock.calls.map(([arg]) => arg.endpoint);

function PortfolioReads() {
  const balance = useTotalStaked();
  const rewards = useUserRewards();
  const history = useRecentHistory();
  const { refresh } = useRefreshBalances();
  return <>
    <span>{balance.error ? "Balance unavailable" : balance.isLoading ? "Loading" : balance.totalStaked}</span>
    <span>{rewards.error ? "Rewards unavailable" : rewards.isLoading ? "Loading" : rewards.totalPendingRewards}</span>
    <span>{history.error ? "History unavailable" : history.isInitialLoading ? "Reading" : "Rows " + history.history.map(row => row.id).join(",")}</span>
    <button onClick={history.loadMore}>More</button>
    <button onClick={() => void history.refetch()}>History</button>
    <button onClick={() => refresh()}>Refresh</button>
    <button onClick={() => void balance.refetch()}>Retry</button>
  </>;
}

const app = (path = "/portfolio") => (
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route element={<DashboardLayout />}>
          <Route path="/portfolio" element={<PortfolioReads />} />
          <Route path="/pools" element={<div />} />
        </Route>
      </Routes>
    </MemoryRouter>
  </SWRConfig>
);

beforeEach(() => {
  state.address = first;
  state.chain.ID = "1404";
  state.request.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("shares one read for the header, balances, rewards and initial history, then pages only through history", async () => {
  state.request.mockImplementation(async ({endpoint}) => success(
    endpoint === key ? snapshot() : endpoint.endsWith("?cursor=older") ? page(3) : page(4, "older"),
  ));
  render(app());
  expect(await screen.findByText("7.000000000000000001")).toBeVisible();
  expect(await screen.findByText("Rows 4")).toBeVisible();
  expect(screen.getByText("Staked 7 BDAG")).toBeVisible();
  expect(screen.getByText("1.5")).toBeVisible();
  expect(calls()).toEqual([key]);
  fireEvent.click(screen.getByText("More"));
  expect(await screen.findByText("Rows 4,3")).toBeVisible();
  expect(calls()).toContain(historyKey + "?cursor=older");
  expect(calls().filter(path => path === key)).toHaveLength(1);
});

it("continues polling history independently and refreshes the wallet snapshot once after a transaction", async () => {
  vi.useFakeTimers();
  let amount = "20.0";
  state.request.mockImplementation(async ({endpoint}) => success(endpoint === key ? snapshot(amount) : page(5)));
  render(app());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByText("Rows 4")).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
  expect(calls()).toEqual([key, historyKey]);
  expect(screen.getByText("Rows 5")).toBeVisible();
  amount = "25.0";
  await act(async () => { fireEvent.click(screen.getByText("Refresh")); });
  expect(screen.getByText("Staked 25 BDAG")).toBeVisible();
  expect(screen.getByText("25.0")).toBeVisible();
  expect(calls().filter(path => path === key)).toHaveLength(2);
});

it("preserves newer polled activity when returning to a cached portfolio", async () => {
  vi.useFakeTimers();
  state.request.mockImplementation(async ({endpoint}) => success(
    endpoint === key ? snapshot() : endpoint === historyKey ? page(5) : snapshot().balances,
  ));
  render(app());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByText("Rows 4")).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
  expect(screen.getByText("Rows 5")).toBeVisible();
  await act(async () => { fireEvent.click(screen.getAllByRole("link", { name: "Pools" })[0]); });
  expect(screen.queryByText("Rows 5")).toBeNull();
  await act(async () => { fireEvent.click(screen.getAllByRole("link", { name: "Portfolio" })[0]); });
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText("Rows 5")).toBeVisible();
  expect(calls().filter(path => path === historyKey)).toHaveLength(1);
  state.request.mockResolvedValue(success(page(6)));
  await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
  expect(screen.getByText("Rows 6")).toBeVisible();
});

it("keeps balances when the history section is unavailable, retrying only activity", async () => {
  state.request.mockResolvedValueOnce(success({ ...snapshot(), history: null }))
    .mockResolvedValueOnce({ success: false, message: "Error 400: unavailable" })
    .mockResolvedValueOnce(success(page(9)));
  render(app());
  expect(await screen.findByText("History unavailable")).toBeVisible();
  expect(screen.getByText("Staked 7 BDAG")).toBeVisible();
  fireEvent.click(screen.getByText("History"));
  expect(await screen.findByText("Rows 9")).toBeVisible();
  expect(calls()).toEqual([key, historyKey, historyKey]);
});

it.each(["wrong address", "wrong chain", "invalid block", "unconfirmed", "too far behind", "missing amount", "503"])(
  "does not fall back to stale or zero balances on %s", async reason => {
    const data = snapshot();
    if (reason === "wrong address") data.address = second;
    if (reason === "wrong chain") data.chainId = 1043;
    if (reason === "invalid block") data.blockHash = "0x";
    if (reason === "unconfirmed") data.indexedThroughBlock = data.blockNumber - 63;
    if (reason === "too far behind") data.blockNumber = data.indexedThroughBlock + 257;
    if (reason === "missing amount") data.balances.totalStaked = "";
    state.request.mockResolvedValue(reason === "503" ? { success: false, message: "Error 503: busy" } : success(data));
    render(app());
    expect(await screen.findByText("Stake unavailable")).toBeVisible();
    expect(screen.getByText("Balance unavailable")).toBeVisible();
    expect(screen.getByText("Rewards unavailable")).toBeVisible();
    expect(calls()).toEqual([key]);
  },
);

it("retries the combined balance read and seeds activity when the initial error clears", async () => {
  state.request.mockResolvedValueOnce({ success: false, message: "Error 503: busy" })
    .mockResolvedValueOnce(success(snapshot()));
  render(app());
  expect(await screen.findByText("Stake unavailable")).toBeVisible();
  fireEvent.click(screen.getByText("Retry"));
  expect(await screen.findByText("Rows 4")).toBeVisible();
  expect(screen.getByText("7.000000000000000001")).toBeVisible();
  expect(screen.getByText("1.5")).toBeVisible();
  expect(calls()).toEqual([key, key]);
});

it.each(["wrong principal", "wrong rewards", "wrong pool", "wrong reward principal", "wrong history wallet"])(
  "rejects inconsistent pool and activity data with %s", async reason => {
    const data = snapshot();
    if (reason === "wrong principal") data.balances.pools[0].amount = "7";
    if (reason === "wrong rewards") data.rewards.pools[0].pendingReward = "1.500000000000000001";
    if (reason === "wrong pool") data.rewards.pools[0].poolAddress = second;
    if (reason === "wrong reward principal") data.rewards.pools[0].stakedAmount = "7";
    if (reason === "wrong history wallet") data.history.activities[0].stakerAddress = second;
    state.request.mockResolvedValue(success(data));
    render(app());
    expect(await screen.findByText("Stake unavailable")).toBeVisible();
    expect(calls()).toEqual([key]);
  },
);

it("allows a fully unstaked wallet to have an exit without a reward position", async () => {
  const data = snapshot("0.0");
  data.balances.pools[0].unbondingAmount = data.balances.totalUnbonding = "7.0";
  data.rewards.pools = [];
  data.rewards.totalPendingRewards = "0.0";
  state.request.mockResolvedValue(success(data));
  render(app());
  expect(await screen.findByText("Staked 0 BDAG")).toBeVisible();
  expect(calls()).toEqual([key]);
});

it("ignores a late response across a wallet switch", async () => {
  const original = snapshot();
  let resolve!: (data: unknown) => void;
  state.request.mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockImplementation(async () => success({ ...snapshot("12.0"), history: page(11) }));
  const view = render(app());
  expect(screen.getByText("Reading")).toBeVisible();
  state.address = second;
  view.rerender(app());
  expect(await screen.findByText("Rows 11")).toBeVisible();
  await act(async () => resolve(success(original)));
  expect(screen.getByText("Staked 12 BDAG")).toBeVisible();
  expect(calls()).toEqual([key, "/portfolio/" + second]);
});

it("keeps the lightweight header read off the Portfolio route", async () => {
  state.request.mockResolvedValue(success(snapshot().balances));
  render(app("/pools"));
  expect(await screen.findByText("Staked 7 BDAG")).toBeVisible();
  expect(calls()).toEqual(["/staker/totalStaked/" + first]);
});

it("uses the existing endpoints on testnet", async () => {
  state.chain.ID = "1043";
  state.request.mockImplementation(async ({endpoint}) => success(
    endpoint === historyKey ? page(4) : endpoint.includes("rewards") ? snapshot().rewards : snapshot().balances,
  ));
  render(app());
  expect(await screen.findByText("Rows 4")).toBeVisible();
  expect(screen.getByText("Staked 7 BDAG")).toBeVisible();
  expect(screen.getByText("1.5")).toBeVisible();
  expect(calls()).not.toContain(key);
});
