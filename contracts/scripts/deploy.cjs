const fs = require("node:fs/promises");
const path = require("node:path");
const { artifacts, ethers, run } = require("hardhat");

async function main() {
  const network = await ethers.provider.getNetwork();
  const allowedNetworks = new Map([[31337n, "Hardhat Local"], [11155111n, "Sepolia Testnet"]]);
  if (process.env.FUNDX_HOSTED === "1") allowedNetworks.set(31338n, "FUNDX Demo");
  const networkName = allowedNetworks.get(network.chainId);
  if (!networkName) {
    throw new Error(`Refusing deployment on unapproved chain ${network.chainId}; supported chains are local Hardhat and Sepolia testnet`);
  }
  if (network.chainId === 11155111n && (!process.env.SEPOLIA_RPC_URL || !process.env.DEPLOYER_PRIVATE_KEY)) {
    throw new Error("Set SEPOLIA_RPC_URL and DEPLOYER_PRIVATE_KEY in contracts/.env before deploying to Sepolia.");
  }

  const factory = await ethers.deployContract("CampaignFactory");
  const deploymentReceipt = await factory.deploymentTransaction().wait();
  if (!deploymentReceipt) throw new Error("Factory deployment was not mined.");
  const factoryAddress = await factory.getAddress();
  const frontendRoot = process.env.FUNDX_PUBLIC_DIR || path.resolve(__dirname, "../../frontend/public");
  const outputPath = path.join(frontendRoot, `deployments/${network.chainId}.json`);
  const factoryArtifact = await artifacts.readArtifact("CampaignFactory");
  const campaignArtifact = await artifacts.readArtifact("Campaign");

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.mkdir(path.join(frontendRoot, "contracts"), { recursive: true });
  await fs.writeFile(
    outputPath,
    `${JSON.stringify({ chainId: network.chainId.toString(), factoryAddress, networkName, deploymentBlock: deploymentReceipt.blockNumber }, null, 2)}\n`,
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
  if (network.chainId === 11155111n) {
    if (process.env.ETHERSCAN_API_KEY) {
      await run("verify:verify", { address: factoryAddress, constructorArguments: [] });
      console.log("CampaignFactory source verified on Etherscan.");
    } else {
      console.log(`Verify the factory source with: npx hardhat verify --network sepolia ${factoryAddress}`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
