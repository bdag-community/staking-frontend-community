import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import PortfolioPage from "@/pages/PortfolioPage";

const wallet = vi.hoisted(() => ({
  address: "0x0000000000000000000000000000000000000001",
  pool: "0x0000000000000000000000000000000000000002",
  amount: "123.000000000000000001",
  failed: "",
  loadingBonding: false,
  cachedActivity: false,
  manyPools: false,
  requests: 1,
  historyRetry: vi.fn(),
  totalRetry: vi.fn(),
  unstake: vi.fn(),
  pools: vi.fn(() => ({ stakedPools: [] })),
  periods: vi.fn(() => ({ formatted: { unbondingHyphenated: "7-day" }, unbondingPeriod: 604800 })),
}));
const failure = (key: string) => wallet.failed === key ? "Service error" : null;

vi.mock("swr", () => ({ default: () => ({}) }));
vi.mock("@/hooks/use-wallet", () => ({ useWallet: () => ({ isConnected: true, address: wallet.address }) }));
vi.mock("@/hooks/use-api", () => ({ default: () => vi.fn() }));
vi.mock("@/hooks/use-staking-contract", () => ({ useStakingContract: () => ({ unstakeAll: wallet.unstake }) }));
vi.mock("@/hooks/use-contract-version", () => ({ useContractVersion: () => ({ minStake: 1 }) }));
vi.mock("@/hooks/use-staking-periods", () => ({ useStakingPeriods: wallet.periods }));
vi.mock("@/hooks/use-user-staked-pools", () => ({ useUserStakedPools: wallet.pools }));
vi.mock("@/hooks/use-total-staked", () => ({
  useTotalStaked: () => ({
    totalStaked: wallet.manyPools ? "201" : wallet.amount, totalClaimedAmount: "45", weeklyEarnings: "6",
    pools: wallet.manyPools ? Array.from({ length: 201 }, (_, index) => ({
      poolAddress: "0x" + (index + 2).toString(16).padStart(40, "0"), amount: "1",
    })) : [{ poolAddress: wallet.pool, amount: wallet.amount }],
    error: failure("total"), refetch: wallet.totalRetry,
  }),
}));
vi.mock("@/hooks/use-user-rewards", () => ({
  useUserRewards: () => ({
    totalPendingRewards: wallet.manyPools ? "201" : "7",
    poolRewards: wallet.manyPools ? Array.from({ length: 201 }, (_, index) => ({
      poolAddress: "0x" + (index + 2).toString(16).padStart(40, "0"), pendingReward: "1",
    })) : [{ poolAddress: wallet.pool, pendingReward: "7" }],
    error: failure("rewards"),
  }),
}));
vi.mock("@/hooks/use-recent-history", () => ({
  useRecentHistory: () => ({
    history: wallet.cachedActivity ? [{
      id: 1, txHash: "0x" + "f".repeat(64), timestamp: "2026-12-15T00:00:00Z", eventType: "Staked", amount: "123",
    }] : [],
    isLoadingHistory: Boolean(failure("history")), isInitialLoading: false,
    error: failure("history"), refetch: wallet.historyRetry,
  }),
}));
vi.mock("@/hooks/use-unbonding-requests", () => ({
  useUnbondingRequests: () => ({
    unbondingRequests: Array.from({ length: wallet.requests }, () => ({
      amount: 8n * 10n ** 18n, releaseTime: 900n, pool: wallet.pool, isClaimed: false,
    })),
    error: failure("unbonding"),
  }),
}));
vi.mock("@/hooks/use-epoch-status", () => ({
  useEpochStatus: () => ({ epoch: 2, timeRemaining: 60, error: failure("epoch") }),
}));
vi.mock("@/hooks/use-initial-bonding-period", () => ({
  useInitialBondingPeriod: () => ({ bondingEndsAt: 500, isLoading: wallet.loadingBonding, error: failure("bonding") }),
}));
vi.mock("@/hooks/use-chain-time", () => ({
  useChainTime: () => ({ chainTime: 1000, error: failure("clock") }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  wallet.failed = "";
  wallet.loadingBonding = false;
  wallet.cachedActivity = false;
  wallet.manyPools = false;
  wallet.requests = 1;
});
afterEach(cleanup);

const page = () => (
  <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <TooltipProvider><PortfolioPage /></TooltipProvider>
  </MemoryRouter>
);
const button = (name: RegExp) => screen.getByRole("button", { name });
const click = async (name: RegExp) => act(async () => { button(name).click(); });

it("keeps verified balances during a history failure and only shows an empty result after a successful retry", async () => {
  wallet.failed = "history";
  const view = render(page());
  expect(screen.getByText("123")).toBeVisible();
  expect(screen.getByText("7")).toBeVisible();
  expect(screen.getByText("8")).toBeVisible();
  expect(screen.queryByText(/no recent activity/i)).not.toBeInTheDocument();
  expect(button(/unstake my stake/i)).toBeDisabled();
  await click(/retry activity/i);
  expect(wallet.historyRetry).toHaveBeenCalledOnce();
  wallet.failed = "";
  view.rerender(page());
  expect(screen.getByText(/no recent activity/i)).toBeVisible();
  expect(button(/unstake my stake/i)).toBeEnabled();
});

it("preserves previously loaded activity when a refresh fails", () => {
  wallet.failed = "history";
  wallet.cachedActivity = true;
  render(page());
  expect(screen.getByRole("cell", { name: "Staked" })).toBeVisible();
  expect(button(/retry activity/i)).toBeEnabled();
});

it("keeps stake and rewards visible while checking whether withdrawals are unlocked", () => {
  wallet.loadingBonding = true;
  const view = render(page());
  expect(screen.getByText("123")).toBeVisible();
  expect(screen.getByText("7")).toBeVisible();
  expect(screen.queryByText("8")).not.toBeInTheDocument();
  expect(button(/claim released/i)).toBeDisabled();
  wallet.loadingBonding = false;
  view.rerender(page());
  expect(screen.getByText("8")).toBeVisible();
  expect(button(/claim released/i)).toBeEnabled();
});

it.each<[string, string[]]>([
  ["total", ["123", "45", "6"]],
  ["rewards", ["7"]],
  ["unbonding", ["8", "0"]],
  ["clock", ["8", "0"]],
  ["bonding", ["8"]],
  ["epoch", []],
])("only hides values affected by a failed %s read and locks actions", (source, hidden) => {
  wallet.failed = source;
  render(page());
  for (const value of ["123", "45", "6", "7", "8", "0"]) {
    if (hidden.includes(value)) expect(screen.queryByText(value)).not.toBeInTheDocument();
    else expect(screen.getByText(value)).toBeVisible();
  }
  expect(screen.queryAllByText("Unavailable")).toHaveLength(hidden.length);
  expect(button(/^stake$/i)).toBeDisabled();
  expect(button(/unstake rewards/i)).toBeDisabled();
  expect(button(/unstake my stake/i)).toBeDisabled();
  expect(button(/claim released/i)).toBeDisabled();
});

it("retries the failed balance read without refreshing unrelated activity", async () => {
  wallet.failed = "total";
  render(page());
  await click(/retry balances/i);
  expect(wallet.totalRetry).toHaveBeenCalledOnce();
  expect(wallet.historyRetry).not.toHaveBeenCalled();
});

it("uses the same exact pool amounts as the total and waits until the dialog opens to read policy", async () => {
  render(page());
  expect(wallet.pools).not.toHaveBeenCalled();
  expect(wallet.periods).not.toHaveBeenCalled();
  await click(/unstake my stake/i);
  expect(wallet.periods).toHaveBeenCalled();
  await click(/^max$/i);
  await click(/confirm unstake/i);
  expect(wallet.unstake).toHaveBeenCalledWith([
    { poolAddress: wallet.pool, stakedAmount: wallet.amount, rewardAmount: "7" },
  ], true, undefined, "unstakeStake");
});

it("prevents an open dialog from submitting if a required read fails", async () => {
  const view = render(page());
  await click(/unstake my stake/i);
  await click(/^max$/i);
  wallet.failed = "rewards";
  view.rerender(page());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(wallet.unstake).not.toHaveBeenCalled();
});

it.each([/unstake my stake/i, /unstake rewards/i])("limits %s by free slots including matured requests", async (action) => {
  wallet.manyPools = true;
  render(page());
  await click(action);
  expect(screen.getByText(/Max covers this batch only/)).toBeVisible();
  await click(/^max$/i);
  expect(screen.getByDisplayValue("99")).toBeVisible();
  await click(/confirm unstake/i);
  expect(wallet.unstake).toHaveBeenCalledOnce();
  expect(wallet.unstake.mock.calls[0][0]).toHaveLength(99);
});

it("closes an open withdrawal when the queue fills and still allows eligible claims", async () => {
  wallet.requests = 99;
  const view = render(page());
  await click(/unstake my stake/i);
  await click(/^max$/i);
  wallet.requests = 100;
  view.rerender(page());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.getByText(/unbonding queue is full/i)).toBeVisible();
  expect(button(/unstake rewards/i)).toBeDisabled();
  expect(button(/unstake my stake/i)).toBeDisabled();
  expect(button(/claim released/i)).toBeEnabled();
  expect(button(/^stake$/i)).toBeEnabled();
  expect(wallet.unstake).not.toHaveBeenCalled();
});
