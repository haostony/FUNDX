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

async function submitAndCastVotes(campaign, creator, voters, supports = true) {
  const evidence = `ipfs://milestone-${await campaign.currentMilestoneIndex()}`;
  const evidenceHash = ethers.keccak256(ethers.toUtf8Bytes(evidence));
  await campaign.connect(creator).submitMilestone(evidence, evidenceHash);
  for (const [voter, support] of voters) {
    await campaign.connect(voter).vote(support ?? supports);
  }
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

  it("rejects creator, ineligible, and duplicate votes and auto-finalizes an all-backer rejection", async function () {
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
    await expect(campaign.connect(backerB).vote(false))
      .to.emit(campaign, "MilestoneFinalized")
      .withArgs(0n, false, true, 400n, 600n);

    const milestone = await campaign.getMilestone(0);
    expect(milestone.evidenceURI).to.equal(evidence);
    expect(milestone.evidenceHash).to.equal(evidenceHash);
    expect(milestone.status).to.equal(3n);
    expect(await campaign.state()).to.equal(2n);
    const changedEvidence = "https://example.test/changed";
    await expect(campaign.connect(creator).submitMilestone(changedEvidence, ethers.keccak256(ethers.toUtf8Bytes(changedEvidence))))
      .to.be.revertedWithCustomError(campaign, "WrongState");
  });

  it("automatically approves and releases when all snapshot voting weight votes before the deadline", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB);
    const evidence = "https://example.test/early-complete-vote";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    const milestone = await campaign.getMilestone(0);

    await campaign.connect(backerA).vote(true);
    await expect(campaign.connect(backerB).vote(true))
      .to.emit(campaign, "VoteCast")
      .and.to.emit(campaign, "MilestoneFinalized")
      .withArgs(0n, true, true, 1000n, 0n);

    const latestBlock = await ethers.provider.getBlock("latest");
    const finalizedMilestone = await campaign.getMilestone(0);
    expect(latestBlock.timestamp).to.be.lessThan(Number(milestone.votingEndsAt));
    expect(finalizedMilestone.status).to.equal(2n);
    expect(await campaign.currentMilestoneIndex()).to.equal(1n);
    expect(await campaign.withdrawablePayout(creator.address)).to.equal(300n);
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

  it("automatically rejects a 50/50 tie once all snapshot voting weight has voted", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB, 500n, 500n);
    const evidence = "https://example.test/evidence";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);
    await expect(campaign.connect(backerB).vote(false))
      .to.emit(campaign, "VoteCast")
      .and.to.emit(campaign, "MilestoneFinalized")
      .withArgs(0n, false, true, 500n, 500n);
    expect(await campaign.state()).to.equal(2n);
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

    await submitAndCastVotes(campaign, creator, [[backerA, true], [backerB, true]]);
    expect(await campaign.releasedTotal()).to.equal(300n);
    expect(await campaign.payoutLiability()).to.equal(300n);
    expect(await ethers.provider.getBalance(await campaign.getAddress()) - await campaign.payoutLiability()).to.equal(700n);

    await submitAndCastVotes(campaign, creator, [[backerA, true], [backerB, true]]);
    expect(await campaign.releasedTotal()).to.equal(600n);
    expect(await ethers.provider.getBalance(await campaign.getAddress()) - await campaign.payoutLiability()).to.equal(400n);

    await submitAndCastVotes(campaign, creator, [[backerA, true], [backerB, true]]);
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
    await submitAndCastVotes(campaign, creator, [[backerA, true], [backerB, true]]);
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

  it("does not allow anyone to finalize while voting is incomplete and before its deadline", async function () {
    const { campaign, creator, backerA, backerB } = await deployCampaign();
    await fundToGoal(campaign, backerA, backerB);
    const evidence = "https://example.test/evidence";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);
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
    await receiver.withdrawPayout();
    expect(await receiver.reentryBlocked()).to.equal(true);
    expect(await campaign.payoutLiability()).to.equal(0n);
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(0n);
  });
});

describe("Milestone 5 file evidence and milestone count", function () {
  it("commits the SHA-256 file digest, validates the content address, and freezes the evidence", async function () {
    const { campaign, creator, backerA, backerB, outsider } = await deployCampaign(1000n, [10_000]);
    await fundToGoal(campaign, backerA, backerB);
    const bytes = ethers.toUtf8Bytes("Signed deliverable file bytes");
    const hash = ethers.sha256(bytes);
    const uri = `/api/evidence/${hash.slice(2)}`;
    await expect(campaign.connect(outsider).submitMilestoneFile(uri, hash)).to.be.revertedWithCustomError(campaign,"Unauthorized");
    await expect(campaign.connect(creator).submitMilestoneFile("https://example.test/wrong", hash)).to.be.revertedWithCustomError(campaign,"InvalidEvidence");
    await expect(campaign.connect(creator).submitMilestoneFile(`/api/evidence/${"0".repeat(64)}`, ethers.ZeroHash)).to.be.revertedWithCustomError(campaign,"InvalidEvidence");
    await campaign.connect(creator).submitMilestoneFile(uri, hash);
    const milestone=await campaign.getMilestone(0);
    expect(milestone.evidenceIsFile).to.equal(true);
    expect(milestone.evidenceURI).to.equal(uri);
    expect(milestone.evidenceHash).to.equal(hash);
    expect(milestone.evidenceHash).not.to.equal(ethers.keccak256(ethers.toUtf8Bytes(uri)));
    await expect(campaign.connect(creator).submitMilestoneFile(uri, hash)).to.be.revertedWithCustomError(campaign,"WrongState");
    await campaign.connect(backerA).vote(true);
    await campaign.connect(backerB).vote(true);
    expect(await campaign.state()).to.equal(3n);
  });

  it("accepts every supported plan size and rejects zero or nine milestones", async function () {
    const factory=await ethers.deployContract("CampaignFactory");
    const block=await ethers.provider.getBlock("latest");
    const deadline=block.timestamp+7*24*60*60;
    for (let count=1;count<=8;count++) {
      const descriptions=Array.from({length:count},(_,i)=>`Deliverable ${i+1}`);
      const allocations=Array.from({length:count},(_,i)=>Math.floor(10000/count)+(i<10000%count?1:0));
      await factory.createCampaign(`Plan ${count}`,1000n,deadline,descriptions,allocations);
      const campaign=await ethers.getContractAt("Campaign",await factory.campaignAt(count-1));
      expect(await campaign.milestoneCount()).to.equal(BigInt(count));
    }
    await expect(factory.createCampaign("None",1000n,deadline,[],[])).to.be.revertedWithCustomError(factory,"InvalidMilestones");
    await expect(factory.createCampaign("Nine",1000n,deadline,Array(9).fill("Work"),[2000,...Array(8).fill(1000)])).to.be.revertedWithCustomError(factory,"InvalidMilestones");
  });
});
