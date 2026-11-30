import "./style.css";
import { dashboardCampaigns, defaultAllocations, campaignNotices, contentSha256, evidenceUploadMessage, type DashboardView } from "./product";
import {
  accountFromWalletChange,
  availableCampaignActions,
  connectedWalletAccount,
  filterCampaigns,
  indexIsCurrent,
  proportionalRefund,
  sessionFromChainChange,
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
  evidenceIsFile: boolean;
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

const DEMO_API = (import.meta.env.VITE_DEMO_API_URL || "").replace(/\/$/, "");
const CHAIN_ID = BigInt(DEMO_API ? "31338" : import.meta.env.VITE_CHAIN_ID || "31337");
const RPC_URL = DEMO_API ? DEMO_API + "/rpc" : import.meta.env.VITE_RPC_URL || (CHAIN_ID === 31337n ? "http://127.0.0.1:8545" : "");
const NETWORK_NAME = DEMO_API ? "FUNDX Demo" : CHAIN_ID === 31337n ? "Hardhat Local" : `Chain ${CHAIN_ID}`;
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
const notificationReadCache = new Map<string, Set<string>>();
let notificationScope = "";
function dashboardView(): DashboardView {
  const value = new URLSearchParams(window.location.search).get("view");
  return value === "creator" || value === "backer" ? value : "all";
}

function renderMilestoneInputs(): void {
  const count = Number(document.querySelector<HTMLSelectElement>("#milestone-count")?.value || 3);
  const container = document.querySelector<HTMLDivElement>("#milestone-inputs");
  if (!container) return;
  const previous = Array.from(container.querySelectorAll<HTMLInputElement>("[data-milestone-description]")).map((input) => input.value);
  const allocations = defaultAllocations(count);
  container.innerHTML = allocations.map((allocation, index) => `<div class="milestone-input-row"><input class="form-input" data-milestone-description name="milestone${index + 1}" aria-label="Milestone ${index + 1}" maxlength="120" value="${escapeHtml(previous[index] || `Complete deliverable ${index + 1}`)}" required /><input class="form-input allocation-input" name="allocation${index + 1}" aria-label="Milestone ${index + 1} allocation basis points" type="number" min="1" max="10000" value="${allocation}" required /><span>bps</span></div>`).join("");
}

function notificationReads(): Set<string> {
  const key = `fundx-notices:${CHAIN_ID}:${deployment?.factoryAddress.toLowerCase()}:${signerAddress.toLowerCase()}`;
  notificationScope = key;
  if (!notificationReadCache.has(key)) {
    let saved: unknown;
    try { saved = JSON.parse(localStorage.getItem(key) || "[]"); } catch { saved = []; }
    notificationReadCache.set(key, new Set(Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : []));
  }
  return notificationReadCache.get(key)!;
}

function renderDashboards(): void {
  const view = dashboardView();
  document.querySelectorAll<HTMLAnchorElement>("[data-view]").forEach((link) => {
    link.classList.toggle("active", link.dataset.view === view);
    if (link.dataset.view === view) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  });
  const summary = document.querySelector<HTMLElement>("#dashboard-summary");
  const own = dashboardCampaigns(campaigns, signerAddress, view);
  if (summary) {
    summary.hidden = view === "all";
    summary.innerHTML = !signerAddress ? "Connect a wallet to view your dashboard." : view === "creator"
      ? `<strong>Creator dashboard</strong><span>${own.length} campaigns · ${eth(own.reduce((sum, item) => sum + item.payout, 0n))} available to withdraw</span>`
      : `<strong>Backer dashboard</strong><span>${own.length} backed campaigns · ${eth(own.reduce((sum, item) => sum + item.contribution, 0n))} contributed · ${eth(own.reduce((sum, item) => sum + (item.state === 2 && !item.refundClaimed ? proportionalRefund(item.contribution, item.refundPool, item.snapshot) : 0n), 0n))} refundable</span>`;
  }
  const notices = campaignNotices(campaigns, signerAddress, chainTimestamp);
  const read = notificationReads();
  const count = notices.filter((notice) => !read.has(notice.id)).length;
  const badge = document.querySelector<HTMLElement>("#notification-count");
  if (badge) badge.textContent = String(count);
  const list = document.querySelector<HTMLElement>("#notification-list");
  if (list) list.innerHTML = notices.length ? notices.map((notice) => `<li class="notification-item ${read.has(notice.id) ? "is-read" : "is-unread"}"><div><a href="?campaign=${escapeHtml(notice.address)}">${escapeHtml(notice.title)}</a><p>${escapeHtml(notice.message)}</p></div>${!read.has(notice.id) ? `<button class="filter-button" type="button" data-read-notice="${escapeHtml(notice.id)}">Mark read</button>` : `<span class="muted-copy">Read</span>`}</li>`).join("") : `<li class="empty-state">${signerAddress ? "No campaign notifications yet." : "Connect a wallet to see your notifications."}</li>`;
  const markAll = document.querySelector<HTMLButtonElement>("#read-all-notices");
  if (markAll) markAll.disabled = count === 0;
}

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

function errorText(error: unknown): string {
  return walletErrorMessage(error);
}

function render(): void {
  appRoot.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="#" aria-label="FUNDX home"><span class="brand-symbol">F</span><span>FUNDX</span></a>
        <div class="nav-label">WORKSPACE</div>
        <nav aria-label="Main navigation"><a class="nav-item active" data-view="all" href="?view=all">Explore campaigns</a><a class="nav-item" data-view="creator" href="?view=creator">Creator dashboard</a><a class="nav-item" data-view="backer" href="?view=backer">Backer dashboard</a><a class="nav-item" data-open-notifications href="#notifications">Notifications (<span id="notification-count">0</span>)</a></nav>
        <div class="sidebar-bottom"><div class="demo-note"><span class="demo-indicator"></span><div><strong>${NETWORK_NAME}</strong><small>${DEMO_API ? "Simulated funds · campaigns reset on restart" : `Chain ${CHAIN_ID} · test ETH only`}</small></div></div><div class="profile-button"><span class="avatar">W</span><span><strong id="wallet-account">Wallet disconnected</strong><small id="wallet-network">Read-only view</small></span></div></div>
      </aside>
      <main class="main-content" id="overview">
        <header class="topbar"><div class="breadcrumb">Workspace <span>/</span> Campaigns</div><div class="topbar-actions"><span class="network-label" id="network-status"><span class="network-dot"></span>Connecting to chain</span>${DEMO_API ? `<button class="primary-button" id="claim-demo" type="button" disabled>Claim demo ETH</button>` : ""}<button class="primary-button" id="connect-wallet" type="button">Connect wallet</button></div></header>
        <section class="welcome-section"><div><p class="eyebrow">FUNDX MILESTONE 5 <span class="live-pill" id="network-pill">LOCAL TEST NETWORK</span></p><h1>Funding with<br />visible progress.</h1><p class="welcome-copy">Campaign funds stay in escrow until milestone votes approve each release.</p></div><button class="primary-button" id="open-create" type="button"><span aria-hidden="true">＋</span> Create campaign</button></section>
        <section class="metrics" aria-label="On-chain campaign summary"><div class="metric"><span class="metric-label">CAMPAIGNS</span><strong id="campaign-count">0</strong><span class="metric-caption">from the connected factory</span></div><div class="metric"><span class="metric-label">ESCROW BALANCE</span><strong id="escrow-total">0 ETH</strong><span class="metric-caption">live chain balances</span></div><div class="metric"><span class="metric-label">NETWORK</span><strong id="chain-id">Unavailable</strong><span class="metric-caption" id="network-caption">Configured deployment</span></div></section>
        <section class="rules-panel" aria-label="How campaign governance works"><strong>Before you contribute</strong><span>Backers vote in proportion to contributions. A milestone needs at least 50% turnout and more than half of votes cast to pass. Voting lasts up to 72 hours and finalizes automatically when all backers have voted. If a milestone fails or is missed, remaining escrow becomes refundable; already released funds are not.</span></section>
        <section id="dashboard-summary" class="dashboard-summary" aria-live="polite" hidden></section>
        <details id="notifications" class="notifications-panel"><summary>Notifications</summary><p>Updates for your created and backed campaigns. Read status is saved in this browser for each wallet.</p><button class="filter-button" type="button" id="read-all-notices">Mark all read</button><ul id="notification-list" aria-live="polite"></ul></details>
        <section class="campaign-section" id="campaigns"><div class="section-heading"><div><p class="eyebrow">CONFIRMED CONTRACT STATE</p><h2 id="campaign-heading">Campaigns</h2></div><div class="section-controls"><label class="search-box"><span aria-hidden="true">⌕</span><input id="campaign-search" type="search" placeholder="Search title, story, creator" aria-label="Search campaigns" /></label><select class="filter-select" id="campaign-filter" aria-label="Filter campaigns by status"><option value="all">All statuses</option><option value="funding">Funding</option><option value="active">In progress</option><option value="refundable">Refundable</option><option value="completed">Completed</option></select><button class="filter-button" id="refresh" type="button">Refresh</button></div></div><p class="index-status" id="index-status" role="status" aria-live="polite">Campaign index has not been checked.</p><button class="back-to-campaigns" id="show-all-campaigns" type="button" hidden>← Show all campaigns</button><p class="transaction-status" id="transaction-status" role="status" aria-live="polite" hidden></p><div class="campaign-list" id="campaign-list"><p class="empty-state">Loading deployment...</p></div><p class="prototype-disclaimer">Transactions require wallet confirmation. Testnet and local ETH have no real value. Never use Hardhat demo keys on a public network.</p></section>
        <footer class="page-footer"><span>FUNDX <span class="footer-divider">/</span> MILESTONE 5</span><span id="factory-address">Factory not loaded</span></footer>
      </main>
    </div>
    <dialog id="campaign-dialog" class="campaign-dialog"><form id="campaign-form"><div class="dialog-heading"><div><p class="eyebrow">ON-CHAIN CAMPAIGN</p><h2>Create a campaign</h2></div><button class="icon-button close-dialog" type="button" aria-label="Close dialog">×</button></div><label class="field-label" for="campaign-title">Title</label><input class="form-input" id="campaign-title" name="title" maxlength="100" required /><label class="field-label" for="campaign-description">Project description <span class="field-hint">(public and stored on-chain)</span></label><textarea class="form-input description-input" id="campaign-description" name="description" maxlength="1000" rows="4" required placeholder="What are you building, who benefits, and how will milestones show progress?"></textarea><div class="form-grid"><div><label class="field-label" for="campaign-goal">Goal (ETH)</label><input class="form-input" id="campaign-goal" name="goal" type="number" min="0.000000000000000001" step="any" required /></div><div><label class="field-label" for="funding-days">Funding period (days)</label><input class="form-input" id="funding-days" name="days" type="number" min="1" max="90" value="7" required /></div></div><p class="eyebrow milestone-form-label">MILESTONES · ALLOCATIONS TOTAL 100%</p><label class="field-label" for="milestone-count">Number of milestones</label><select class="form-input" id="milestone-count" name="milestoneCount">${Array.from({length:8}, (_, i) => `<option value="${i + 1}" ${i === 2 ? "selected" : ""}>${i + 1}</option>`).join("")}</select><p class="dialog-note">Changing the count redistributes allocations to total 100%. You can adjust them before creating the campaign.</p><div id="milestone-inputs"></div><p class="dialog-note">The description is permanent and public on this chain. A confirmed wallet transaction deploys a separate Campaign contract.</p><div class="dialog-actions"><button class="secondary-button close-dialog" type="button">Cancel</button><button class="primary-button" type="submit">Create on-chain</button></div></form></dialog>
    <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

  renderMilestoneInputs();
  bindEvents();
  void refreshCampaigns();
  refreshTimer = window.setInterval(() => void refreshCampaigns(), 10_000);
}

async function loadDeployment(): Promise<void> {
  if (DEMO_API) {
    const response = await fetch(`${DEMO_API}/api/demo/deployment`, { cache: "no-store" });
    if (!response.ok) throw new Error("The FUNDX demo is starting. Try again shortly.");
    const config = await response.json() as { deployment: Deployment; factoryAbi: InterfaceAbi; campaignAbi: InterfaceAbi };
    if (BigInt(config.deployment.chainId) !== CHAIN_ID) throw new Error("The demo configuration reports a different chain.");
    ({ deployment, factoryAbi, campaignAbi } = config);
    return;
  }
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

async function refreshCampaigns(): Promise<boolean> {
  const sequence = ++refreshSequence;
  try {
    if (DEMO_API || !deployment || !factoryAbi || !campaignAbi) await loadDeployment();
    const network = await provider.getNetwork();
    if (network.chainId !== CHAIN_ID) throw new Error(`RPC is not connected to configured chain ${CHAIN_ID}.`);
    const blockTag = await provider.getBlockNumber();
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
          evidenceURI: String(result.evidenceURI), evidenceHash: String(result.evidenceHash), evidenceIsFile: Boolean(result.evidenceIsFile),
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
    actions = `<div class="inline-action"><input class="form-input" data-evidence="${campaign.address}" placeholder="Evidence URL (https:// or IPFS gateway)" aria-label="Evidence URL for milestone ${index + 1}" /><button class="secondary-button" data-action="submit" data-address="${campaign.address}" type="button">Submit for vote</button></div><div class="inline-action"><input class="form-input" type="file" data-evidence-file="${campaign.address}" aria-label="Evidence file for milestone ${index + 1}" /><button class="secondary-button" data-action="upload-evidence" data-address="${campaign.address}" type="button">Upload file and submit</button></div><small>File limit: 10 MiB. Upload requires a wallet signature, then a transaction. Uploaded files are public.</small>`;
  } else if (active && milestone.status === 0 && milestoneActions.includes("enable-refunds")) {
    actions = `<button class="secondary-button" data-action="expire" data-address="${campaign.address}" type="button">Enable refunds (milestone expired)</button>`;
  } else if (voting) {
    actions = `<div class="vote-actions"><span>${canVote ? `Eligible · voting power ${eth(campaign.contribution)}` : campaign.hasVoted ? `Vote recorded · voting power ${eth(campaign.contribution)}` : creator ? "Creator cannot vote" : "Eligible backers only"}</span><button class="secondary-button" data-action="yes" data-address="${campaign.address}" type="button" ${canVote ? "" : "disabled"}>Approve</button><button class="secondary-button" data-action="no" data-address="${campaign.address}" type="button" ${canVote ? "" : "disabled"}>Reject</button><button class="secondary-button" data-action="finalize" data-address="${campaign.address}" type="button" ${now >= Number(milestone.votingEndsAt) ? "" : "disabled"}>Finalize</button><small>Closes ${escapeHtml(deadline)} or automatically when all backers vote · Yes ${eth(milestone.yesWeight)} · No ${eth(milestone.noWeight)} · Turnout ${eth(votesCast)} / ${eth(campaign.snapshot)} (quorum ≥ 50%; approval requires yes > 50% of votes cast; ties fail)</small></div>`;
  }
  const outcome = milestone.status === 2
    ? `<p class="dialog-note">Approved: ${eth(milestone.yesWeight)} yes, ${eth(milestone.noWeight)} no; turnout ${eth(votesCast)} / ${eth(campaign.snapshot)} met quorum, and yes votes exceeded half of votes cast.</p>`
    : milestone.status === 3
      ? `<p class="dialog-note">${votesCast * 2n < campaign.snapshot
        ? `Not approved: ${eth(milestone.yesWeight)} yes, ${eth(milestone.noWeight)} no; turnout ${eth(votesCast)} did not meet the 50% quorum of ${eth(campaign.snapshot)}.`
        : `Not approved: ${eth(milestone.yesWeight)} yes, ${eth(milestone.noWeight)} no; yes votes did not exceed half of votes cast, so a tie or no majority fails.`}</p>`
      : "";
  const safeEvidenceUrl = milestone.evidenceIsFile && /^\/api\/evidence\/[0-9a-f]{64}$/.test(milestone.evidenceURI) ? milestone.evidenceURI : evidenceHref(milestone.evidenceURI);
  const evidence = milestone.evidenceURI
    ? `${safeEvidenceUrl ? `<a href="${safeEvidenceUrl}" target="_blank" rel="noopener noreferrer">Evidence</a>` : escapeHtml(milestone.evidenceURI)} · <code>${escapeHtml(milestone.evidenceHash)}</code>`
    : "Evidence not submitted";
  const verification = milestone.evidenceIsFile ? `<button class="filter-button" type="button" data-action="verify-evidence" data-address="${campaign.address}" data-milestone="${index}">Verify file integrity</button><span class="evidence-verification" role="status" data-verification="${campaign.address}:${index}"></span><small>SHA-256 commits to file bytes; integrity verification does not judge the work.</small>` : "";
  return `<div class="milestone-item ${active ? "is-active" : ""}"><div class="milestone-number">${index + 1}</div><div class="milestone-detail"><div class="milestone-title-line"><strong>${escapeHtml(milestone.description)}</strong><span>${(Number(milestone.allocationBps) / 100).toFixed(2)}%</span><span class="state-pill">${milestoneLabels[milestone.status] ?? "Unknown"}</span></div><div class="evidence-line">${evidence}${verification}</div>${submissionInfo}${actions}${outcome}</div></div>`;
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
  renderDashboards();
  const scoped = dashboardCampaigns(campaigns, signerAddress, dashboardView());
  const matching = focusedAddress ? campaigns : filterCampaigns(scoped, campaignQuery, campaignFilter);
  const visible = (focusedAddress ? matching.filter((item) => item.address.toLowerCase() === focusedAddress) : matching)
    .filter((item) => focusedAddress || dashboardView() !== "all" || !indexedAddresses || indexedAddresses.has(item.address.toLowerCase()));
  if (heading) heading.textContent = focusedAddress ? "Campaign details" : dashboardView() === "creator" ? "Your campaigns" : dashboardView() === "backer" ? "Campaigns you backed" : "Campaigns";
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
    const response = await fetch(`${DEMO_API}/api/campaigns?${params}`);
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
        const networkName = deployment?.networkName ?? NETWORK_NAME;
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
      campaigns = [];
      renderCampaignList();
      updateWalletDisplay();
      void refreshCampaigns();
    });
    wallet.on?.("chainChanged", (value) => {
      const session = sessionFromChainChange(value, CHAIN_ID, signerAddress);
      walletChainId = session.chainId;
      signerAddress = session.account;
      campaigns = [];
      renderCampaignList();
      updateWalletDisplay();
      void refreshCampaigns();
    });
  }
  updateWalletDisplay();
  await refreshCampaigns();
}

