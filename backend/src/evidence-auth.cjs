const fs = require("node:fs/promises");
const path = require("node:path");
const { Contract, JsonRpcProvider } = require("ethers");

function chainUploadAuthorizer() {
  const chainId = BigInt(process.env.CHAIN_ID || "31337");
  const provider = new JsonRpcProvider(process.env.RPC_URL || "http://127.0.0.1:8545");
  return async (info, account) => {
    if (BigInt(info.chainId) !== chainId || (await provider.getNetwork()).chainId !== chainId) return false;
    const file = process.env.DEPLOYMENT_FILE || path.resolve(__dirname, "../../frontend/public/deployments", `${chainId}.json`);
    const deployment = JSON.parse(await fs.readFile(file, "utf8"));
    if (deployment.factoryAddress.toLowerCase() !== info.factory.toLowerCase()) return false;
    const factory = new Contract(deployment.factoryAddress, [
      "function campaignCount() view returns(uint256)", "function campaignAt(uint256) view returns(address)",
    ], provider);
    const blockTag = await provider.getBlockNumber();
    const count = Number(await factory.campaignCount({ blockTag }));
    let found = false;
    for (let i = 0; i < count; i++) {
      if ((await factory.campaignAt(i, { blockTag })).toLowerCase() === info.campaign.toLowerCase()) { found = true; break; }
    }
    if (!found) return false;
    const campaign = new Contract(info.campaign, [
      "function creator() view returns(address)", "function state() view returns(uint8)",
      "function currentMilestoneIndex() view returns(uint256)", "function submissionDeadline() view returns(uint64)",
      "function getMilestone(uint256) view returns(tuple(string description,uint16 allocationBps,string evidenceURI,bytes32 evidenceHash,uint64 votingEndsAt,uint256 yesWeight,uint256 noWeight,uint8 status,bool evidenceIsFile))",
    ], provider);
    const [creator, state, index, deadline, block] = await Promise.all([
      campaign.creator({ blockTag }), campaign.state({ blockTag }), campaign.currentMilestoneIndex({ blockTag }),
      campaign.submissionDeadline({ blockTag }), provider.getBlock(blockTag),
    ]);
    if (creator.toLowerCase() !== account.toLowerCase() || state !== 1n || Number(index) !== info.milestone
      || !block || block.timestamp >= Number(deadline)) return false;
    const milestone = await campaign.getMilestone(info.milestone, { blockTag });
    return milestone.status === 0n;
  };
}
module.exports = { chainUploadAuthorizer };
