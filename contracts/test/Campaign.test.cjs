const { expect } = require("chai");
const { ethers, network } = require("hardhat");

const VOTING_DURATION = 72 * 60 * 60;
const SUBMISSION_PERIOD = 30 * 24 * 60 * 60;

async function deployCampaign(goal = 1000n, allocations = [3000, 3000, 4000]) {
  const [creator, backerA, backerB, outsider] = await ethers.getSigners();
  const factory = await ethers.deployContract("CampaignFactory");
  const latestBlock = await ethers.provider.getBlock("latest");
  const fundingDeadline = latestBlock.timestamp + 7 * 24 * 60 * 60;
  const descriptions = allocations.map((_, index) => `Milestone ${index + 1}`);

  await factory.createCampaign("Community solar", goal, fundingDeadline, descriptions, allocations);
  const campaignAddress = await factory.campaignAt(0);
  const campaign = await ethers.getContractAt("Campaign", campaignAddress);
  return { factory, campaign, creator, backerA, backerB, outsider, fundingDeadline };
}

async function fundToGoal(campaign, backerA, backerB, amountA = 400n, amountB = 600n) {
  await campaign.connect(backerA).contribute({ value: amountA });
  await campaign.connect(backerB).contribute({ value: amountB });
}

async function advancePastVotingDeadline(campaign) {
  const milestoneIndex = await campaign.currentMilestoneIndex();
  const milestone = await campaign.getMilestone(milestoneIndex);
  await network.provider.send("evm_setNextBlockTimestamp", [Number(milestone.votingEndsAt + 1n)]);
  await network.provider.send("evm_mine");
}

async function submitVoteAndFinalize(campaign, creator, voters, supports = true) {
  const evidence = `ipfs://milestone-${await campaign.currentMilestoneIndex()}`;
  const evidenceHash = ethers.keccak256(ethers.toUtf8Bytes(evidence));
  await campaign.connect(creator).submitMilestone(evidence, evidenceHash);
  for (const [voter, support] of voters) {
    await campaign.connect(voter).vote(support ?? supports);
  }
  await advancePastVotingDeadline(campaign);
  await campaign.finalizeMilestone();
}

