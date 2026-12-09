import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PoolsPage } from "@/pages/PlatformPages";
import StakePage from "@/pages/StakePage";

const state = vi.hoisted(() => ({ ready: false, message: "Mainnet pool indexing is catching up." }));
vi.mock("@/config/reown", () => ({ wagmiAdapter: { wagmiConfig: {} }, blockdagTestnet: { id: 1404 } }));
vi.mock("@/hooks/use-staking-index-status", () => ({ useStakingIndexStatus: () => state }));
vi.mock("@/hooks/use-pool-addresses", () => ({ usePoolAddresses: () => ({ pools: [], loading: false, error: null }) }));
vi.mock("@/hooks/use-staking-periods", () => ({ useStakingPeriods: () => ({ formatted: { initialBondingTitle: "28 days" } }) }));
vi.mock("@/hooks/use-contract-version", () => ({ useContractVersion: () => ({ minStake: 1 }) }));
vi.mock("@/components/ui/StakeModal", () => ({ StakeModal: () => null }));
vi.mock("swr", () => ({ default: () => ({ data: { pools: [] }, isLoading: false, error: null }) }));

afterEach(cleanup);

it.each([
  ["Pools", PoolsPage, "No pools match that search."],
  ["Stake", StakePage, "No open pools returned."],
] as const)("%s distinguishes an incomplete pool index from a verified empty list", (_label, Page, emptyMessage) => {
  state.ready = false;
  const { rerender } = render(<MemoryRouter><Page /></MemoryRouter>);
  expect(screen.getByRole("status")).toHaveTextContent(state.message);
  expect(screen.queryByText(emptyMessage)).not.toBeInTheDocument();
  state.ready = true;
  rerender(<MemoryRouter><Page /></MemoryRouter>);
  expect(screen.getByText(emptyMessage)).toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
