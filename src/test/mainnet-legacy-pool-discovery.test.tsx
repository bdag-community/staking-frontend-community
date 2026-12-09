import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SWRConfig } from "swr";
import { parseEther } from "viem";
import { afterEach, expect, it, vi } from "vitest";
import { LegacyPage } from "@/pages/PlatformPages";

const fixture = vi.hoisted(() => ({
  wallet: "0x2222222222222222222222222222222222222222",
  inactivePool: "0x1111111111111111111111111111111111111111",
  emptyPool: "0x3333333333333333333333333333333333333333",
  v1: "0x08bd519f611556dc148e7bffe8d6f078f23a8ef7",
  request: vi.fn(),
  read: vi.fn(),
}));

vi.mock("@/config/env", () => ({
  ENV: { CHAIN: { ID: "1404", STAKING_V1_ADDRESS: fixture.v1 }, LEGACY_AVAILABLE: true, CURRENT_URL: "/portfolio" },
}));
vi.mock("@/config/reown", () => ({ wagmiAdapter: { wagmiConfig: {} }, blockdagTestnet: { id: 1404 } }));
vi.mock("@wagmi/core", async (original) => ({
  ...await original<typeof import("@wagmi/core")>(),
  getBlockNumber: async () => 42n,
}));
vi.mock("@/utils/contract-calls", async (original) => ({
  ...await original<typeof import("@/utils/contract-calls")>(),
  readContractWithRetry: fixture.read,
}));
vi.mock("@/hooks/use-api", () => ({ default: () => fixture.request }));
vi.mock("@/hooks/use-wallet", () => ({ useWallet: () => ({ address: fixture.wallet, isConnected: true }) }));
vi.mock("@/hooks/use-staking-index-status", () => ({
  useStakingIndexStatus: () => ({ legacyHistoryIncomplete: false, legacyPoolDiscoveryIncomplete: false }),
}));
vi.mock("@/hooks/use-pool-addresses", () => ({
  usePoolAddresses: () => ({ pools: [], loading: false, error: null, hasMore: false }),
}));
vi.mock("@/hooks/use-unbonding-requests", () => ({
  useUnbondingRequests: () => ({ unbondingRequests: [], isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("@/hooks/use-staking-contract", () => ({
  useStakingContract: () => ({ isPending: false, transactionStatus: null, unstake: vi.fn(), claim: vi.fn() }),
}));
vi.mock("@/hooks/use-chain-time", () => ({ useChainTime: () => ({ chainTime: 100, error: null }) }));
vi.mock("@/hooks/use-initial-bonding-period", () => ({
  useInitialBondingPeriod: () => ({ bondingEndsAt: 0, isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("@/hooks/use-staking-periods", () => ({
  useStakingPeriods: () => ({ formatted: { unbondingPlain: "3 weeks" }, isLoading: false, error: null }),
}));

afterEach(cleanup);

it("finds an inactive pool from Legacy activity and renders its current V1 balance", async () => {
  fixture.request.mockImplementation(async ({ endpoint }: { endpoint: string }) => ({
    success: true,
    data: endpoint.endsWith("/legacy") ? {
      wallet: fixture.wallet,
      activities: [{
        poolAddress: "invalid",
        fromPoolAddress: fixture.inactivePool,
        toPoolAddress: fixture.emptyPool,
        amount: "9999",
      }],
      historyCoverage: { legacy: { eventHistoryComplete: true, poolDiscoveryComplete: false } },
    } : { pools: [] },
  }));
  const mockValues = { stakerPoolShares: "2", stakerPrincipalBDAG: "3", poolTotalAssets: "15", poolTotalShares: "5" } as const;
  fixture.read.mockImplementation(async (_config: unknown, read: { functionName: keyof typeof mockValues; args: string[] }) =>
    read.args.at(-1) === fixture.inactivePool ? parseEther(mockValues[read.functionName]) : 0n,
  );

  render(<SWRConfig value={{ provider: () => new Map() }}><MemoryRouter><LegacyPage /></MemoryRouter></SWRConfig>);

  expect(await screen.findByText(/6 BDAG redeemable at block 42 · 3 BDAG principal/)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: `Unstake amount for ${fixture.inactivePool}` })).toHaveValue("6");
  expect(screen.queryByText(fixture.emptyPool)).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Pool discovery is incomplete.");
  expect(screen.getByText("Missing a pool? Enter its address")).toBeInTheDocument();
  expect(fixture.request).toHaveBeenCalledWith({ endpoint: `/staker/${fixture.wallet}/legacy` });
  expect(fixture.read.mock.calls.every(([, read]) => read.address === fixture.v1 && read.blockNumber === 42n)).toBe(true);
  expect(fixture.read).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ functionName: "stakerPoolShares", args: [fixture.wallet, fixture.wallet] }),
    expect.anything(),
  );
});
