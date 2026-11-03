import "./style.css";
import {
  accountFromWalletChange,
  availableCampaignActions,
  connectedWalletAccount,
  filterCampaigns,
  indexIsCurrent,
  localTimeControlsAllowed,
  localTimeControlsConfigured,
  proportionalRefund,
  sessionFromChainChange,
  timestampAfterDeadline,
  walletErrorMessage,
  type CampaignFilter,
} from "./campaign-utils";
import {
  BrowserProvider,
  Contract,
  JsonRpcProvider,
  ZeroAddress,
  formatEther,
  keccak256,
  parseEther,
  toUtf8Bytes,
  type InterfaceAbi,
} from "ethers";

type Wallet = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (value: unknown) => void): void;
};

declare global {
  interface Window {
    ethereum?: Wallet;
  }
}

type Milestone = {
  description: string;
  allocationBps: bigint;
  evidenceURI: string;
  evidenceHash: string;
  votingEndsAt: bigint;
  yesWeight: bigint;
  noWeight: bigint;
  status: number;
};

type Campaign = {
  address: string;
  title: string;
  description: string;
  creator: string;
  goal: bigint;
  fundingDeadline: bigint;
  state: number;
  totalRaised: bigint;
  snapshot: bigint;
  currentMilestone: number;
  submissionDeadline: bigint;
  released: bigint;
  payoutLiability: bigint;
  refundPool: bigint;
  refunded: bigint;
  balance: bigint;
  contribution: bigint;
  hasVoted: boolean;
  refundClaimed: boolean;
  payout: bigint;
  milestones: Milestone[];
};

type Deployment = { chainId: string; factoryAddress: string; networkName: string };
type Tx = { wait: () => Promise<unknown> };

const CHAIN_ID = BigInt(import.meta.env.VITE_CHAIN_ID || "31337");
const EXPLICIT_RPC_URL = import.meta.env.VITE_RPC_URL?.trim() ?? "";
const RPC_URL = EXPLICIT_RPC_URL || (CHAIN_ID === 31337n ? "http://127.0.0.1:8545" : "");
const LOCAL_TIME_CONTROL_CONFIGURED = import.meta.env.DEV
  && localTimeControlsConfigured(import.meta.env.DEV, CHAIN_ID, EXPLICIT_RPC_URL);
const provider = new JsonRpcProvider(RPC_URL);
const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Application root was not found");
const appRoot = app;

let deployment: Deployment | undefined;
let factoryAbi: InterfaceAbi | undefined;
let campaignAbi: InterfaceAbi | undefined;
let browserProvider: BrowserProvider | undefined;
let signerAddress = "";
let walletChainId = 0n;
let campaigns: Campaign[] = [];
let campaignQuery = "";
let campaignFilter: CampaignFilter = "all";
let indexedAddresses: Set<string> | null = null;
let chainSnapshotBlock = 0;
let indexSearchSequence = 0;
let refreshTimer = 0;
let walletEventsAttached = false;
let refreshSequence = 0;
let chainTimestamp = 0;
let localTimeControlAvailable = false;
let localTimeControlError = "";

const stateLabels = ["Funding", "Active", "Refundable", "Completed"];
const milestoneLabels = ["Awaiting submission", "Voting open", "Approved", "Rejected"];

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character] ?? character);

function eth(value: bigint): string {
  const [whole, fraction = ""] = formatEther(value).split(".");
  const decimal = fraction.replace(/0+$/, "").slice(0, 6);
  return `${whole}${decimal ? `.${decimal}` : ""} ETH`;
}

function evidenceHref(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") return escapeHtml(url.href);
  } catch {
    return undefined;
  }
  return undefined;
}

function showStatus(state: "pending" | "confirmed" | "failed" | "rejected", message: string): void {
  const node = document.querySelector<HTMLParagraphElement>("#transaction-status");
  if (!node) return;
  node.textContent = message;
  node.dataset.state = state;
  node.hidden = false;
}

function localTimeControlConfigured(): boolean {
  return LOCAL_TIME_CONTROL_CONFIGURED;
}

async function localDevelopmentRpc(method: string, params: unknown[] = []): Promise<unknown> {
  if (!localTimeControlConfigured()) {
    throw new Error("Time controls require development mode, chain 31337, and an explicitly configured loopback VITE_RPC_URL.");
  }
  const response = await fetch(EXPLICIT_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`Local Hardhat RPC ${method} failed with HTTP ${response.status}.`);
  const body = await response.json() as { result?: unknown; error?: { code?: number; message?: string } };
  if (body.error) {
    throw new Error(`Local Hardhat RPC ${method} failed (${body.error.code ?? "RPC error"}): ${body.error.message ?? "No error message returned."}`);
  }
  if (!("result" in body)) throw new Error(`Local Hardhat RPC ${method} returned no result.`);
  return body.result;
}

function formatChainTime(timestamp: number | bigint): string {
  return new Date(Number(timestamp) * 1000).toLocaleString();
}

function errorText(error: unknown): string {
  return walletErrorMessage(error);
}

