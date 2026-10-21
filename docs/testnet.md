# Sepolia Testnet Setup

The repository includes an optional Sepolia deployment path for application
testing. Ethereum.org currently recommends Sepolia for smart-contract and dApp
development. This is testnet tooling only; it does not make the contracts safe
for production. [Ethereum network guidance](https://ethereum.org/developers/docs/networks/)

## Configure a dedicated test wallet

1. Create a new wallet used only for Sepolia. Never reuse the Hardhat demo
   private keys or a wallet that holds real assets.
2. Obtain Sepolia faucet ETH for deployment gas.
3. Create an RPC endpoint and Etherscan API key.
4. Copy `contracts/.env.example` to `contracts/.env` and fill in
   `SEPOLIA_RPC_URL`, `DEPLOYER_PRIVATE_KEY`, and `ETHERSCAN_API_KEY`.
5. Copy the two values from `frontend/.env.sepolia.example` into
   `frontend/.env.local`.

`.env` files are ignored by git. Never commit private keys, provider URLs with
embedded credentials, or API keys.

## Deploy and run

From the repository root:

```sh
npm run deploy:sepolia
npm run dev
```

The deploy command only permits chain IDs 31337 and 11155111. On Sepolia, it
deploys the factory, writes the deployment address and ABIs to ignored files,
and verifies the factory source on Etherscan when an API key is configured.
Without an API key, it prints the manual verification command. The browser app
uses `VITE_CHAIN_ID=11155111`, loads that chain's deployment file, and prompts
MetaMask to switch to or add Sepolia.

Use the factory address shown in the app to inspect the deployment. Every
campaign is a separate escrow contract. Campaign descriptions, milestones,
contributions, votes, evidence links, and payout/refund state are public on
chain. Evidence content is not uploaded by FUNDX. Share links work for viewers
who have the same app deployment configuration and network.

This workflow has not been run against Sepolia from this repository. Contract
verification, browser wallet review, and an independent security review are
required before any production use.
