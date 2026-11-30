require("@nomicfoundation/hardhat-toolbox");
const fs = require("node:fs");
const path = require("node:path");

const contractsEnv = path.join(__dirname, ".env");
if (fs.existsSync(contractsEnv)) process.loadEnvFile(contractsEnv);

module.exports = {
  solidity: "0.8.28",
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY || "",
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  networks: {
    ...(process.env.FUNDX_HOSTED === "1" ? {
      hardhat: {
        chainId: 31338,
        accounts: [
          { privateKey: process.env.FUNDX_DEPLOYER_KEY, balance: "1000000000000000000000" },
          // Cover 300 claims of 10 ETH each and leave a reserve for gas.
          { privateKey: process.env.FUNDX_FAUCET_KEY, balance: "3100000000000000000000" },
        ],
      },
      hosted: {
        url: process.env.RPC_URL,
        chainId: 31338,
        accounts: [process.env.FUNDX_DEPLOYER_KEY],
      },
    } : {}),
    localhost: {
      url: process.env.LOCAL_RPC_URL || "http://127.0.0.1:8545",
      chainId: 31337,
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",
      chainId: 11155111,
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
  },
};