function render(): void {
  appRoot.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="#" aria-label="FUNDX home"><span class="brand-symbol">F</span><span>FUNDX</span></a>
        <div class="nav-label">WORKSPACE</div>
        <nav aria-label="Main navigation"><a class="nav-item active" href="#overview"><span class="nav-icon">⌂</span>Overview</a><a class="nav-item" href="#campaigns"><span class="nav-icon">▤</span>Campaigns</a></nav>
        <div class="sidebar-bottom"><div class="demo-note"><span class="demo-indicator"></span><div><strong>Hardhat Local</strong><small>Chain 31337 · test ETH only</small></div></div><div class="profile-button"><span class="avatar">W</span><span><strong id="wallet-account">Wallet disconnected</strong><small id="wallet-network">Read-only view</small></span></div></div>
      </aside>
      <main class="main-content" id="overview">
        <header class="topbar"><div class="breadcrumb">Workspace <span>/</span> Campaigns</div><div class="topbar-actions"><span class="network-label" id="network-status"><span class="network-dot"></span>Connecting to local chain</span><button class="primary-button" id="connect-wallet" type="button">Connect wallet</button></div></header>
        <section class="welcome-section"><div><p class="eyebrow">FUNDX MILESTONE 4 <span class="live-pill" id="network-pill">LOCAL TEST NETWORK</span></p><h1>Funding with<br />visible progress.</h1><p class="welcome-copy">Campaign funds stay in escrow until milestone votes approve each release.</p></div><button class="primary-button" id="open-create" type="button"><span aria-hidden="true">＋</span> Create campaign</button></section>
        <section class="metrics" aria-label="On-chain campaign summary"><div class="metric"><span class="metric-label">CAMPAIGNS</span><strong id="campaign-count">0</strong><span class="metric-caption">from the connected factory</span></div><div class="metric"><span class="metric-label">ESCROW BALANCE</span><strong id="escrow-total">0 ETH</strong><span class="metric-caption">live chain balances</span></div><div class="metric"><span class="metric-label">NETWORK</span><strong id="chain-id">Unavailable</strong><span class="metric-caption" id="network-caption">Configured deployment</span></div></section>
        <section class="rules-panel" aria-label="How campaign governance works"><strong>Before you contribute</strong><span>Backers vote in proportion to contributions. A milestone needs at least 50% turnout and more than half of votes cast to pass. Voting lasts 72 hours. If a milestone fails or is missed, remaining escrow becomes refundable; already released funds are not.</span></section>
        <section class="campaign-section" id="campaigns"><div class="section-heading"><div><p class="eyebrow">CONFIRMED CONTRACT STATE</p><h2 id="campaign-heading">Campaigns</h2></div><div class="section-controls"><label class="search-box"><span aria-hidden="true">⌕</span><input id="campaign-search" type="search" placeholder="Search title, story, creator" aria-label="Search campaigns" /></label><select class="filter-select" id="campaign-filter" aria-label="Filter campaigns by status"><option value="all">All statuses</option><option value="funding">Funding</option><option value="active">In progress</option><option value="refundable">Refundable</option><option value="completed">Completed</option></select><button class="filter-button" id="refresh" type="button">Refresh</button></div></div><p class="index-status" id="index-status" role="status" aria-live="polite">Campaign index has not been checked.</p><button class="back-to-campaigns" id="show-all-campaigns" type="button" hidden>← Show all campaigns</button><p class="transaction-status" id="transaction-status" role="status" aria-live="polite" hidden></p><div class="campaign-list" id="campaign-list"><p class="empty-state">Loading deployment...</p></div><p class="prototype-disclaimer">Transactions require wallet confirmation. Testnet and local ETH have no real value. Never use Hardhat demo keys on a public network.</p></section>
        <footer class="page-footer"><span>FUNDX <span class="footer-divider">/</span> MILESTONE 4</span><span id="factory-address">Factory not loaded</span></footer>
      </main>
    </div>
    <dialog id="campaign-dialog" class="campaign-dialog"><form id="campaign-form"><div class="dialog-heading"><div><p class="eyebrow">ON-CHAIN CAMPAIGN</p><h2>Create a campaign</h2></div><button class="icon-button close-dialog" type="button" aria-label="Close dialog">×</button></div><label class="field-label" for="campaign-title">Title</label><input class="form-input" id="campaign-title" name="title" maxlength="100" required /><label class="field-label" for="campaign-description">Project description <span class="field-hint">(public and stored on-chain)</span></label><textarea class="form-input description-input" id="campaign-description" name="description" maxlength="1000" rows="4" required placeholder="What are you building, who benefits, and how will milestones show progress?"></textarea><div class="form-grid"><div><label class="field-label" for="campaign-goal">Goal (ETH)</label><input class="form-input" id="campaign-goal" name="goal" type="number" min="0.000000000000000001" step="any" required /></div><div><label class="field-label" for="funding-days">Funding period (days)</label><input class="form-input" id="funding-days" name="days" type="number" min="1" max="90" value="7" required /></div></div><p class="eyebrow milestone-form-label">MILESTONES · ALLOCATIONS TOTAL 100%</p><div class="milestone-input-row"><input class="form-input" name="milestone1" aria-label="Milestone 1" maxlength="120" value="Complete the first deliverable" required /><input class="form-input allocation-input" name="allocation1" aria-label="Milestone 1 allocation basis points" type="number" min="1" max="9999" value="4000" required /><span>bps</span></div><div class="milestone-input-row"><input class="form-input" name="milestone2" aria-label="Milestone 2" maxlength="120" value="Complete the second deliverable" required /><input class="form-input allocation-input" name="allocation2" aria-label="Milestone 2 allocation basis points" type="number" min="1" max="9999" value="3000" required /><span>bps</span></div><div class="milestone-input-row"><input class="form-input" name="milestone3" aria-label="Milestone 3" maxlength="120" value="Deliver the final project" required /><input class="form-input allocation-input" name="allocation3" aria-label="Milestone 3 allocation basis points" type="number" min="1" max="9999" value="3000" required /><span>bps</span></div><p class="dialog-note">The description is permanent and public on this chain. A confirmed wallet transaction deploys a separate Campaign contract.</p><div class="dialog-actions"><button class="secondary-button close-dialog" type="button">Cancel</button><button class="primary-button" type="submit">Create on-chain</button></div></form></dialog>
    <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

  bindEvents();
  void refreshCampaigns();
  refreshTimer = window.setInterval(() => void refreshCampaigns(), 10_000);
}

