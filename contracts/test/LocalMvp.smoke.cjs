const { expect } = require("chai");
const { ethers, network } = require("hardhat");

describe("end-to-end local chain workflow", function () {
  it("creates, funds, votes, finalizes, and withdraws a campaign", async function () {
    const [creator, backerA, backerB] = await ethers.getSigners();
    const factory = await ethers.deployContract("CampaignFactory");
    const latestBlock = await ethers.provider.getBlock("latest");
    const deadline = latestBlock.timestamp + 7 * 24 * 60 * 60;

    await factory.createCampaignWithDescription("Local MVP", "A local workflow smoke test.", 1000n, deadline, ["Deliver the prototype"], [10_000]);
    const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
    expect(await campaign.description()).to.equal("A local workflow smoke test.");
    await campaign.connect(backerA).contribute({ value: 400n });
    await campaign.connect(backerB).contribute({ value: 600n });

    const evidence = "https://example.test/mvp-evidence";
    await campaign.connect(creator).submitMilestone(evidence, ethers.keccak256(ethers.toUtf8Bytes(evidence)));
    await campaign.connect(backerA).vote(true);
    await campaign.connect(backerB).vote(true);
    await network.provider.send("evm_increaseTime", [72 * 60 * 60 + 1]);
    await network.provider.send("evm_mine");
    await campaign.finalizeMilestone();

    expect(await campaign.state()).to.equal(3n);
    expect(await campaign.releasedTotal()).to.equal(1000n);
    expect(await campaign.withdrawablePayout(creator.address)).to.equal(1000n);
    await campaign.connect(creator).withdrawPayout();
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(0n);
  });
});
