export type DashboardView = "all" | "creator" | "backer";
export function dashboardCampaigns<T extends { creator: string; contribution: bigint }>(
  campaigns: T[], account: string, view: DashboardView,
): T[] {
  if (view === "all") return campaigns;
  if (!account) return [];
  return campaigns.filter((campaign) => view === "creator"
    ? campaign.creator.toLowerCase() === account.toLowerCase()
    : campaign.contribution > 0n);
}

export function defaultAllocations(count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new RangeError("Choose 1–8 milestones.");
  if (count === 3) return [4000, 3000, 3000];
  const share = Math.floor(10_000 / count);
  return Array.from({ length: count }, (_, index) => share + (index < 10_000 % count ? 1 : 0));
}

export type Notice = { id: string; address: string; title: string; message: string };
type NoticeCampaign = {
  address: string; title: string; creator: string; state: number; contribution: bigint;
  payout: bigint; refundClaimed: boolean; currentMilestone: number; submissionDeadline: bigint;
  milestones: { status: number; votingEndsAt: bigint }[];
};
export function campaignNotices(campaigns: NoticeCampaign[], account: string, now: number): Notice[] {
  if (!account) return [];
  const notices: Notice[] = [];
  for (const campaign of campaigns) {
    const creator = campaign.creator.toLowerCase() === account.toLowerCase();
    if (!creator && campaign.contribution === 0n) continue;
    const add = (id: string, message: string) => notices.push({
      id: `${campaign.address.toLowerCase()}:${id}`, address: campaign.address, title: campaign.title, message,
    });
    if (campaign.state !== 0 && campaign.milestones.some((item) => item.status > 0)) {
      add("funded", "Funding goal reached. Milestone work is underway.");
    } else if (campaign.state === 1) add("funded", "Funding goal reached. Milestone work can begin.");
    campaign.milestones.forEach((milestone, index) => {
      if (milestone.status === 1) add(`vote:${index}:${now < Number(milestone.votingEndsAt) ? "open" : "ended"}`, `Milestone ${index + 1}: evidence submitted. Voting ${now < Number(milestone.votingEndsAt) ? "is open" : "has ended; finalize the result"}.`);
      if (milestone.status === 2) add(`approved:${index}`, `Milestone ${index + 1} approved.`);
      if (milestone.status === 3) add(`rejected:${index}`, `Milestone ${index + 1} rejected. Remaining funds are refundable.`);
    });
    if (creator && campaign.payout > 0n) add(`payout:${campaign.currentMilestone}:${campaign.payout}`, "An approved payout is ready to withdraw.");
    const current = campaign.milestones[campaign.currentMilestone];
    if (creator && campaign.state === 1 && current?.status === 0) {
      add(`submission:${campaign.currentMilestone}:${now >= Number(campaign.submissionDeadline) ? "expired" : "due"}`,
        now >= Number(campaign.submissionDeadline) ? "Submission deadline missed. Enable remaining-fund refunds." : `Submit evidence for milestone ${campaign.currentMilestone + 1} before the deadline.`);
    }
    if (campaign.state === 2) add("refundable", creator ? "Campaign stopped. Remaining funds are refundable to backers." : campaign.refundClaimed ? "Remaining campaign funds became refundable." : "A proportional refund is available.");
    if (campaign.refundClaimed) add("refund-claimed", "Your refund was claimed successfully.");
    if (campaign.state === 3) add("completed", "All milestones approved. Campaign completed.");
  }
  return notices.reverse();
}

export async function contentSha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `0x${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function evidenceUploadMessage(chainId: string, factory: string, campaign: string, milestone: number, hash: string, size: number, issued: number): string {
  return `FUNDX evidence upload\nChain: ${chainId}\nFactory: ${factory.toLowerCase()}\nCampaign: ${campaign.toLowerCase()}\nMilestone: ${milestone}\nSHA-256: ${hash.toLowerCase()}\nBytes: ${size}\nIssued: ${issued}`;
}