async function loadDeployment(): Promise<void> {
  const responses = await Promise.all([
    fetch(`/deployments/${CHAIN_ID}.json`),
    fetch("/contracts/factory-abi.json"),
    fetch("/contracts/campaign-abi.json"),
  ]);
  if (responses.some((response) => !response.ok)) {
    throw new Error(`Deployment files for chain ${CHAIN_ID} are missing. Deploy the factory for this network and restart Vite.`);
  }
  [deployment, factoryAbi, campaignAbi] = await Promise.all(responses.map((response) => response.json())) as [Deployment, InterfaceAbi, InterfaceAbi];
  if (BigInt(deployment.chainId) !== CHAIN_ID) throw new Error(`Deployment config does not match configured chain ${CHAIN_ID}.`);
}

async function refreshCampaigns(forceLatest = false): Promise<boolean> {
  const sequence = ++refreshSequence;
  try {
    if (!deployment || !factoryAbi || !campaignAbi) await loadDeployment();
    const network = await provider.getNetwork();
    if (network.chainId !== CHAIN_ID) throw new Error(`RPC is not connected to configured chain ${CHAIN_ID}.`);
    localTimeControlAvailable = false;
    localTimeControlError = "";
    if (LOCAL_TIME_CONTROL_CONFIGURED) {
      try {
        const rpcChainId = BigInt(String(await localDevelopmentRpc("eth_chainId")));
        if (!localTimeControlsAllowed(import.meta.env.DEV, CHAIN_ID, rpcChainId, EXPLICIT_RPC_URL)
          || network.chainId !== 31337n) {
          throw new Error("The configured local RPC is not connected to Hardhat chain 31337.");
        }
        localTimeControlAvailable = true;
      } catch (error) {
        localTimeControlError = errorText(error);
      }
    }
    const blockTag = forceLatest
      ? Number(BigInt(String(await provider.send("eth_blockNumber", []))))
      : await provider.getBlockNumber();
    if (!Number.isSafeInteger(blockTag)) throw new Error("The current RPC block number is invalid.");
    chainSnapshotBlock = blockTag;
    const snapshotBlock = await provider.getBlock(blockTag);
    if (!snapshotBlock) throw new Error("Unable to load the latest local block.");
    chainTimestamp = snapshotBlock.timestamp;
    const readAt = async <T>(contract: Contract, method: string, ...args: unknown[]): Promise<T> => {
      try {
        return await contract.getFunction(method).staticCall(...args, { blockTag }) as T;
      } catch (error) {
        throw new Error(`${method}: ${errorText(error)}`, { cause: error });
      }
    };
    const factory = new Contract(deployment!.factoryAddress, factoryAbi!, provider);
    const count = Number(await readAt<bigint>(factory, "campaignCount"));
    const loaded: Campaign[] = [];

    for (let index = 0; index < Math.min(count, 100); index += 1) {
      const address = await readAt<string>(factory, "campaignAt", index);
      const contract = new Contract(address, campaignAbi!, provider);
      const [title, description, creator, goal, fundingDeadline, state, totalRaised, snapshot,
        currentMilestone, submissionDeadline, released, payoutLiability, refundPool, refunded, milestoneCount] = await Promise.all([
        readAt<string>(contract, "title"), readAt<string>(contract, "description"), readAt<string>(contract, "creator"), readAt<bigint>(contract, "goalWei"),
        readAt<bigint>(contract, "fundingDeadline"), readAt<bigint>(contract, "state"), readAt<bigint>(contract, "totalRaised"),
        readAt<bigint>(contract, "fundingSnapshot"), readAt<bigint>(contract, "currentMilestoneIndex"),
        readAt<bigint>(contract, "submissionDeadline"), readAt<bigint>(contract, "releasedTotal"),
        readAt<bigint>(contract, "payoutLiability"), readAt<bigint>(contract, "refundPoolSnapshot"),
        readAt<bigint>(contract, "totalRefunded"),
        readAt<bigint>(contract, "milestoneCount"),
      ]);
      const currentIndex = Number(currentMilestone);
      const [contribution, hasVoted, refundClaimed, payout, balance] = await Promise.all([
        readAt<bigint>(contract, "contributions", signerAddress || ZeroAddress),
        currentIndex < Number(milestoneCount) ? readAt<boolean>(contract, "hasVoted", currentIndex, signerAddress || ZeroAddress) : Promise.resolve(false),
        signerAddress ? readAt<boolean>(contract, "refundClaimed", signerAddress) : Promise.resolve(false),
        readAt<bigint>(contract, "withdrawablePayout", creator),
        provider.getBalance(address, blockTag),
      ]);
      const milestones: Milestone[] = [];
      for (let milestoneIndex = 0; milestoneIndex < Number(milestoneCount); milestoneIndex += 1) {
        const result = await readAt<Record<string, unknown>>(contract, "getMilestone", milestoneIndex);
        milestones.push({
          description: String(result.description), allocationBps: BigInt(String(result.allocationBps)),
          evidenceURI: String(result.evidenceURI), evidenceHash: String(result.evidenceHash),
          votingEndsAt: BigInt(String(result.votingEndsAt)), yesWeight: BigInt(String(result.yesWeight)),
          noWeight: BigInt(String(result.noWeight)), status: Number(result.status),
        });
      }
      loaded.push({
        address, title, description, creator, goal, fundingDeadline, state: Number(state), totalRaised, snapshot,
        currentMilestone: currentIndex, submissionDeadline, released, payoutLiability, refundPool, refunded,
        balance, contribution, hasVoted, refundClaimed, payout, milestones,
      });
    }

    if (sequence !== refreshSequence) return false;
    campaigns = loaded;
    const countNode = document.querySelector<HTMLSpanElement>("#campaign-count");
    const escrowNode = document.querySelector<HTMLSpanElement>("#escrow-total");
    const chainNode = document.querySelector<HTMLSpanElement>("#chain-id");
    const networkNode = document.querySelector<HTMLSpanElement>("#network-status");
    const factoryNode = document.querySelector<HTMLSpanElement>("#factory-address");
    if (countNode) countNode.textContent = String(loaded.length);
    if (escrowNode) escrowNode.textContent = eth(loaded.reduce((sum, campaign) => sum + campaign.balance, 0n));
    if (chainNode) chainNode.textContent = deployment!.networkName;
    if (networkNode) networkNode.innerHTML = `<span class="network-dot connected"></span>${escapeHtml(deployment!.networkName)} · ${CHAIN_ID}`;
    const networkCaption = document.querySelector<HTMLElement>("#network-caption");
    const networkPill = document.querySelector<HTMLElement>("#network-pill");
    if (networkCaption) networkCaption.textContent = `Chain ID ${CHAIN_ID}`;
    if (networkPill) networkPill.textContent = deployment!.networkName.toUpperCase();
    if (factoryNode) factoryNode.textContent = `Factory ${deployment!.factoryAddress}`;
    renderCampaignList();
    updateWalletDisplay();
    void refreshIndexedSearch();
    return true;
  } catch (error) {
    if (sequence !== refreshSequence) return false;
    const list = document.querySelector<HTMLDivElement>("#campaign-list");
    const networkNode = document.querySelector<HTMLSpanElement>("#network-status");
    const chainNode = document.querySelector<HTMLSpanElement>("#chain-id");
    if (networkNode) networkNode.innerHTML = `<span class="network-dot"></span>Local chain unavailable`;
    if (chainNode) chainNode.textContent = "Unavailable";
    if (list) list.innerHTML = `<p class="empty-state">${escapeHtml(errorText(error))}</p>`;
    updateWalletDisplay();
    return false;
  }
}

