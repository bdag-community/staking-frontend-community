import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { parseEther } from "viem";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StakeModal } from "@/components/ui/StakeModal";
import { TooltipProvider } from "@/components/ui/tooltip";

const wallet = "0x3333333333333333333333333333333333333333";
const lowest = {
  poolAddress: "0x1111111111111111111111111111111111111111",
  name: "Small pool", totalStaked: "10", apy: { yearlyApy: 7.25 },
};
const selected = {
  poolAddress: "0x2222222222222222222222222222222222222222",
  name: "Selected pool", totalStaked: "500", apy: { yearlyApy: 12.75 },
};
const poolDetails = {
  address: selected.poolAddress, status: "active", name: selected.name,
  terms: { openForDelegation: true },
  figures: { apy: selected.apy, totalStaked: selected.totalStaked },
};
const figuresKey = `/pools/${selected.poolAddress}/figures`;
const index = { data: poolDetails as typeof poolDetails | undefined, ready: true };
const connection = { connected: true, chainId: 1404, hash: "0x1234" as string | undefined };
const stake = vi.fn();
const setIsSuccess = vi.fn();
const { quote, readPool } = vi.hoisted(() => ({ quote: vi.fn(), readPool: vi.fn() }));

vi.mock("@/config/env", () => ({
  ENV: { NETWORK_LABEL: "BlockDAG Mainnet", CHAIN: { ID: "1404", STAKING_CONTRACT_ADDRESS: "0x1000000000000000000000000000000000000020" } },
}));
vi.mock("@/config/reown", () => ({ blockdagTestnet: { id: 1404 } }));
vi.mock("@/hooks/use-wallet", () => ({
  useWallet: () => ({ isConnected: connection.connected, chainId: connection.chainId, address: connection.connected ? wallet : undefined, balanceData: { value: parseEther("100") } }),
}));
vi.mock("@/hooks/use-wallet-network-validation", () => ({
  useWalletNetworkValidation: () => ({ genesisHash: connection.hash, expectedGenesisHash: "0x1234", isGenesisChecking: false }),
}));
vi.mock("@/hooks/use-contract-version", () => ({
  useContractVersion: () => ({ version: "2.0.0", minStake: 1, minStakeRaw: parseEther("1") }),
}));
vi.mock("@/hooks/use-staking-periods", () => ({
  useStakingPeriods: () => ({ formatted: { initialBondingTitle: "28-Day", unbondingHyphenated: "21-day" } }),
}));
vi.mock("@/hooks/use-total-staked", () => ({ useTotalStaked: () => ({ refetch: vi.fn() }) }));
vi.mock("@/hooks/use-api", () => ({ default: () => vi.fn() }));
vi.mock("swr", () => ({ default: readPool }));
vi.mock("@/hooks/use-lowest-pool", () => ({
  useLowestPool: () => ({ lowestPool: lowest, lowestPoolApy: lowest.apy.yearlyApy }),
}));
vi.mock("@/hooks/use-staking-index-status", () => ({
  useStakingIndexStatus: () => ({ ready: index.ready, message: index.ready ? null : "Index catching up" }),
}));
vi.mock("@/hooks/use-staking-contract", () => ({
  DEFAULT_STAKE_NETWORK_FEE_WEI: 10n ** 16n,
  getMaxStakeQuote: quote,
  useStakingContract: () => ({ stake, setIsSuccess, isPending: false, isConfirming: false, isSuccess: false }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  quote.mockResolvedValue({
    balance: parseEther("100"), networkFee: parseEther("0.01"), amount: parseEther("99.99"),
  });
  index.data = poolDetails;
  index.ready = true;
  Object.assign(connection, { connected: true, chainId: 1404, hash: "0x1234" });
  readPool.mockImplementation((key: string | null) => ({
    data: key === figuresKey ? index.data : undefined, isLoading: false, error: undefined,
  }));
});
afterEach(cleanup);

function reviewStake() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <MemoryRouter initialEntries={["/stake"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <StakeModal pool={selected.poolAddress} isOpen onClose={vi.fn()} />
        </TooltipProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByRole("spinbutton", { name: "Enter BDAG Amount" }), { target: { value: "5.25" } });
  return screen.getByRole("button", { name: "Confirm Stake" });
}

it("reviews, quotes and stakes the selected pool even when another pool has less stake", async () => {
  const confirm = reviewStake();
  await waitFor(() => expect(screen.getByRole("button", { name: "MAX" })).toBeEnabled());
  expect(screen.getByText(/12\.75%/)).toBeVisible();
  expect(screen.getByText(selected.poolAddress)).toBeVisible();
  expect(screen.getByRole("dialog")).toHaveAccessibleName(/Selected pool/);
  expect(screen.queryByText(/7\.25%/)).not.toBeInTheDocument();
  expect(screen.getByText(/28-Day initial bonding/i)).toBeVisible();
  expect(screen.getByText(/21-day unbonding period/i)).toBeVisible();
  expect(readPool.mock.calls[0]?.[0]).toBe(figuresKey);
  expect(quote).toHaveBeenCalledWith(wallet, selected.poolAddress, parseEther("1"));
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  expect(stake).toHaveBeenCalledExactlyOnceWith(selected.poolAddress, "5.25");
});

it.each([
  ["missing", undefined, true],
  ["inactive", { ...poolDetails, status: "inactive" }, true],
  ["closed for delegation", { ...poolDetails, terms: { openForDelegation: false } }, true],
  ["different from the returned address", { ...poolDetails, address: lowest.poolAddress }, true],
  ["in an index that is still catching up", poolDetails, false],
] as const)("blocks confirmation when the selected pool is %s", (_reason, data, ready) => {
  index.data = data;
  index.ready = ready;
  const confirm = reviewStake();
  expect(confirm).toBeDisabled();
  expect(readPool.mock.calls[0]?.[0]).toBe(ready ? figuresKey : null);
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.getByRole("button", { name: "MAX" })).toBeDisabled();
  expect(quote).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(stake).not.toHaveBeenCalled();
});

it("blocks a cached pool when its figures failed to refresh", () => {
  readPool.mockReturnValue({ data: poolDetails, isLoading: false, error: new Error("Pool unavailable") });
  expect(reviewStake()).toBeDisabled();
  expect(screen.queryByText(/12\.75%/)).not.toBeInTheDocument();
  expect(quote).not.toHaveBeenCalled();
});

it.each([
  ["disconnected", false, 1404, undefined, /connect your wallet on BlockDAG Mainnet .*1404/i],
  ["unverified", true, 1404, undefined, /unable to verify/i],
  ["on another chain", true, 1043, "0x1234", /switch.*1404/i],
  ["on a different genesis", true, 1404, "0x9876", /different BlockDAG network.*1404/i],
] as const)("shows accurate guidance and blocks a stake when the wallet is %s", (_state, connected, chainId, hash, message) => {
  Object.assign(connection, { connected, chainId, hash });
  const confirm = reviewStake();
  expect(screen.getByRole("status")).toHaveTextContent(message);
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/devnet/i);
  expect(confirm).toBeDisabled();
  expect(screen.getByRole("button", { name: "MAX" })).toBeDisabled();
  fireEvent.click(confirm);
  expect(stake).not.toHaveBeenCalled();
});
