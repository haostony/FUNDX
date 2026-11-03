export type CampaignSearchRecord = {
  title: string;
  description: string;
  creator: string;
  address: string;
  state: number;
};

export type CampaignFilter = "all" | "funding" | "active" | "refundable" | "completed";

const stateByFilter: Record<Exclude<CampaignFilter, "all">, number> = {
  funding: 0,
  active: 1,
  refundable: 2,
  completed: 3,
};

export function filterCampaigns<T extends CampaignSearchRecord>(
  records: T[],
  query: string,
  filter: CampaignFilter,
): T[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return records.filter((campaign) => {
    const matchesFilter = filter === "all" || campaign.state === stateByFilter[filter];
    const searchable = `${campaign.title} ${campaign.description} ${campaign.creator} ${campaign.address}`.toLocaleLowerCase();
    return matchesFilter && (!normalizedQuery || searchable.includes(normalizedQuery));
  });
}

export function proportionalRefund(contribution: bigint, refundPool: bigint, fundingSnapshot: bigint): bigint {
  if (contribution < 0n || refundPool < 0n || fundingSnapshot <= 0n) {
    throw new RangeError("Refund amounts must be non-negative and the funding snapshot must be positive.");
  }
  return contribution * refundPool / fundingSnapshot;
}

export function indexIsCurrent(
  indexedChainId: number,
  expectedChainId: number,
  indexedThrough: number,
  chainSnapshot: number,
  indexedHash: string,
  canonicalHash: string,
): boolean {
  return Number.isSafeInteger(indexedThrough)
    && Number.isSafeInteger(chainSnapshot)
    && indexedThrough >= chainSnapshot
    && indexedChainId === expectedChainId
    && /^0x[0-9a-f]{64}$/i.test(indexedHash)
    && indexedHash.toLowerCase() === canonicalHash.toLowerCase();
}

export function isLoopbackRpcUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:"
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function localTimeControlsConfigured(
  isDevelopment: boolean,
  chainId: bigint,
  explicitRpcUrl: string,
): boolean {
  return isDevelopment && chainId === 31337n && isLoopbackRpcUrl(explicitRpcUrl);
}

export function localTimeControlsAllowed(
  isDevelopment: boolean,
  configuredChainId: bigint,
  actualChainId: bigint,
  explicitRpcUrl: string,
): boolean {
  return localTimeControlsConfigured(isDevelopment, configuredChainId, explicitRpcUrl)
    && actualChainId === 31337n;
}

export function timestampAfterDeadline(currentTimestamp: bigint, deadline: bigint): bigint | undefined {
  return currentTimestamp >= deadline ? undefined : deadline + 1n;
}

export type CampaignActionContext = {
  state: number;
  isCreator: boolean;
  isBacker: boolean;
  hasVoted: boolean;
  refundClaimed: boolean;
  hasPayout: boolean;
  beforeFundingDeadline: boolean;
  afterFundingDeadline: boolean;
  submissionExpired: boolean;
  votingOpen: boolean;
  votingEnded: boolean;
};

export function availableCampaignActions(context: CampaignActionContext): string[] {
  const actions: string[] = [];
  if (context.state === 0) {
    if (context.beforeFundingDeadline) actions.push("contribute");
    if (context.afterFundingDeadline) actions.push("finalize-failed-funding");
  }
  if (context.state === 1) {
    if (context.submissionExpired) actions.push("enable-refunds");
    if (context.votingOpen && context.isBacker && !context.isCreator && !context.hasVoted) actions.push("vote");
    if (context.votingEnded) actions.push("finalize-vote");
  }
  if ((context.state === 1 || context.state === 2 || context.state === 3) && context.isCreator && context.hasPayout) actions.push("withdraw");
  if (context.state === 2 && context.isBacker && !context.refundClaimed) actions.push("claim-refund");
  return actions;
}

export function walletErrorMessage(error: unknown): string {
  if (!error || typeof error !== "object") return "Transaction failed. Check your wallet and network.";
  const candidate = error as { code?: unknown; message?: unknown; shortMessage?: unknown };
  if (candidate.code === 4001) return "Request rejected in wallet.";
  if (candidate.code === "INSUFFICIENT_FUNDS") return "Not enough test ETH to cover this amount and the transaction fee.";
  if (candidate.code === 4902) return "Hardhat Local is not added to MetaMask. Add the local network and reconnect.";
  const message = typeof candidate.shortMessage === "string" ? candidate.shortMessage : candidate.message;
  if (typeof message === "string" && /wrong network|chain.?id|network changed/i.test(message)) {
    return "MetaMask is on the wrong network. Switch to the network shown in FUNDX and reconnect.";
  }
  if (typeof message === "string" && /user rejected|denied transaction/i.test(message)) return "Request rejected in wallet.";
  return typeof message === "string" ? message : "Transaction failed. Check your wallet and network.";
}

export function connectedWalletAccount(accounts: unknown, chainId: bigint, expectedChainId: bigint): string {
  if (chainId !== expectedChainId) {
    throw new Error(`Wrong network: expected chain ${expectedChainId}, received ${chainId}.`);
  }
  const account = Array.isArray(accounts) ? accounts[0] : undefined;
  if (typeof account !== "string" || !/^0x[0-9a-f]{40}$/i.test(account)) {
    throw new Error("Wallet did not return a valid account.");
  }
  return account;
}

export function accountFromWalletChange(value: unknown): string {
  const account = Array.isArray(value) ? value[0] : undefined;
  return typeof account === "string" && /^0x[0-9a-f]{40}$/i.test(account) ? account : "";
}

export function sessionFromChainChange(
  value: unknown,
  expectedChainId: bigint,
  currentAccount: string,
): { chainId: bigint; account: string } {
  let chainId = 0n;
  try {
    if (typeof value === "string") chainId = BigInt(value);
  } catch {
    chainId = 0n;
  }
  return { chainId, account: chainId === expectedChainId ? currentAccount : "" };
}