function renderMilestone(milestone: Milestone, index: number, campaign: Campaign): string {
  const active = index === campaign.currentMilestone && campaign.state === 1;
  const voting = active && milestone.status === 1;
  const now = chainTimestamp;
  const creator = signerAddress.toLowerCase() === campaign.creator.toLowerCase();
  const milestoneActions = availableCampaignActions({
    state: campaign.state, isCreator: creator, isBacker: campaign.contribution > 0n,
    hasVoted: campaign.hasVoted, refundClaimed: campaign.refundClaimed, hasPayout: campaign.payout > 0n,
    beforeFundingDeadline: now < Number(campaign.fundingDeadline), afterFundingDeadline: now >= Number(campaign.fundingDeadline),
    submissionExpired: now >= Number(campaign.submissionDeadline), votingOpen: voting && now < Number(milestone.votingEndsAt),
    votingEnded: voting && now >= Number(milestone.votingEndsAt),
  });
  const canVote = milestoneActions.includes("vote");
  const deadline = new Date(Number(milestone.votingEndsAt) * 1000).toLocaleString();
  const submissionDeadline = new Date(Number(campaign.submissionDeadline) * 1000).toLocaleString();
  const submissionInfo = active && milestone.status === 0
    ? `<p class="dialog-note">Evidence submission deadline: ${escapeHtml(submissionDeadline)}. If missed, anyone must submit a transaction to enable refunds.</p>`
    : "";
  const votesCast = milestone.yesWeight + milestone.noWeight;
  let actions = "";
  if (active && milestone.status === 0 && creator && now < Number(campaign.submissionDeadline)) {
    actions = `<div class="inline-action"><input class="form-input" data-evidence="${campaign.address}" placeholder="Evidence URL (https:// or IPFS gateway)" aria-label="Evidence URL for milestone ${index + 1}" /><button class="secondary-button" data-action="submit" data-address="${campaign.address}" type="button">Submit for vote</button></div>`;
  } else if (active && milestone.status === 0 && milestoneActions.includes("enable-refunds")) {
    actions = `<button class="secondary-button" data-action="expire" data-address="${campaign.address}" type="button">Enable refunds (milestone expired)</button>`;
  } else if (voting) {
    const devTimeControl = LOCAL_TIME_CONTROL_CONFIGURED
      ? `<section class="dev-time-panel" aria-label="Local development time control"><strong>Local development time control</strong><div><span>Current blockchain time</span><time>${escapeHtml(formatChainTime(chainTimestamp))}</time></div><div><span>Selected milestone voting deadline</span><time>${escapeHtml(formatChainTime(milestone.votingEndsAt))}</time></div><p>${localTimeControlError ? `Unavailable: ${escapeHtml(localTimeControlError)}` : "Advances the entire local blockchain; it cannot be reversed without resetting the chain."} Finalization remains a separate transaction and normal quorum and approval rules still apply.</p><button class="secondary-button" data-action="advance-time" data-address="${campaign.address}" data-milestone="${index}" type="button" ${localTimeControlAvailable ? "" : "disabled"}>Advance past voting deadline</button></section>`
      : "";
    actions = `<div class="vote-actions"><span>${canVote ? `Eligible · voting power ${eth(campaign.contribution)}` : campaign.hasVoted ? `Vote recorded · voting power ${eth(campaign.contribution)}` : creator ? "Creator cannot vote" : "Eligible backers only"}</span><button class="secondary-button" data-action="yes" data-address="${campaign.address}" type="button" ${canVote ? "" : "disabled"}>Approve</button><button class="secondary-button" data-action="no" data-address="${campaign.address}" type="button" ${canVote ? "" : "disabled"}>Reject</button><button class="secondary-button" data-action="finalize" data-address="${campaign.address}" type="button" ${now >= Number(milestone.votingEndsAt) ? "" : "disabled"}>Finalize</button><small>Closes ${escapeHtml(deadline)} · Yes ${eth(milestone.yesWeight)} · No ${eth(milestone.noWeight)} · Turnout ${eth(votesCast)} / ${eth(campaign.snapshot)} (quorum ≥ 50%; approval requires yes > 50% of votes cast; ties fail)</small></div>${devTimeControl}`;
  }
  const outcome = milestone.status === 2
    ? `<p class="dialog-note">Approved: ${eth(milestone.yesWeight)} yes, ${eth(milestone.noWeight)} no; turnout ${eth(votesCast)} / ${eth(campaign.snapshot)} met quorum, and yes votes exceeded half of votes cast.</p>`
    : milestone.status === 3
      ? `<p class="dialog-note">${votesCast * 2n < campaign.snapshot
        ? `Not approved: ${eth(milestone.yesWeight)} yes, ${eth(milestone.noWeight)} no; turnout ${eth(votesCast)} did not meet the 50% quorum of ${eth(campaign.snapshot)}.`
        : `Not approved: ${eth(milestone.yesWeight)} yes, ${eth(milestone.noWeight)} no; yes votes did not exceed half of votes cast, so a tie or no majority fails.`}</p>`
      : "";
  const safeEvidenceUrl = evidenceHref(milestone.evidenceURI);
  const evidence = milestone.evidenceURI
    ? `${safeEvidenceUrl ? `<a href="${safeEvidenceUrl}" target="_blank" rel="noopener noreferrer">Evidence</a>` : escapeHtml(milestone.evidenceURI)} · <code>${escapeHtml(milestone.evidenceHash)}</code>`
    : "Evidence not submitted";
  return `<div class="milestone-item ${active ? "is-active" : ""}"><div class="milestone-number">${index + 1}</div><div class="milestone-detail"><div class="milestone-title-line"><strong>${escapeHtml(milestone.description)}</strong><span>${(Number(milestone.allocationBps) / 100).toFixed(2)}%</span><span class="state-pill">${milestoneLabels[milestone.status] ?? "Unknown"}</span></div><div class="evidence-line">${evidence}</div>${submissionInfo}${actions}${outcome}</div></div>`;
}