function updateWalletDisplay(): void {
  const claim = document.querySelector<HTMLButtonElement>("#claim-demo");
  if (claim) claim.disabled = !signerAddress || walletChainId !== CHAIN_ID;
  const button = document.querySelector<HTMLButtonElement>("#connect-wallet");
  const account = document.querySelector<HTMLElement>("#wallet-account");
  const network = document.querySelector<HTMLElement>("#wallet-network");
  if (button) button.textContent = signerAddress ? `${signerAddress.slice(0, 6)}...${signerAddress.slice(-4)}` : "Connect wallet";
  if (account) account.textContent = signerAddress ? `${signerAddress.slice(0, 6)}...${signerAddress.slice(-4)}` : "Wallet disconnected";
  if (network) network.textContent = signerAddress && walletChainId === CHAIN_ID ? `${NETWORK_NAME} · ${CHAIN_ID}` : "Read-only view";
}

async function getCampaignSigner(address: string): Promise<Contract> {
  if (!browserProvider || !signerAddress) throw new Error("Connect a wallet first.");
  const network = await browserProvider.getNetwork();
  if (network.chainId !== CHAIN_ID) throw new Error(`Switch MetaMask to ${NETWORK_NAME} (${CHAIN_ID}).`);
  const signer = await browserProvider.getSigner(signerAddress);
  return new Contract(address, campaignAbi!, signer);
}