describe("CampaignFactory and Campaign", function () {
  it("preserves funding and escrow invariants across generated backer sequences", async function () {
    const signers = await ethers.getSigners();
    for (let seed = 1; seed <= 10; seed += 1) {
      const factory = await ethers.deployContract("CampaignFactory");
      const block = await ethers.provider.getBlock("latest");
      const goal = 1000n;
      await factory.createCampaign(`Invariant ${seed}`, goal, block.timestamp + 7 * 24 * 60 * 60, ["Deliver"], [10_000]);
      const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
      const backers = signers.slice(1, 6);
      const weights = backers.map((_, i) => BigInt(((seed * 17 + i * 31) % 100) + 1));
      const weightTotal = weights.reduce((sum, weight) => sum + weight, 0n);
      let raised = 0n;
      for (let i = 0; i < backers.length; i += 1) {
        const amount = i === backers.length - 1 ? goal - raised : goal * weights[i] / weightTotal;
        if (amount === 0n) continue;
        await campaign.connect(backers[i]).contribute({ value: amount });
        raised += amount;
        expect(await campaign.totalRaised()).to.equal(raised);
        expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(raised);
        expect(raised).to.be.at.most(goal);
      }
      expect(await campaign.state()).to.equal(1n);
      expect(await campaign.fundingSnapshot()).to.equal(goal);
    }
  });

  it("creates isolated campaigns and validates milestone allocations", async function () {
    const [creator] = await ethers.getSigners();
    const factory = await ethers.deployContract("CampaignFactory");
    const latestBlock = await ethers.provider.getBlock("latest");
    const deadline = latestBlock.timestamp + 7 * 24 * 60 * 60;

    await expect(
      factory.createCampaign("Invalid", 1000n, deadline, ["One", "Two"], [5000, 4999]),
    ).to.be.revertedWithCustomError(factory, "InvalidMilestones");

    await factory.createCampaign("One", 1000n, deadline, ["Build"], [10_000]);
    await factory.createCampaign("Two", 2000n, deadline, ["Design", "Build"], [4000, 6000]);
    const first = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
    const second = await ethers.getContractAt("Campaign", await factory.campaignAt(1));

    expect(await factory.campaignCount()).to.equal(2n);
    expect(await first.creator()).to.equal(creator.address);
    expect(await first.goalWei()).to.equal(1000n);
    expect(await second.goalWei()).to.equal(2000n);
    expect(await first.getAddress()).not.to.equal(await second.getAddress());
  });

  it("stores a public campaign description for shareable details", async function () {
    const factory = await ethers.deployContract("CampaignFactory");
    const block = await ethers.provider.getBlock("latest");
    const description = "Funding a neighborhood solar cooperative.";
    await factory.createCampaignWithDescription(
      "Community solar", description, 1000n, block.timestamp + 7 * 24 * 60 * 60, ["Install panels"], [10_000],
    );
    const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
    expect(await campaign.description()).to.equal(description);
  });

  it("caps contributions, excludes the creator, and freezes voting weight at goal", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();

    await expect(campaign.connect(creator).contribute({ value: 1n }))
      .to.be.revertedWithCustomError(campaign, "InvalidContribution");
    await campaign.connect(backerA).contribute({ value: 400n });
    await expect(campaign.connect(backerB).contribute({ value: 601n }))
      .to.be.revertedWithCustomError(campaign, "InvalidContribution");
    await campaign.connect(backerB).contribute({ value: 600n });

    expect(await campaign.state()).to.equal(1n);
    expect(await campaign.fundingSnapshot()).to.equal(1000n);
    await expect(campaign.connect(backerA).contribute({ value: 1n }))
      .to.be.revertedWithCustomError(campaign, "WrongState");
  });

  it("rejects contributions at the exact funding deadline", async function () {
    const { campaign, backerA, fundingDeadline } = await deployCampaign();
    await network.provider.send("evm_setNextBlockTimestamp", [fundingDeadline]);
    await expect(campaign.connect(backerA).contribute({ value: 1n }))
      .to.be.revertedWithCustomError(campaign, "DeadlinePassed");
  });

  it("enforces the one-to-ninety day funding deadline range", async function () {
    const [creator] = await ethers.getSigners();
    const factory = await ethers.deployContract("CampaignFactory");
    const block = await ethers.provider.getBlock("latest");
    const descriptions = ["Finish the project"];
    const allocations = [10_000];

    await expect(factory.createCampaign("Too short", 1000n, block.timestamp + 3600, descriptions, allocations))
      .to.be.revertedWithCustomError(factory, "InvalidCampaign");
    await expect(factory.createCampaign("Too long", 1000n, block.timestamp + 91 * 24 * 60 * 60, descriptions, allocations))
      .to.be.revertedWithCustomError(factory, "InvalidCampaign");
    await factory.createCampaign("Valid", 1000n, block.timestamp + 7 * 24 * 60 * 60, descriptions, allocations);
    const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
    expect(await campaign.creator()).to.equal(creator.address);
  });

  it("rejects creator and ineligible votes, duplicate votes, and votes after closing", async function () {
    const { campaign, creator, backerA, backerB, outsider } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB);
    const evidence = "https://example.test/evidence";
    const evidenceHash = ethers.keccak256(ethers.toUtf8Bytes(evidence));
    await expect(campaign.connect(outsider).submitMilestone(evidence, evidenceHash))
      .to.be.revertedWithCustomError(campaign, "Unauthorized");
    await expect(campaign.connect(creator).submitMilestone("", ethers.ZeroHash))
      .to.be.revertedWithCustomError(campaign, "InvalidEvidence");
    await expect(campaign.connect(creator).submitMilestone(evidence, ethers.ZeroHash))
      .to.be.revertedWithCustomError(campaign, "InvalidEvidence");
    await campaign.connect(creator).submitMilestone(evidence, evidenceHash);

    await expect(campaign.connect(creator).vote(true)).to.be.revertedWithCustomError(campaign, "InvalidVote");
    await expect(campaign.connect(outsider).vote(true)).to.be.revertedWithCustomError(campaign, "InvalidVote");
    await campaign.connect(backerA).vote(true);
    await expect(campaign.connect(backerA).vote(false)).to.be.revertedWithCustomError(campaign, "InvalidVote");
    await campaign.connect(backerB).vote(false);

    const milestone = await campaign.getMilestone(0);
    expect(milestone.evidenceURI).to.equal(evidence);
    expect(milestone.evidenceHash).to.equal(evidenceHash);
    const changedEvidence = "https://example.test/changed";
    await expect(campaign.connect(creator).submitMilestone(changedEvidence, ethers.keccak256(ethers.toUtf8Bytes(changedEvidence))))
      .to.be.revertedWithCustomError(campaign, "WrongState");

    await network.provider.send("evm_increaseTime", [VOTING_DURATION + 1]);
    await network.provider.send("evm_mine");
    await expect(campaign.connect(backerA).vote(true)).to.be.revertedWithCustomError(campaign, "VotingClosed");
    await campaign.finalizeMilestone();
    expect(await campaign.state()).to.equal(2n);
  });

  it("rejects a vote exactly at the voting deadline", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB);
    const evidence = "https://example.test/deadline-vote";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    const milestone = await campaign.getMilestone(0);
    await network.provider.send("evm_setNextBlockTimestamp", [Number(milestone.votingEndsAt)]);
    await expect(campaign.connect(backerA).vote(true))
      .to.be.revertedWithCustomError(campaign, "VotingClosed");
  });

  it("permits finalization at the exact voting deadline", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB);
    const evidence = "https://example.test/deadline-finalize";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    const milestone = await campaign.getMilestone(0);
    await network.provider.send("evm_setNextBlockTimestamp", [Number(milestone.votingEndsAt)]);
    await expect(campaign.finalizeMilestone())
      .to.emit(campaign, "MilestoneFinalized")
      .withArgs(0n, false, false, 0n, 0n);
    expect(await campaign.state()).to.equal(2n);
  });

  it("rejects a vote without quorum even when all cast weight supports it", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB, 100n, 900n);
    const evidence = "https://example.test/evidence";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);

    await network.provider.send("evm_increaseTime", [VOTING_DURATION + 1]);
    await network.provider.send("evm_mine");
    await campaign.finalizeMilestone();

    expect(await campaign.state()).to.equal(2n);
    expect(await campaign.refundPoolSnapshot()).to.equal(1000n);
  });

  it("accepts exactly 50% turnout when yes votes exceed half of votes cast", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB, 500n, 500n);
    const evidence = "https://example.test/exact-quorum";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);
    await network.provider.send("evm_increaseTime", [VOTING_DURATION + 1]);
    await network.provider.send("evm_mine");

    await expect(campaign.finalizeMilestone())
      .to.emit(campaign, "MilestoneFinalized")
      .withArgs(0n, true, true, 500n, 0n);
    expect(await campaign.releasedTotal()).to.equal(300n);
  });

  it("rejects a 50/50 tie at the strict approval threshold", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB, 500n, 500n);
    const evidence = "https://example.test/evidence";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);
    await campaign.connect(backerB).vote(false);
    await network.provider.send("evm_increaseTime", [VOTING_DURATION + 1]);
    await network.provider.send("evm_mine");
    await expect(campaign.finalizeMilestone())
      .to.emit(campaign, "MilestoneFinalized")
      .withArgs(0n, false, true, 500n, 500n);
    expect(await campaign.state()).to.equal(2n);
  });

  it("uses normal quorum and majority rules after local time advances beyond voting", async function () {
    const approved = await deployCampaign();
    await fundToGoal(approved.campaign, approved.backerA, approved.backerB, 500n, 500n);
    const approvedEvidence = "https://example.test/advanced-time-approved";
    await approved.campaign.connect(approved.creator).submitMilestone(
      approvedEvidence,
      ethers.keccak256(ethers.toUtf8Bytes(approvedEvidence)),
    );
    await approved.campaign.connect(approved.backerA).vote(true);
    await advancePastVotingDeadline(approved.campaign);

    expect(await approved.campaign.state()).to.equal(1n);
    expect((await approved.campaign.getMilestone(0)).status).to.equal(1n);
    expect(await approved.campaign.releasedTotal()).to.equal(0n);
    await expect(approved.campaign.finalizeMilestone())
      .to.emit(approved.campaign, "MilestoneFinalized")
      .withArgs(0n, true, true, 500n, 0n);
    expect(await approved.campaign.releasedTotal()).to.equal(300n);

    const rejected = await deployCampaign();
    await fundToGoal(rejected.campaign, rejected.backerA, rejected.backerB, 500n, 500n);
    const rejectedEvidence = "https://example.test/advanced-time-rejected";
    await rejected.campaign.connect(rejected.creator).submitMilestone(
      rejectedEvidence,
      ethers.keccak256(ethers.toUtf8Bytes(rejectedEvidence)),
    );
    await rejected.campaign.connect(rejected.backerA).vote(true);
    await rejected.campaign.connect(rejected.backerB).vote(false);
    await advancePastVotingDeadline(rejected.campaign);
    expect(await rejected.campaign.state()).to.equal(1n);
    expect((await rejected.campaign.getMilestone(0)).status).to.equal(1n);
    await expect(rejected.campaign.finalizeMilestone())
      .to.emit(rejected.campaign, "MilestoneFinalized")
      .withArgs(0n, false, true, 500n, 500n);
    expect(await rejected.campaign.state()).to.equal(2n);
    expect(await rejected.campaign.releasedTotal()).to.equal(0n);

    const insufficientQuorum = await deployCampaign();
    await fundToGoal(insufficientQuorum.campaign, insufficientQuorum.backerA, insufficientQuorum.backerB);
    const insufficientEvidence = "https://example.test/advanced-time-insufficient-quorum";
    await insufficientQuorum.campaign.connect(insufficientQuorum.creator).submitMilestone(
      insufficientEvidence,
      ethers.keccak256(ethers.toUtf8Bytes(insufficientEvidence)),
    );
    await insufficientQuorum.campaign.connect(insufficientQuorum.backerA).vote(true);
    await advancePastVotingDeadline(insufficientQuorum.campaign);
    await expect(insufficientQuorum.campaign.finalizeMilestone())
      .to.emit(insufficientQuorum.campaign, "MilestoneFinalized")
      .withArgs(0n, false, false, 400n, 0n);
    expect(await insufficientQuorum.campaign.state()).to.equal(2n);
    expect(await insufficientQuorum.campaign.refundPoolSnapshot()).to.equal(1000n);
  });

  it("rejects failed-funding finalization before the deadline and expires an unsubmitted milestone", async function () {
    const { campaign, creator, backerA, backerB, fundingDeadline } = await deployCampaign();
    await expect(campaign.finalizeFundingFailure()).to.be.revertedWithCustomError(campaign, "DeadlineNotReached");
    await fundToGoal(campaign, backerA, backerB);
    await expect(campaign.connect(creator).expireMilestoneSubmission())
      .to.be.revertedWithCustomError(campaign, "MilestoneNotExpired");
    await network.provider.send("evm_increaseTime", [SUBMISSION_PERIOD + 1]);
    await network.provider.send("evm_mine");
    await campaign.connect(creator).expireMilestoneSubmission();
    expect(await campaign.state()).to.equal(2n);
    expect(await campaign.refundPoolSnapshot()).to.equal(1000n);
    expect(await campaign.fundingDeadline()).to.equal(BigInt(fundingDeadline));
  });

  it("releases cumulative allocation targets exactly and completes after all milestones", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB);
    await expect(campaign.connect(creator).withdrawPayout()).to.be.revertedWithCustomError(campaign, "InvalidCampaign");

    await submitVoteAndFinalize(campaign, creator, [[backerA, true], [backerB, true]]);
    expect(await campaign.releasedTotal()).to.equal(300n);
    expect(await campaign.payoutLiability()).to.equal(300n);
    expect(await ethers.provider.getBalance(await campaign.getAddress()) - await campaign.payoutLiability()).to.equal(700n);

    await submitVoteAndFinalize(campaign, creator, [[backerA, true], [backerB, true]]);
    expect(await campaign.releasedTotal()).to.equal(600n);
    expect(await ethers.provider.getBalance(await campaign.getAddress()) - await campaign.payoutLiability()).to.equal(400n);

    await submitVoteAndFinalize(campaign, creator, [[backerA, true], [backerB, true]]);
    expect(await campaign.state()).to.equal(3n);
    expect(await campaign.releasedTotal()).to.equal(1000n);
    await expect(campaign.connect(creator).withdrawPayout())
      .to.emit(campaign, "PayoutWithdrawn")
      .withArgs(creator.address, 1000n);
    expect(await campaign.payoutLiability()).to.equal(0n);
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(0n);
    await expect(campaign.connect(creator).withdrawPayout()).to.be.revertedWithCustomError(campaign, "InvalidCampaign");
  });

  it("refunds failed campaigns proportionally and prevents a second claim", async function () {
    const { campaign, backerA, backerB, fundingDeadline } = await deployCampaign(1000n, [10_000]);
    await campaign.connect(backerA).contribute({ value: 300n });
    await campaign.connect(backerB).contribute({ value: 500n });

    await network.provider.send("evm_setNextBlockTimestamp", [fundingDeadline]);
    await network.provider.send("evm_mine");
    await campaign.finalizeFundingFailure();
    expect(await campaign.refundPoolSnapshot()).to.equal(800n);

    await expect(campaign.connect(backerB).claimRefund()).to.emit(campaign, "RefundClaimed").withArgs(backerB.address, 500n);
    await expect(campaign.connect(backerA).claimRefund()).to.emit(campaign, "RefundClaimed").withArgs(backerA.address, 300n);
    await expect(campaign.connect(backerA).claimRefund()).to.be.revertedWithCustomError(campaign, "RefundAlreadyClaimed");
    expect(await campaign.totalRefunded()).to.equal(800n);
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(0n);
  });

  it("does not include unsolicited contract balance in contributor refund entitlements", async function () {
    const { campaign, backerA, backerB, fundingDeadline } = await deployCampaign(1000n, [10_000]);
    await campaign.connect(backerA).contribute({ value: 400n });
    await campaign.connect(backerB).contribute({ value: 500n });
    const address = await campaign.getAddress();
    const balance = await ethers.provider.getBalance(address);
    await network.provider.send("hardhat_setBalance", [address, ethers.toBeHex(balance + 100n)]);

    await network.provider.send("evm_setNextBlockTimestamp", [fundingDeadline]);
    await network.provider.send("evm_mine");
    await campaign.finalizeFundingFailure();
    expect(await campaign.refundPoolSnapshot()).to.equal(900n);

    await campaign.connect(backerA).claimRefund();
    await campaign.connect(backerB).claimRefund();
    expect(await campaign.totalRefunded()).to.equal(900n);
    expect(await ethers.provider.getBalance(address)).to.equal(100n);
  });

  it("refunds remaining escrow after expiry using a fixed pool and leaves only rounding dust", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB, 333n, 667n);
    await submitVoteAndFinalize(campaign, creator, [[backerA, true], [backerB, true]]);
    expect(await ethers.provider.getBalance(await campaign.getAddress()) - await campaign.payoutLiability()).to.equal(700n);

    const deadline = await campaign.submissionDeadline();
    await network.provider.send("evm_setNextBlockTimestamp", [Number(deadline)]);
    await network.provider.send("evm_mine");
    await campaign.expireMilestoneSubmission();
    expect(await campaign.refundPoolSnapshot()).to.equal(700n);

    await campaign.connect(backerB).claimRefund();
    await campaign.connect(backerA).claimRefund();
    expect(await campaign.totalRefunded()).to.equal(699n);
    expect(await campaign.payoutLiability()).to.equal(300n);
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(301n);
    await campaign.connect(creator).withdrawPayout();
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(1n);
  });

  it("does not allow anyone to finalize a vote before its deadline", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB);
    const evidence = "https://example.test/evidence";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);
    await campaign.connect(backerB).vote(true);
    await expect(campaign.finalizeMilestone()).to.be.revertedWithCustomError(campaign, "VotingOpen");
  });

  it("blocks reentrant creator withdrawals", async function () {
    const [backerA, backerB] = await ethers.getSigners();
    const factory = await ethers.deployContract("CampaignFactory");
    const receiver = await ethers.deployContract("ReentrantCreator");
    const block = await ethers.provider.getBlock("latest");
    const deadline = block.timestamp + 7 * 24 * 60 * 60;
    await receiver.createCampaign(await factory.getAddress(), "Reentrant", 1000n, deadline);
    const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
    await fundToGoal(campaign, backerA, backerB);
    const evidence = "https://example.test/reentrant-evidence";
    await receiver.submitMilestone(await campaign.getAddress(), evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);
    await campaign.connect(backerB).vote(true);
    await network.provider.send("evm_increaseTime", [VOTING_DURATION + 1]);
    await network.provider.send("evm_mine");
    await campaign.finalizeMilestone();
    await receiver.withdrawPayout();
    expect(await receiver.reentryBlocked()).to.equal(true);
    expect(await campaign.payoutLiability()).to.equal(0n);
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(0n);
  });
});