function renderCampaign(campaign: Campaign): string {
  const address = escapeHtml(campaign.address);
  const creator = signerAddress.toLowerCase() === campaign.creator.toLowerCase();
  const now = chainTimestamp;
  const current = campaign.milestones[campaign.currentMilestone];
  const availableActions = availableCampaignActions({
    state: campaign.state, isCreator: creator, isBacker: campaign.contribution > 0n,
    hasVoted: campaign.hasVoted, refundClaimed: campaign.refundClaimed, hasPayout: campaign.payout > 0n,
    beforeFundingDeadline: now < Number(campaign.fundingDeadline), afterFundingDeadline: now >= Number(campaign.fundingDeadline),
    submissionExpired: now >= Number(campaign.submissionDeadline),
    votingOpen: current?.status === 1 && now < Number(current.votingEndsAt),
    votingEnded: current?.status === 1 && now >= Number(current.votingEndsAt),
  });
  const canContribute = availableActions.includes("contribute");
  const canFinalizeFunding = availableActions.includes("finalize-failed-funding");
  const canWithdraw = availableActions.includes("withdraw");
  const canRefund = availableActions.includes("claim-refund");
  const remaining = campaign.balance > campaign.payoutLiability ? campaign.balance - campaign.payoutLiability : 0n;
  const progress = campaign.goal > 0n ? Math.min(Number(campaign.totalRaised * 10_000n / campaign.goal) / 100, 100) : 0;
  let action = "";
  if (canContribute) action = `<div class="inline-action"><input class="form-input contribution-input" data-contribution="${address}" type="number" min="0.000000000000000001" step="any" placeholder="Amount (ETH)" aria-label="Contribution amount" /><button class="secondary-button" data-action="contribute" data-address="${address}" type="button">Contribute</button></div>`;
  else if (canFinalizeFunding) action = `<button class="secondary-button" data-action="fail-funding" data-address="${address}" type="button">Finalize failed funding</button>`;
  else if (canWithdraw) action = `<button class="secondary-button" data-action="withdraw" data-address="${address}" type="button">Withdraw ${eth(campaign.payout)}</button>`;
  else if (canRefund) {
    const refundAmount = proportionalRefund(campaign.contribution, campaign.refundPool, campaign.snapshot);
    action = `<button class="secondary-button" data-action="refund" data-address="${address}" type="button">Claim ${eth(refundAmount)} proportional refund</button>`;
  }
  else if (campaign.state === 2 && campaign.refundClaimed) action = `<span class="muted-copy">Refund already claimed</span>`;
  const yourContribution = signerAddress ? `Your contribution: ${eth(campaign.contribution)}` : "Connect a wallet on this network to contribute and vote.";
  const milestones = campaign.milestones.map((milestone, index) => renderMilestone(milestone, index, campaign)).join("");

  const shareUrl = new URL(window.location.href);
  shareUrl.searchParams.set("campaign", campaign.address);
  return `<article class="chain-card" id="campaign-${address}"><div class="chain-card-header"><div><p class="eyebrow">CAMPAIGN · ${address}</p><h3>${escapeHtml(campaign.title)}</h3><p class="creator">Creator ${escapeHtml(campaign.creator)}</p>${campaign.description ? `<p class="campaign-description">${escapeHtml(campaign.description)}</p>` : `<p class="campaign-description muted-copy">No project description was provided.</p>`}</div><div class="card-head-actions"><span class="state-pill state-${campaign.state}">${stateLabels[campaign.state] ?? "Unknown"}</span><button class="filter-button share-campaign" type="button" data-address="${address}" data-share="${escapeHtml(shareUrl.toString())}">Share campaign</button></div></div><div class="campaign-facts"><div><small>RAISED / GOAL</small><strong>${eth(campaign.totalRaised)} / ${eth(campaign.goal)}</strong><div class="progress-track" role="progressbar" aria-label="Funding progress" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><span style="width:${progress}%"></span></div></div><div><small>REMAINING ESCROW</small><strong>${eth(remaining)}</strong></div><div><small>RELEASED / REFUNDED</small><strong>${eth(campaign.released)} / ${eth(campaign.refunded)}</strong></div></div><div class="backer-row"><span>${yourContribution}</span><span>${campaign.snapshot ? `Voting snapshot ${eth(campaign.snapshot)}` : `Funding closes ${new Date(Number(campaign.fundingDeadline) * 1000).toLocaleString()}`}</span></div>${action ? `<div class="campaign-actions">${action}</div>` : ""}<div class="milestones-list"><p class="eyebrow">MILESTONES</p>${milestones}</div>${campaign.state === 2 && current?.status === 3 ? `<p class="dialog-note">Campaign rejected. Remaining escrow is refundable; previously released funds are not included.</p>` : ""}</article>`;
}

