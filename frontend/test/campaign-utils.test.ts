import test from "node:test";
import assert from "node:assert/strict";
import {
  accountFromWalletChange,
  availableCampaignActions,
  connectedWalletAccount,
  filterCampaigns,
  indexIsCurrent,
  isLoopbackRpcUrl,
  localTimeControlsAllowed,
  localTimeControlsConfigured,
  proportionalRefund,
  sessionFromChainChange,
  timestampAfterDeadline,
  walletErrorMessage,
} from "../src/campaign-utils.ts";

const campaigns = [
  { title: "Solar Co-op", description: "Community energy", creator: "Ridgeview", address: "0xabc", state: 0 },
  { title: "Open Toolkit", description: "Mobility for all", creator: "Civic Lab", address: "0xdef", state: 1 },
  { title: "Food Archive", description: "Local history", creator: "Common Table", address: "0xghi", state: 2 },
];

test("campaign discovery searches title, description, creator, and address", () => {
  assert.deepEqual(filterCampaigns(campaigns, "energy", "all").map(({ title }) => title), ["Solar Co-op"]);
  assert.deepEqual(filterCampaigns(campaigns, "CIVIC", "all").map(({ title }) => title), ["Open Toolkit"]);
  assert.deepEqual(filterCampaigns(campaigns, "0xghi", "all").map(({ title }) => title), ["Food Archive"]);
});

test("campaign discovery applies status filters and trims search input", () => {
  assert.deepEqual(filterCampaigns(campaigns, "  solar  ", "funding").map(({ title }) => title), ["Solar Co-op"]);
  assert.deepEqual(filterCampaigns(campaigns, "solar", "active"), []);
});

test("proportional refund uses a fixed pool and integer base units", () => {
  const pool = 600n;
  const snapshot = 1000n;
  assert.equal(proportionalRefund(400n, pool, snapshot), 240n);
  assert.equal(proportionalRefund(600n, pool, snapshot), 360n);
  assert.equal(proportionalRefund(1n, 1n, 3n), 0n);
  assert.throws(() => proportionalRefund(1n, 1n, 0n), /funding snapshot must be positive/i);
});

test("campaign index is current only for the configured chain and a caught-up cursor", () => {
  const hash = `0x${"a".repeat(64)}`;
  assert.equal(indexIsCurrent(31337, 31337, 100, 100, hash, hash), true);
  assert.equal(indexIsCurrent(31337, 31337, 99, 100, hash, hash), false);
  assert.equal(indexIsCurrent(1, 31337, 100, 100, hash, hash), false);
  assert.equal(indexIsCurrent(31337, 31337, 100, 100, hash, `0x${"b".repeat(64)}`), false);
  assert.equal(indexIsCurrent(31337, 31337, Number.NaN, 100, hash, hash), false);
});

test("local time controls require development mode, Hardhat chain, and an explicit loopback HTTP RPC", () => {
  assert.equal(isLoopbackRpcUrl("http://127.0.0.1:8545"), true);
  assert.equal(isLoopbackRpcUrl("http://localhost:8545"), true);
  assert.equal(isLoopbackRpcUrl("https://127.0.0.1:8545"), false);
  assert.equal(isLoopbackRpcUrl("http://127.0.0.1.evil.example:8545"), false);
  assert.equal(isLoopbackRpcUrl("http://example.test:8545"), false);
  assert.equal(isLoopbackRpcUrl(""), false);
  assert.equal(localTimeControlsConfigured(true, 31337n, "http://127.0.0.1:8545"), true);
  assert.equal(localTimeControlsConfigured(false, 31337n, "http://127.0.0.1:8545"), false);
  assert.equal(localTimeControlsConfigured(true, 1n, "http://127.0.0.1:8545"), false);
  assert.equal(localTimeControlsConfigured(true, 31337n, ""), false);
  assert.equal(localTimeControlsConfigured(true, 31337n, "https://rpc.example.test"), false);
  assert.equal(localTimeControlsAllowed(true, 31337n, 31337n, "http://127.0.0.1:8545"), true);
  assert.equal(localTimeControlsAllowed(true, 31337n, 1n, "http://127.0.0.1:8545"), false);
});

test("time advancement targets just after a deadline and never moves time backward", () => {
  assert.equal(timestampAfterDeadline(99n, 100n), 101n);
  assert.equal(timestampAfterDeadline(100n, 100n), undefined);
  assert.equal(timestampAfterDeadline(101n, 100n), undefined);
});

test("wallet action availability follows role, deadlines, and campaign state", () => {
  const base = {
    state: 1, isCreator: false, isBacker: true, hasVoted: false, refundClaimed: false, hasPayout: false,
    beforeFundingDeadline: false, afterFundingDeadline: false, submissionExpired: false,
    votingOpen: true, votingEnded: false,
  };
  assert.deepEqual(availableCampaignActions(base), ["vote"]);
  assert.deepEqual(availableCampaignActions({ ...base, hasVoted: true }), []);
  assert.deepEqual(availableCampaignActions({ ...base, isCreator: true }), []);
  assert.deepEqual(availableCampaignActions({ ...base, state: 2, votingOpen: false }), ["claim-refund"]);
  assert.deepEqual(availableCampaignActions({ ...base, state: 2, refundClaimed: true, votingOpen: false }), []);
  assert.deepEqual(availableCampaignActions({ ...base, state: 2, isCreator: true, isBacker: false, hasPayout: true, votingOpen: false }), ["withdraw"]);
  assert.deepEqual(availableCampaignActions({ ...base, state: 1, isCreator: false, isBacker: false, submissionExpired: true, votingOpen: false }), ["enable-refunds"]);
  assert.deepEqual(availableCampaignActions({ ...base, state: 3, isCreator: true, hasPayout: true, votingOpen: false }), ["withdraw"]);
});

test("wallet failures are explained in user-facing language", () => {
  assert.match(walletErrorMessage({ code: 4001 }), /rejected in wallet/i);
  assert.match(walletErrorMessage({ code: "INSUFFICIENT_FUNDS" }), /not enough test eth/i);
  assert.match(walletErrorMessage({ code: 4902 }), /not added to metamask/i);
  assert.match(walletErrorMessage(new Error("wrong network chainId")), /switch to the network/i);
});

test("wallet connect requires a valid account on the configured chain", () => {
  const account = "0x0000000000000000000000000000000000000001";
  assert.equal(connectedWalletAccount([account], 31337n, 31337n), account);
  assert.throws(() => connectedWalletAccount([account], 1n, 31337n), /wrong network/i);
  assert.throws(() => connectedWalletAccount([], 31337n, 31337n), /valid account/i);
});

test("account and network changes update or clear the wallet session", () => {
  const first = "0x0000000000000000000000000000000000000001";
  const second = "0x0000000000000000000000000000000000000002";
  assert.equal(accountFromWalletChange([second]), second);
  assert.equal(accountFromWalletChange([]), "");
  assert.deepEqual(sessionFromChainChange("0x7a69", 31337n, first), { chainId: 31337n, account: first });
  assert.deepEqual(sessionFromChainChange("0x1", 31337n, first), { chainId: 1n, account: "" });
});
