# Sepolia Testnet Deployment and Setup

FUNDX's `CampaignFactory` has been deployed to Sepolia (chain ID `11155111`) at
[`0xDD1fD4902a55B9DD28C7Fb57d300571A30d9756d`](https://sepolia.etherscan.io/address/0xDD1fD4902a55B9DD28C7Fb57d300571A30d9756d).
The deployment block is `12165604`. Sepolia is an Ethereum testnet for
application development; this deployment is not production-ready.
[Ethereum network guidance](https://ethereum.org/developers/docs/networks/)

The frontend deployment config and ABIs are generated locally and Git-ignored.
A fresh clone therefore needs those non-secret files shared separately to use
this exact factory; otherwise, a teammate can deploy a new factory. The
frontend can run locally against Sepolia; a public website URL requires
hosting the frontend separately.

## Run the existing deployment

1. Copy `frontend/.env.sepolia.example` to `frontend/.env.local`.
2. Set `VITE_RPC_URL` to an Ethereum Sepolia HTTPS endpoint. The endpoint must
   return chain ID `11155111` (an Ethereum Mainnet endpoint returns `1`).
3. From the repository root, run:

   ```sh
   npm run dev
   ```

4. Open the local Vite URL, connect MetaMask, and select Sepolia. Each account
   making a transaction needs Sepolia test ETH. No deployer private key is
   needed to use the existing deployment.

## Configure a dedicated test wallet

1. Create a new wallet used only for Sepolia. Never reuse the Hardhat demo
   private keys or a wallet that holds real assets.
2. Obtain Sepolia faucet ETH for deployment gas.
3. Create a Sepolia RPC endpoint. An Etherscan API key is optional.
4. Copy `contracts/.env.example` to `contracts/.env` and fill in
   `SEPOLIA_RPC_URL` and `DEPLOYER_PRIVATE_KEY`; set `ETHERSCAN_API_KEY` only
   if you want the script to attempt automatic source verification.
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
deploys a new factory and writes the address and ABIs to the frontend. If an
Etherscan API key is configured, it attempts source verification; otherwise it
prints the manual verification command. Use `npm run deploy:sepolia` only when
you intend to create another factory. The browser app uses
`VITE_CHAIN_ID=11155111` and loads the generated Sepolia deployment config.

Use the factory address shown in the app to inspect the deployment. Every
campaign is a separate escrow contract. Campaign descriptions, milestones,
contributions, votes, evidence links, and payout/refund state are public on
chain. Evidence content is not uploaded by FUNDX. Share links work for viewers
who have the same app deployment configuration and network.

The deployment was confirmed by the successful Hardhat output on November 18,
2026. Source verification on Etherscan and a manual real-MetaMask browser
walkthrough remain outstanding. The contracts have not had an independent
security audit and must not be used with real funds.


## Milestone 5 contract compatibility

The Sepolia address above was deployed before the Milestone 5 file-evidence
extension. It does not acquire new methods when repository code changes. To
use `submitMilestoneFile` and the expanded `Milestone` result, deploy the updated
factory, create new campaigns, and use matching generated deployment/ABI files.
Do not pair newly generated ABIs with the older campaign contracts. The Milestone
5 file-evidence implementation was verified locally; no updated public deployment
was performed as part of that work. See [the migration guide](milestone-5.md).