function renderCampaignList(): void {
  const list = document.querySelector<HTMLDivElement>("#campaign-list");
  const heading = document.querySelector<HTMLElement>("#campaign-heading");
  const showAll = document.querySelector<HTMLButtonElement>("#show-all-campaigns");
  if (!list) return;
  const params = new URLSearchParams(window.location.search);
  const focusedAddress = params.get("campaign")?.toLowerCase() ?? "";
  const matching = focusedAddress ? campaigns : filterCampaigns(campaigns, campaignQuery, campaignFilter);
  const visible = (focusedAddress ? matching.filter((item) => item.address.toLowerCase() === focusedAddress) : matching)
    .filter((item) => !indexedAddresses || indexedAddresses.has(item.address.toLowerCase()));
  if (heading) heading.textContent = focusedAddress ? "Campaign details" : "Campaigns";
  if (showAll) showAll.hidden = !focusedAddress;
  list.innerHTML = visible.length
    ? visible.map(renderCampaign).join("")
    : `<p class="empty-state">${focusedAddress ? "Campaign not found on this deployment. Check the link and network." : campaigns.length ? "No campaigns match those filters." : "No campaigns yet. Connect a wallet to create one."}</p>`;
}

async function refreshIndexedSearch(): Promise<void> {
  const sequence = ++indexSearchSequence;
  try {
    const statusCode: Record<CampaignFilter, string> = { all:"", funding:"0", active:"1", refundable:"2", completed:"3" };
    const params = new URLSearchParams({ q: campaignQuery, state: statusCode[campaignFilter], chainId: CHAIN_ID.toString() });
    const response = await fetch(`/api/campaigns?${params}`);
    if (!response.ok) throw new Error("Campaign index unavailable");
    const body = await response.json() as {
      chainId?: number;
      indexedThrough?: number;
      indexedHash?: string;
      campaigns?: Array<{ address: string }>;
    };
    if (sequence !== indexSearchSequence) return;
    const indexedThrough = Number(body.indexedThrough);
    const indexedBlock = Number.isSafeInteger(indexedThrough) && indexedThrough >= 0
      ? await provider.getBlock(indexedThrough)
      : null;
    if (sequence !== indexSearchSequence) return;
    if (!indexIsCurrent(
      Number(body.chainId),
      Number(CHAIN_ID),
      indexedThrough,
      chainSnapshotBlock,
      String(body.indexedHash ?? ""),
      indexedBlock?.hash ?? "",
    )) {
      indexedAddresses = null;
      setIndexStatus("Campaign index is behind the current chain snapshot; showing canonical on-chain results.");
    } else {
      indexedAddresses = new Set((body.campaigns ?? []).map((item) => item.address.toLowerCase()));
      setIndexStatus(`Search index is current through block ${indexedThrough}; balances and campaign state are read from the chain.`);
    }
  } catch {
    if (sequence === indexSearchSequence) {
      indexedAddresses = null;
      setIndexStatus("Campaign index unavailable; showing canonical on-chain results.");
    }
  }
  if (sequence === indexSearchSequence) renderCampaignList();
}

function setIndexStatus(message: string): void {
  const status = document.querySelector<HTMLElement>("#index-status");
  if (status) status.textContent = message;
}

async function connectWallet(): Promise<void> {
  const wallet = window.ethereum;
  if (!wallet) throw new Error("MetaMask was not detected. Install an EIP-1193 wallet to transact.");
  let currentChain = BigInt(String(await wallet.request({ method: "eth_chainId" })));
  walletChainId = currentChain;
  if (currentChain !== CHAIN_ID) {
    signerAddress = "";
    updateWalletDisplay();
    try {
      const chainHex = `0x${CHAIN_ID.toString(16)}`;
      await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainHex }] });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 4902) {
        if (!RPC_URL) throw new Error("Set VITE_RPC_URL to the selected network RPC before connecting.", { cause: error });
        const chainHex = `0x${CHAIN_ID.toString(16)}`;
        const networkName = deployment?.networkName ?? (CHAIN_ID === 31337n ? "Hardhat Local" : `Chain ${CHAIN_ID}`);
        const currencyName = CHAIN_ID === 31337n ? "Hardhat ETH" : "Test ETH";
        await wallet.request({ method: "wallet_addEthereumChain", params: [{ chainId: chainHex, chainName: networkName, rpcUrls: [RPC_URL], nativeCurrency: { name: currencyName, symbol: "ETH", decimals: 18 } }] });
        await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainHex }] });
      } else throw error;
    }
  }
  currentChain = BigInt(String(await wallet.request({ method: "eth_chainId" })));
  walletChainId = currentChain;
  if (currentChain !== CHAIN_ID) throw new Error(`Switch MetaMask to ${deployment?.networkName ?? `chain ${CHAIN_ID}`} (${CHAIN_ID}).`);
  browserProvider = new BrowserProvider(wallet as never);
  const accounts = await wallet.request({ method: "eth_requestAccounts" });
  walletChainId = (await browserProvider.getNetwork()).chainId;
  signerAddress = connectedWalletAccount(accounts, walletChainId, CHAIN_ID);
  if (!walletEventsAttached) {
    walletEventsAttached = true;
    wallet.on?.("accountsChanged", (value) => {
      signerAddress = accountFromWalletChange(value);
      updateWalletDisplay();
      void refreshCampaigns();
    });
    wallet.on?.("chainChanged", (value) => {
      const session = sessionFromChainChange(value, CHAIN_ID, signerAddress);
      walletChainId = session.chainId;
      signerAddress = session.account;
      updateWalletDisplay();
      void refreshCampaigns();
    });
  }
  updateWalletDisplay();
  await refreshCampaigns();
}

