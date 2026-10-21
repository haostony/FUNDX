import "./style.css";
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

const CHAIN_ID = 31337n;
const RPC_URL = import.meta.env.VITE_RPC_URL || "http://127.0.0.1:8545";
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
let refreshTimer = 0;
let walletEventsAttached = false;
let refreshSequence = 0;
let chainTimestamp = 0;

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
  if (error && typeof error === "object" && "code" in error && error.code === 4001) return "Wallet request rejected.";
  return error instanceof Error ? error.message : "Transaction failed. Check the wallet and local chain.";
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
        <section class="welcome-section"><div><p class="eyebrow">FUNDX MVP <span class="live-pill">LOCAL TEST NETWORK</span></p><h1>Funding with<br />visible progress.</h1><p class="welcome-copy">Campaign balances, votes, and releases are read from Hardhat Local.</p></div><button class="primary-button" id="open-create" type="button"><span aria-hidden="true">＋</span> Create campaign</button></section>
        <section class="metrics" aria-label="On-chain campaign summary"><div class="metric"><span class="metric-label">CAMPAIGNS</span><strong id="campaign-count">0</strong><span class="metric-caption">from the connected factory</span></div><div class="metric"><span class="metric-label">ESCROW BALANCE</span><strong id="escrow-total">0 ETH</strong><span class="metric-caption">live local-chain balances</span></div><div class="metric"><span class="metric-label">CHAIN</span><strong id="chain-id">Unavailable</strong><span class="metric-caption">Hardhat · 31337</span></div></section>
        <section class="campaign-section" id="campaigns"><div class="section-heading"><div><p class="eyebrow">CONFIRMED CONTRACT STATE</p><h2>Campaigns</h2></div><button class="filter-button" id="refresh" type="button">Refresh chain state</button></div><p class="transaction-status" id="transaction-status" role="status" aria-live="polite" hidden></p><div class="campaign-list" id="campaign-list"><p class="empty-state">Loading local deployment...</p></div><p class="prototype-disclaimer">Local test accounts only. Wallet transactions require confirmation; do not use real funds.</p></section>
        <footer class="page-footer"><span>FUNDX <span class="footer-divider">/</span> MILESTONE 3 MVP</span><span id="factory-address">Factory not loaded</span></footer>
      </main>
    </div>
    <dialog id="campaign-dialog" class="campaign-dialog"><form id="campaign-form"><div class="dialog-heading"><div><p class="eyebrow">ON-CHAIN CAMPAIGN</p><h2>Create a campaign</h2></div><button class="icon-button close-dialog" type="button" aria-label="Close dialog">×</button></div><label class="field-label" for="campaign-title">Title</label><input class="form-input" id="campaign-title" name="title" maxlength="100" required /><div class="form-grid"><div><label class="field-label" for="campaign-goal">Goal (ETH)</label><input class="form-input" id="campaign-goal" name="goal" type="number" min="0.000000000000000001" step="any" required /></div><div><label class="field-label" for="funding-days">Funding period (days)</label><input class="form-input" id="funding-days" name="days" type="number" min="1" max="90" value="7" required /></div></div><p class="eyebrow milestone-form-label">MILESTONES · ALLOCATIONS TOTAL 100%</p><div class="milestone-input-row"><input class="form-input" name="milestone1" aria-label="Milestone 1" maxlength="120" value="Complete the first deliverable" required /><input class="form-input allocation-input" name="allocation1" aria-label="Milestone 1 allocation basis points" type="number" min="1" max="9999" value="4000" required /><span>bps</span></div><div class="milestone-input-row"><input class="form-input" name="milestone2" aria-label="Milestone 2" maxlength="120" value="Complete the second deliverable" required /><input class="form-input allocation-input" name="allocation2" aria-label="Milestone 2 allocation basis points" type="number" min="1" max="9999" value="3000" required /><span>bps</span></div><div class="milestone-input-row"><input class="form-input" name="milestone3" aria-label="Milestone 3" maxlength="120" value="Deliver the final project" required /><input class="form-input allocation-input" name="allocation3" aria-label="Milestone 3 allocation basis points" type="number" min="1" max="9999" value="3000" required /><span>bps</span></div><p class="dialog-note">A confirmed wallet transaction deploys a separate Campaign contract. This costs local test ETH.</p><div class="dialog-actions"><button class="secondary-button close-dialog" type="button">Cancel</button><button class="primary-button" type="submit">Create on-chain</button></div></form></dialog>
    <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

  bindEvents();
  void refreshCampaigns();
  refreshTimer = window.setInterval(() => void refreshCampaigns(), 10_000);
}