async function send(label: string, action: () => Promise<Tx>): Promise<void> {
  if (!signerAddress || walletChainId !== CHAIN_ID || !browserProvider) {
    showStatus("failed", `Connect a wallet on ${NETWORK_NAME} (${CHAIN_ID}) first.`);
    return;
  }
  try {
    const currentChain = BigInt(String(await window.ethereum!.request({ method: "eth_chainId" })));
    walletChainId = currentChain;
    if (currentChain !== CHAIN_ID) {
      signerAddress = "";
      updateWalletDisplay();
      throw new Error(`Switch MetaMask to ${NETWORK_NAME} (${CHAIN_ID}) before sending.`);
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

function bindEvents(): void {
  const dialog = document.querySelector<HTMLDialogElement>("#campaign-dialog");
  const form = document.querySelector<HTMLFormElement>("#campaign-form");
  document.querySelector("#milestone-count")?.addEventListener("change", renderMilestoneInputs);
  document.querySelector("#read-all-notices")?.addEventListener("click", () => {
    const read = notificationReads();
    campaignNotices(campaigns, signerAddress, chainTimestamp).forEach((notice) => read.add(notice.id));
    try { localStorage.setItem(notificationScope, JSON.stringify([...read])); } catch { /* In-memory read status remains available. */ }
    renderDashboards();
  });
  document.querySelector("#claim-demo")?.addEventListener("click", event => {
    const button = event.currentTarget as HTMLButtonElement;
    button.disabled = true;
    void (async () => {
      try {
        const response = await fetch(`${DEMO_API}/api/demo/faucet`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address: signerAddress }),
        });
        const data = await response.json() as { amount?: string; error?: string };
        if (!response.ok) throw new Error(data.error || "The demo faucet did not respond.");
        showStatus("confirmed", `Sent ${data.amount} simulated ETH to your wallet.`);
      } catch (error) { showStatus("failed", `Faucet: ${errorText(error)}`); }
      finally { updateWalletDisplay(); }
    })();
  });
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
    const count = Number(data.get("milestoneCount"));
    if (!Number.isInteger(count) || count < 1 || count > 8) { showStatus("failed", "Choose 1–8 milestones."); return; }
    const indexes = Array.from({length: count}, (_, index) => index + 1);
    const descriptions = indexes.map((index) => String(data.get(`milestone${index}`)).trim());
    const allocations = indexes.map((index) => Number(data.get(`allocation${index}`)));
    const days = Number(data.get("days"));
    if (!title || !description || toUtf8Bytes(description).length > 1000 || descriptions.some((item) => !item) || allocations.some((item) => !Number.isInteger(item) || item <= 0 || item > 10_000) || allocations.reduce((sum, item) => sum + item, 0) !== 10_000) {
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
    if (target instanceof HTMLAnchorElement && target.hasAttribute("data-open-notifications")) {
      const inbox = document.querySelector<HTMLDetailsElement>("#notifications");
      if (inbox) inbox.open = true;
    }
    if (target instanceof HTMLAnchorElement && target.dataset.view) {
      event.preventDefault();
      const url = new URL(window.location.href);
      url.searchParams.set("view", target.dataset.view);
      url.searchParams.delete("campaign");
      window.history.pushState({}, "", url);
      renderCampaignList();
      return;
    }
    if (target instanceof HTMLButtonElement && target.dataset.readNotice) {
      const read = notificationReads(); read.add(target.dataset.readNotice);
      try { localStorage.setItem(notificationScope, JSON.stringify([...read])); } catch { /* Keep in memory. */ }
      renderDashboards(); return;
    }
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
    if (action === "verify-evidence") {
      const index = Number(target.dataset.milestone);
      const milestone = campaign.milestones[index];
      const result = card?.querySelector<HTMLElement>(`[data-verification="${campaign.address}:${index}"]`);
      if (!result || !milestone?.evidenceIsFile) return;
      target.disabled = true;
      result.textContent = "Checking downloaded file…";
      void (async () => {
        try {
          if (!/^\/api\/evidence\/[0-9a-f]{64}$/.test(milestone.evidenceURI)) throw new Error("Unsupported evidence location.");
          const response = await fetch(`${DEMO_API}${milestone.evidenceURI}`);
          if (!response.ok) throw new Error("File unavailable or failed the server integrity check.");
          const bytes = await response.arrayBuffer();
          if (await contentSha256(bytes) !== milestone.evidenceHash.toLowerCase()) throw new Error("File does not match the on-chain content hash.");
          result.textContent = "Verified: file bytes match the on-chain SHA-256 hash.";
        } catch (error) { result.textContent = `Verification failed: ${errorText(error)}`; }
        finally { target.disabled = false; }
      })();
    } else if (action === "upload-evidence") {
      const file = card?.querySelector<HTMLInputElement>("[data-evidence-file]")?.files?.[0];
      if (!file || file.size < 1 || file.size > 10 * 1024 * 1024) { showStatus("failed", "Choose a file between 1 byte and 10 MiB."); return; }
      const owner = signerAddress;
      const milestoneIndex = campaign.currentMilestone;
      const factoryAddress = deployment!.factoryAddress;
      target.disabled = true;
      void send("Upload evidence", async () => {
        const signerContract = await getCampaignSigner(campaign.address);
        const bytes = await file.arrayBuffer();
        const hash = await contentSha256(bytes);
        const issued = Date.now();
        const signer = await browserProvider!.getSigner(owner);
        const signature = await signer.signMessage(evidenceUploadMessage(CHAIN_ID.toString(), factoryAddress, campaign.address, milestoneIndex, hash, file.size, issued));
        const response = await fetch(`${DEMO_API}/api/evidence`, { method: "POST", headers: {
          "Content-Type": "application/octet-stream", "X-Fundx-Chain": CHAIN_ID.toString(), "X-Fundx-Factory": factoryAddress,
          "X-Fundx-Campaign": campaign.address, "X-Fundx-Milestone": String(milestoneIndex), "X-Fundx-Hash": hash,
          "X-Fundx-Size": String(file.size), "X-Fundx-Issued": String(issued), "X-Fundx-Signature": signature,
        }, body: bytes });
        const body = await response.json() as { uri?: string; hash?: string; error?: string };
        if (!response.ok || body.hash !== hash || body.uri !== `/api/evidence/${hash.slice(2)}`) throw new Error(body.error || "Upload response did not match file contents.");
        if (owner !== signerAddress || BigInt(String(await window.ethereum!.request({method:"eth_chainId"}))) !== CHAIN_ID) throw new Error("Wallet changed during upload. Reconnect and try again.");
        return await signerContract.getFunction("submitMilestoneFile").send(body.uri, hash) as Tx;
      }).finally(() => { target.disabled = false; });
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
