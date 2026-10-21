const fs = require("node:fs/promises");
const path = require("node:path");
const { artifacts, ethers } = require("hardhat");

async function main() {
  const network = await ethers.provider.getNetwork();
  if (network.chainId !== 31337n) {
    throw new Error(`Refusing deployment on chain ${network.chainId}; local chain 31337 is required`);
  }

  const factory = await ethers.deployContract("CampaignFactory");
  await factory.waitForDeployment();
  const factoryAddress = await factory.getAddress();
  const frontendRoot = path.resolve(__dirname, "../../frontend/public");
  const outputPath = path.join(frontendRoot, "deployments/31337.json");
  const factoryArtifact = await artifacts.readArtifact("CampaignFactory");
  const campaignArtifact = await artifacts.readArtifact("Campaign");

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.mkdir(path.join(frontendRoot, "contracts"), { recursive: true });
  await fs.writeFile(
    outputPath,
    `${JSON.stringify({ chainId: "31337", factoryAddress, networkName: "Hardhat Local" }, null, 2)}\n`,
  );
  await fs.writeFile(
    path.join(frontendRoot, "contracts/factory-abi.json"),
    `${JSON.stringify(factoryArtifact.abi)}\n`,
  );
  await fs.writeFile(
    path.join(frontendRoot, "contracts/campaign-abi.json"),
    `${JSON.stringify(campaignArtifact.abi)}\n`,
  );

  console.log(`CampaignFactory deployed at ${factoryAddress}`);
  console.log(`Frontend deployment config written to ${outputPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});