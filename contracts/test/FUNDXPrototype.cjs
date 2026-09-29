const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("FUNDXPrototype", function () {
  async function deployPrototype() {
    const [creator] = await ethers.getSigners();
    const prototype = await ethers.deployContract("FUNDXPrototype");
    return { prototype, creator };
  }

  it("records a campaign proposal and emits its public details", async function () {
    const { prototype, creator } = await deployPrototype();
    const latestBlock = await ethers.provider.getBlock("latest");
    const deadline = latestBlock.timestamp + 3600;

    await expect(prototype.createCampaign("Solar co-op", 1000n, deadline))
      .to.emit(prototype, "CampaignProposed")
      .withArgs(0n, creator.address, "Solar co-op", 1000n, deadline);

    const campaign = await prototype.getCampaign(0);
    expect(campaign.creator).to.equal(creator.address);
    expect(campaign.title).to.equal("Solar co-op");
    expect(await prototype.campaignCount()).to.equal(1n);
  });

  it("rejects invalid campaign proposals", async function () {
    const { prototype } = await deployPrototype();
    const latestBlock = await ethers.provider.getBlock("latest");
    const deadline = latestBlock.timestamp + 3600;

    await expect(prototype.createCampaign("", 1000n, deadline)).to.be.revertedWith("Title required");
    await expect(prototype.createCampaign("Project", 0n, deadline)).to.be.revertedWith("Goal must be positive");
    await expect(prototype.createCampaign("Project", 1000n, latestBlock.timestamp)).to.be.revertedWith("Deadline must be in the future");
    await expect(prototype.getCampaign(0)).to.be.revertedWith("Campaign does not exist");
  });
});