function updateWalletDisplay(): void {
  const button = document.querySelector<HTMLButtonElement>("#connect-wallet");
  const account = document.querySelector<HTMLElement>("#wallet-account");
  const network = document.querySelector<HTMLElement>("#wallet-network");
  if (button) button.textContent = signerAddress ? `${signerAddress.slice(0, 6)}...${signerAddress.slice(-4)}` : "Connect wallet";
  if (account) account.textContent = signerAddress ? `${signerAddress.slice(0, 6)}...${signerAddress.slice(-4)}` : "Wallet disconnected";
  if (network) network.textContent = signerAddress && walletChainId === CHAIN_ID ? "Hardhat Local · 31337" : "Read-only view";
}

async function getCampaignSigner(address: string): Promise<Contract> {
  if (!browserProvider || !signerAddress) throw new Error("Connect a wallet first.");
  const network = await browserProvider.getNetwork();
  if (network.chainId !== CHAIN_ID) throw new Error("Switch MetaMask to Hardhat Local, chain 31337.");
  const signer = await browserProvider.getSigner(signerAddress);
  return new Contract(address, campaignAbi!, signer);
}

async function send(label: string, action: () => Promise<Tx>): Promise<void> {
  if (!signerAddress || walletChainId !== CHAIN_ID || !browserProvider) {
    showStatus("failed", "Connect a wallet on Hardhat Local (chain 31337) first.");
    return;
  }
  try {
    const currentChain = BigInt(String(await window.ethereum!.request({ method: "eth_chainId" })));
    walletChainId = currentChain;
    if (currentChain !== CHAIN_ID) {
      signerAddress = "";
      updateWalletDisplay();
      throw new Error("Switch MetaMask to Hardhat Local (chain 31337) before sending.");
    }
    showStatus("pending", `${label}: confirm the transaction in your wallet.`);
    const tx = await action();
    showStatus("pending", `${label}: submitted; waiting for a mined confirmation.`);
    if (!await tx.wait()) throw new Error("Transaction was not confirmed.");
    const refreshed = await refreshCampaigns();
    showStatus("confirmed", refreshed
      ? `${label}: confirmed on the local chain and state refreshed.`
      : `${label}: confirmed on-chain, but the UI refresh failed. Use Refresh chain state.`);
  } catch (error) {
    const rejected = error && typeof error === "object" && "code" in error && error.code === 4001;
    showStatus(rejected ? "rejected" : "failed", `${label}: ${errorText(error)}`);
  }
}

async function advancePastVotingDeadline(campaignAddress: string, milestoneIndex: number): Promise<void> {
  if (!localTimeControlConfigured()) {
    throw new Error("Time controls are disabled outside Vite development mode on an explicitly configured loopback Hardhat RPC.");
  }
  const [network, rpcChainId] = await Promise.all([
    provider.getNetwork(),
    localDevelopmentRpc("eth_chainId"),
  ]);
  if (network.chainId !== 31337n
    || !localTimeControlsAllowed(import.meta.env.DEV, CHAIN_ID, BigInt(String(rpcChainId)), EXPLICIT_RPC_URL)) {
    localTimeControlAvailable = false;
    throw new Error("Time controls are available only when the configured RPC is actually connected to chain 31337.");
  }
  if (!campaignAbi) throw new Error("Campaign contract ABI is unavailable.");

  const campaignContract = new Contract(campaignAddress, campaignAbi, provider);
  const [campaignState, milestone] = await Promise.all([
    campaignContract.getFunction("state").staticCall() as Promise<bigint>,
    campaignContract.getFunction("getMilestone").staticCall(milestoneIndex) as Promise<Record<string, unknown>>,
  ]);
  if (campaignState !== 1n || Number(milestone.status) !== 1) {
    throw new Error("The selected campaign milestone is no longer in Voting state. Refresh and select an active vote.");
  }
  const deadline = BigInt(String(milestone.votingEndsAt));
  const latestBlock = await localDevelopmentRpc("eth_getBlockByNumber", ["latest", false]) as { timestamp?: unknown } | null;
  if (!latestBlock || typeof latestBlock.timestamp !== "string") {
    throw new Error("Local Hardhat RPC did not return the latest block timestamp.");
  }
  const currentTimestamp = BigInt(latestBlock.timestamp);
  const targetTimestamp = timestampAfterDeadline(currentTimestamp, deadline);
  if (targetTimestamp === undefined) {
    if (!await refreshCampaigns(true)) {
      throw new Error("The deadline has passed, but campaign state could not be refreshed. Use Refresh chain state.");
    }
    showStatus("confirmed", `Voting deadline already passed at ${formatChainTime(deadline)}. No time was moved; use the separate Finalize transaction. Normal quorum and approval rules still apply.`);
    return;
  }
  if (targetTimestamp > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("The voting deadline is outside the safe timestamp range supported by the local RPC control.");
  }

  await localDevelopmentRpc("evm_setNextBlockTimestamp", [Number(targetTimestamp)]);
  await localDevelopmentRpc("evm_mine");
  if (!await refreshCampaigns(true)) {
    throw new Error("Local time advanced, but campaign state could not be refreshed. Use Refresh chain state.");
  }
  showStatus("confirmed", `Local blockchain time advanced past the selected voting deadline to ${formatChainTime(targetTimestamp)}. No vote was cast or finalized; use the separate Finalize transaction. Normal quorum and approval rules still apply.`);
}