async function loadDeployment(): Promise<void> {
  const responses = await Promise.all([
    fetch("/deployments/31337.json"),
    fetch("/contracts/factory-abi.json"),
    fetch("/contracts/campaign-abi.json"),
  ]);
  if (responses.some((response) => !response.ok)) throw new Error("Local deployment files are missing. Start the chain and run npm run deploy:local.");
  [deployment, factoryAbi, campaignAbi] = await Promise.all(responses.map((response) => response.json())) as [Deployment, InterfaceAbi, InterfaceAbi];
  if (BigInt(deployment.chainId) !== CHAIN_ID) throw new Error("Deployment config is not for local chain 31337.");
}

async function refreshCampaigns(): Promise<boolean> {
  const sequence = ++refreshSequence;
  try {
    if (!deployment || !factoryAbi || !campaignAbi) await loadDeployment();
    const network = await provider.getNetwork();
    if (network.chainId !== CHAIN_ID) throw new Error("RPC is not connected to Hardhat Local chain 31337.");
    const blockTag = await provider.getBlockNumber();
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
      const [title, creator, goal, fundingDeadline, state, totalRaised, snapshot,
        currentMilestone, submissionDeadline, released, payoutLiability, refunded, milestoneCount] = await Promise.all([
        readAt<string>(contract, "title"), readAt<string>(contract, "creator"), readAt<bigint>(contract, "goalWei"),
        readAt<bigint>(contract, "fundingDeadline"), readAt<bigint>(contract, "state"), readAt<bigint>(contract, "totalRaised"),
        readAt<bigint>(contract, "fundingSnapshot"), readAt<bigint>(contract, "currentMilestoneIndex"),
        readAt<bigint>(contract, "submissionDeadline"), readAt<bigint>(contract, "releasedTotal"),
        readAt<bigint>(contract, "payoutLiability"), readAt<bigint>(contract, "totalRefunded"),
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
        address, title, creator, goal, fundingDeadline, state: Number(state), totalRaised, snapshot,
        currentMilestone: currentIndex, submissionDeadline, released, payoutLiability, refunded,
        balance, contribution, hasVoted, refundClaimed, payout, milestones,
      });
    }

    if (sequence !== refreshSequence) return false;
    campaigns = loaded;
    const countNode = document.querySelector<HTMLSpanElement>("#campaign-count");
    const escrowNode = document.querySelector<HTMLSpanElement>("#escrow-total");
    const chainNode = document.querySelector<HTMLSpanElement>("#chain-id");
    const list = document.querySelector<HTMLDivElement>("#campaign-list");
    const networkNode = document.querySelector<HTMLSpanElement>("#network-status");
    const factoryNode = document.querySelector<HTMLSpanElement>("#factory-address");
    if (countNode) countNode.textContent = String(loaded.length);
    if (escrowNode) escrowNode.textContent = eth(loaded.reduce((sum, campaign) => sum + campaign.balance, 0n));
    if (chainNode) chainNode.textContent = "31337";
    if (networkNode) networkNode.innerHTML = `<span class="network-dot connected"></span>Hardhat Local · 31337`;
    if (factoryNode) factoryNode.textContent = `Factory ${deployment!.factoryAddress}`;
    if (list) list.innerHTML = loaded.length ? loaded.map(renderCampaign).join("") : `<p class="empty-state">No campaigns yet. Connect a local wallet to create one.</p>`;
    updateWalletDisplay();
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
  const canVote = voting && !!signerAddress && !creator && campaign.contribution > 0n && !campaign.hasVoted && now < Number(milestone.votingEndsAt);
  const deadline = new Date(Number(milestone.votingEndsAt) * 1000).toLocaleString();
  let actions = "";
  if (active && milestone.status === 0 && creator && now < Number(campaign.submissionDeadline)) {
    actions = `<div class="inline-action"><input class="form-input" data-evidence="${campaign.address}" placeholder="Evidence URL (https:// or IPFS gateway)" aria-label="Evidence URL for milestone ${index + 1}" /><button class="secondary-button" data-action="submit" data-address="${campaign.address}" type="button">Submit for vote</button></div>`;
  } else if (active && milestone.status === 0 && now >= Number(campaign.submissionDeadline)) {
    actions = `<button class="secondary-button" data-action="expire" data-address="${campaign.address}" type="button">Enable refunds (milestone expired)</button>`;
  } else if (voting) {
    actions = `<div class="vote-actions"><span>${canVote ? "Contribution-weighted vote" : campaign.hasVoted ? "Vote recorded" : creator ? "Creator cannot vote" : "Eligible backers only"}</span><button class="secondary-button" data-action="yes" data-address="${campaign.address}" type="button" ${canVote ? "" : "disabled"}>Approve</button><button class="secondary-button" data-action="no" data-address="${campaign.address}" type="button" ${canVote ? "" : "disabled"}>Reject</button><button class="secondary-button" data-action="finalize" data-address="${campaign.address}" type="button" ${now >= Number(milestone.votingEndsAt) ? "" : "disabled"}>Finalize</button><small>Closes ${escapeHtml(deadline)} · Yes ${eth(milestone.yesWeight)} · No ${eth(milestone.noWeight)}</small></div>`;
  }
  const safeEvidenceUrl = evidenceHref(milestone.evidenceURI);
  const evidence = milestone.evidenceURI
    ? `${safeEvidenceUrl ? `<a href="${safeEvidenceUrl}" target="_blank" rel="noopener noreferrer">Evidence</a>` : escapeHtml(milestone.evidenceURI)} · <code>${escapeHtml(milestone.evidenceHash)}</code>`
    : "Evidence not submitted";
  return `<div class="milestone-item ${active ? "is-active" : ""}"><div class="milestone-number">${index + 1}</div><div class="milestone-detail"><div class="milestone-title-line"><strong>${escapeHtml(milestone.description)}</strong><span>${(Number(milestone.allocationBps) / 100).toFixed(2)}%</span><span class="state-pill">${milestoneLabels[milestone.status] ?? "Unknown"}</span></div><div class="evidence-line">${evidence}</div>${actions}</div></div>`;
}

