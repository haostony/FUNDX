const { ethers, network } = require("hardhat");

async function main() {
  if ((await ethers.provider.getNetwork()).chainId !== 31337n) {
    throw new Error("Time advancement is only allowed on the local Hardhat chain");
  }
  await network.provider.send("evm_increaseTime", [30 * 24 * 60 * 60 + 1]);
  await network.provider.send("evm_mine");
  console.log("Advanced local time beyond the 30-day milestone submission period.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});