function bindEvents(): void {
  const dialog = document.querySelector<HTMLDialogElement>("#campaign-dialog");
  const form = document.querySelector<HTMLFormElement>("#campaign-form");
  document.querySelector("#connect-wallet")?.addEventListener("click", () => void connectWallet().catch((error) => showStatus("failed", `Wallet: ${errorText(error)}`)));
  document.querySelector("#open-create")?.addEventListener("click", () => dialog?.showModal());
  document.querySelector("#refresh")?.addEventListener("click", () => void refreshCampaigns());
  const search = document.querySelector<HTMLInputElement>("#campaign-search");
  const filter = document.querySelector<HTMLSelectElement>("#campaign-filter");
  search?.addEventListener("input", () => { campaignQuery = search.value; renderCampaignList(); void refreshIndexedSearch(); });
  filter?.addEventListener("change", () => { campaignFilter = filter.value as CampaignFilter; renderCampaignList(); void refreshIndexedSearch(); });
  document.querySelector("#show-all-campaigns")?.addEventListener("click", () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("campaign");
    window.history.pushState({}, "", url);
    renderCampaignList();
  });
  window.addEventListener("popstate", renderCampaignList);
  document.querySelectorAll<HTMLButtonElement>(".close-dialog").forEach((button) => button.addEventListener("click", () => dialog?.close()));

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!deployment || !factoryAbi || !signerAddress) {
      showStatus("failed", "Connect your wallet and deploy the local factory first.");
      return;
    }
    const data = new FormData(form);
    const title = String(data.get("title")).trim();
    const description = String(data.get("description")).trim();
    const descriptions = [1, 2, 3].map((index) => String(data.get(`milestone${index}`)).trim());
    const allocations = [1, 2, 3].map((index) => Number(data.get(`allocation${index}`)));
    const days = Number(data.get("days"));
    if (!title || !description || toUtf8Bytes(description).length > 1000 || descriptions.some((item) => !item) || allocations.some((item) => !Number.isInteger(item)) || allocations.reduce((sum, item) => sum + item, 0) !== 10_000) {
      showStatus("failed", "Enter a title, project description, all milestones, and allocations totaling exactly 10,000 basis points.");
      return;
    }
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      showStatus("failed", "Funding duration must be 1 to 90 days.");
      return;
    }
    let goal: bigint;
    try { goal = parseEther(String(data.get("goal"))); }
    catch { showStatus("failed", "Enter a valid ETH goal."); return; }
    if (goal <= 0n) { showStatus("failed", "Goal must be greater than zero."); return; }

    void send("Create campaign", async () => {
      const transactionSigner = await browserProvider!.getSigner();
      const factory = new Contract(deployment!.factoryAddress, factoryAbi!, transactionSigner);
      const block = await provider.getBlock("latest");
      if (!block) throw new Error("Could not read the local block timestamp.");
      const deadline = BigInt(block.timestamp + days * 24 * 60 * 60 + 1);
      dialog?.close();
      return await factory.getFunction("createCampaignWithDescription").send(title, description, goal, deadline, descriptions, allocations) as Tx;
    });
  });

  app?.addEventListener("click", (event) => {
    const target = event.target;
    if (target instanceof HTMLButtonElement && target.matches(".share-campaign") && target.dataset.share) {
      void navigator.clipboard.writeText(target.dataset.share)
        .then(() => showStatus("confirmed", "Shareable campaign link copied. Recipients need this app configured for the same network."))
        .catch(() => showStatus("failed", `Copy this campaign link: ${target.dataset.share}`));
      return;
    }
    if (!(target instanceof HTMLButtonElement) || !target.dataset.action || !target.dataset.address || !campaignAbi) return;
    const card = target.closest<HTMLElement>(".chain-card");
    const campaign = campaigns.find((item) => item.address.toLowerCase() === target.dataset.address!.toLowerCase());
    if (!campaign) return;
    const action = target.dataset.action;
    if (LOCAL_TIME_CONTROL_CONFIGURED && action === "advance-time") {
      const milestoneIndex = Number(target.dataset.milestone);
      if (!Number.isSafeInteger(milestoneIndex) || milestoneIndex < 0) {
        showStatus("failed", "The selected milestone index is invalid; refresh the campaign.");
        return;
      }
      void advancePastVotingDeadline(campaign.address, milestoneIndex)
        .catch((error: unknown) => showStatus("failed", `Advance local time: ${errorText(error)}`));
    } else if (action === "contribute") {
      const input = card?.querySelector<HTMLInputElement>("[data-contribution]");
      let amount: bigint;
      try { amount = parseEther(input?.value ?? ""); }
      catch { showStatus("failed", "Enter a valid contribution in ETH."); return; }
      if (amount <= 0n) { showStatus("failed", "Contribution must be greater than zero."); return; }
      void send("Contribute", async () => await (await getCampaignSigner(campaign.address)).getFunction("contribute").send({ value: amount }) as Tx);
    } else if (action === "submit") {
      const evidence = card?.querySelector<HTMLInputElement>("[data-evidence]")?.value.trim() ?? "";
      if (!/^https?:\/\//i.test(evidence)) { showStatus("failed", "Use a valid http(s) evidence URL."); return; }
      void send("Submit milestone", async () => await (await getCampaignSigner(campaign.address)).getFunction("submitMilestone").send(evidence, keccak256(toUtf8Bytes(evidence))) as Tx);
    } else if (action === "yes" || action === "no") {
      void send("Cast vote", async () => await (await getCampaignSigner(campaign.address)).getFunction("vote").send(action === "yes") as Tx);
    } else if (action === "finalize") {
      void send("Finalize vote", async () => await (await getCampaignSigner(campaign.address)).getFunction("finalizeMilestone").send() as Tx);
    } else if (action === "expire") {
      void send("Expire milestone", async () => await (await getCampaignSigner(campaign.address)).getFunction("expireMilestoneSubmission").send() as Tx);
    } else if (action === "fail-funding") {
      void send("Finalize failed funding", async () => await (await getCampaignSigner(campaign.address)).getFunction("finalizeFundingFailure").send() as Tx);
    } else if (action === "withdraw") {
      void send("Withdraw creator payout", async () => await (await getCampaignSigner(campaign.address)).getFunction("withdrawPayout").send() as Tx);
    } else if (action === "refund") {
      void send("Claim refund", async () => await (await getCampaignSigner(campaign.address)).getFunction("claimRefund").send() as Tx);
    }
  });
}

render();
window.addEventListener("beforeunload", () => window.clearInterval(refreshTimer));