function renderCampaign(campaign: Campaign): string {
  const address = escapeHtml(campaign.address);
  const creator = signerAddress.toLowerCase() === campaign.creator.toLowerCase();
  const now = chainTimestamp;
  const canContribute = campaign.state === 0 && now < Number(campaign.fundingDeadline);
  const canFinalizeFunding = campaign.state === 0 && now >= Number(campaign.fundingDeadline);
  const canWithdraw = creator && campaign.payout > 0n;
  const canRefund = campaign.state === 2 && campaign.contribution > 0n && !campaign.refundClaimed;
  const current = campaign.milestones[campaign.currentMilestone];
  const remaining = campaign.balance > campaign.payoutLiability ? campaign.balance - campaign.payoutLiability : 0n;
  const progress = campaign.goal > 0n ? Math.min(Number(campaign.totalRaised * 10_000n / campaign.goal) / 100, 100) : 0;
  let action = "";
  if (canContribute) action = `<div class="inline-action"><input class="form-input contribution-input" data-contribution="${address}" type="number" min="0.000000000000000001" step="any" placeholder="Amount (ETH)" aria-label="Contribution amount" /><button class="secondary-button" data-action="contribute" data-address="${address}" type="button">Contribute</button></div>`;
  else if (canFinalizeFunding) action = `<button class="secondary-button" data-action="fail-funding" data-address="${address}" type="button">Finalize failed funding</button>`;
  else if (canWithdraw) action = `<button class="secondary-button" data-action="withdraw" data-address="${address}" type="button">Withdraw ${eth(campaign.payout)}</button>`;
  else if (canRefund) action = `<button class="secondary-button" data-action="refund" data-address="${address}" type="button">Claim proportional refund</button>`;
  else if (campaign.state === 2 && campaign.refundClaimed) action = `<span class="muted-copy">Refund already claimed</span>`;
  const yourContribution = signerAddress ? `Your contribution: ${eth(campaign.contribution)}` : "Connect a local wallet to contribute and vote.";
  const milestones = campaign.milestones.map((milestone, index) => renderMilestone(milestone, index, campaign)).join("");

  return `<article class="chain-card"><div class="chain-card-header"><div><p class="eyebrow">CAMPAIGN · ${address}</p><h3>${escapeHtml(campaign.title)}</h3><p class="creator">Creator ${escapeHtml(campaign.creator)}</p></div><span class="state-pill state-${campaign.state}">${stateLabels[campaign.state] ?? "Unknown"}</span></div><div class="campaign-facts"><div><small>RAISED / GOAL</small><strong>${eth(campaign.totalRaised)} / ${eth(campaign.goal)}</strong><div class="progress-track" role="progressbar" aria-label="Funding progress" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><span style="width:${progress}%"></span></div></div><div><small>REMAINING ESCROW</small><strong>${eth(remaining)}</strong></div><div><small>RELEASED / REFUNDED</small><strong>${eth(campaign.released)} / ${eth(campaign.refunded)}</strong></div></div><div class="backer-row"><span>${yourContribution}</span><span>${campaign.snapshot ? `Vote snapshot ${eth(campaign.snapshot)}` : `Funding closes ${new Date(Number(campaign.fundingDeadline) * 1000).toLocaleString()}`}</span></div>${action ? `<div class="campaign-actions">${action}</div>` : ""}<div class="milestones-list"><p class="eyebrow">MILESTONES</p>${milestones}</div>${campaign.state === 2 && current?.status === 3 ? `<p class="dialog-note">Campaign rejected. Remaining escrow is refundable; previously released funds are not included.</p>` : ""}</article>`;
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
      await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x7a69" }] });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 4902) {
        await wallet.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x7a69", chainName: "Hardhat Local", rpcUrls: [RPC_URL], nativeCurrency: { name: "Hardhat ETH", symbol: "ETH", decimals: 18 } }] });
        await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x7a69" }] });
      } else throw error;
    }
  }
  currentChain = BigInt(String(await wallet.request({ method: "eth_chainId" })));
  walletChainId = currentChain;
  if (currentChain !== CHAIN_ID) throw new Error("Switch MetaMask to Hardhat Local, chain 31337.");
  browserProvider = new BrowserProvider(wallet as never);
  const accounts = await wallet.request({ method: "eth_requestAccounts" });
  if (!Array.isArray(accounts) || typeof accounts[0] !== "string") throw new Error("Wallet did not return an account.");
  signerAddress = accounts[0];
  walletChainId = (await browserProvider.getNetwork()).chainId;
  if (walletChainId !== CHAIN_ID) throw new Error("Switch MetaMask to Hardhat Local, chain 31337.");
  if (!walletEventsAttached) {
    walletEventsAttached = true;
    wallet.on?.("accountsChanged", (value) => {
      signerAddress = Array.isArray(value) && typeof value[0] === "string" ? value[0] : "";
      updateWalletDisplay();
      void refreshCampaigns();
    });
    wallet.on?.("chainChanged", (value) => {
      walletChainId = typeof value === "string" ? BigInt(value) : 0n;
      if (walletChainId !== CHAIN_ID) signerAddress = "";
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

function bindEvents(): void {
  const dialog = document.querySelector<HTMLDialogElement>("#campaign-dialog");
  const form = document.querySelector<HTMLFormElement>("#campaign-form");
  document.querySelector("#connect-wallet")?.addEventListener("click", () => void connectWallet().catch((error) => showStatus("failed", `Wallet: ${errorText(error)}`)));
  document.querySelector("#open-create")?.addEventListener("click", () => dialog?.showModal());
  document.querySelector("#refresh")?.addEventListener("click", () => void refreshCampaigns());
  document.querySelectorAll<HTMLButtonElement>(".close-dialog").forEach((button) => button.addEventListener("click", () => dialog?.close()));

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!deployment || !factoryAbi || !signerAddress) {
      showStatus("failed", "Connect your wallet and deploy the local factory first.");
      return;
    }
    const data = new FormData(form);
    const title = String(data.get("title")).trim();
    const descriptions = [1, 2, 3].map((index) => String(data.get(`milestone${index}`)).trim());
    const allocations = [1, 2, 3].map((index) => Number(data.get(`allocation${index}`)));
    const days = Number(data.get("days"));
    if (!title || descriptions.some((item) => !item) || allocations.some((item) => !Number.isInteger(item)) || allocations.reduce((sum, item) => sum + item, 0) !== 10_000) {
      showStatus("failed", "Enter all milestone details and allocations totaling exactly 10,000 basis points.");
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
      return await factory.getFunction("createCampaign").send(title, goal, deadline, descriptions, allocations) as Tx;
    });
  });

  app?.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.dataset.action || !target.dataset.address || !campaignAbi) return;
    const card = target.closest<HTMLElement>(".chain-card");
    const campaign = campaigns.find((item) => item.address.toLowerCase() === target.dataset.address!.toLowerCase());
    if (!campaign) return;
    const action = target.dataset.action;
    if (action === "contribute") {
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