# FUNDX Local MVP Demo

## Prerequisites

- Node.js 22+ and npm.
- MetaMask or another EIP-1193 wallet in a browser.
- Five terminals in the repository root and Docker Compose.

Install dependencies once:

```sh
npm ci
```

## Start and Deploy

In terminal 1:

```sh
npm run chain
```

Hardhat prints 20 well-known accounts with 10,000 test ETH each. These private keys are public and unsafe on every public network. Use them only with the local Hardhat chain.

In terminal 2:

```sh
npm run deploy:local
```

This deploys the factory only to chain 31337 and writes its address and compiled ABIs into ignored files under `frontend/public/`.

In terminal 3:

```sh
npm run dev
```

Start the PostgreSQL service and indexer in terminal 4:

```sh
docker compose up -d postgres
npm run indexer
```

Start the campaign search API in terminal 5:

```sh
npm run api
```

Open `http://localhost:5173`. In the wallet, add Hardhat Local with RPC `http://127.0.0.1:8545`, chain ID `31337`, and currency symbol `ETH`. Import local account 0 as creator and accounts 1 and 2 as backers.

The PostgreSQL index is derived from contract events. Wait for the indexer to catch up before using search. The frontend falls back to chain-loaded search if the API is unavailable. The chain remains the source of truth for transaction eligibility and balances.

## Core Flow

1. Connect account 0 and create a 1 ETH campaign with a short public project description, the default three allocations (40%, 30%, 30%), and 7-day funding period. The description is permanently stored on-chain.
2. Connect account 1 and contribute `0.4 ETH`; connect account 2 and contribute `0.6 ETH`. The campaign becomes Active at the exact goal.
3. Reconnect account 0, submit a milestone with an HTTPS evidence URL, and confirm the displayed URI/hash.
4. Reconnect accounts 1 and 2 and each approve once. The creator cannot vote.
5. Advance local time beyond the voting window:

   ```sh
   npm run demo:advance-vote
   ```

6. Refresh, then finalize the vote from any connected account. Reconnect the creator and withdraw the approved allocation. For the first default milestone, that is `0.4 ETH`.
7. To demonstrate recovery after a stalled next milestone, advance local time:

   ```sh
   npm run demo:expire-milestone
   ```

8. Refresh and enable refunds. The two backers can claim `0.24 ETH` and `0.36 ETH` from the remaining `0.6 ETH`; earlier released funds are not refunded.

The time commands alter only the local Hardhat chain and require a transaction for expiry/finalization. The UI waits for confirmation and then refreshes state from one block snapshot.

## Reset

Stop the chain with Ctrl+C, then start it again with `npm run chain`. The new chain has no deployments or campaigns. In another terminal, rerun `npm run deploy:local`; refresh the browser. The previous generated address and ABI files are overwritten.

## Troubleshooting

- **Local chain unavailable:** confirm terminal 1 is listening at port 8545.
- **Deployment files missing:** run `npm run deploy:local` after starting the chain.
- **Wrong network:** switch the wallet to chain 31337 and reconnect.
- **Transaction fails for insufficient funds:** use one of the local accounts printed by Hardhat.
- **Vote/finalize remains unavailable:** refresh after mining; use `npm run demo:advance-vote` only on the local chain.

No public testnet is configured or deployed. Selecting a testnet and deployment process is deferred to a team decision for Milestone 4; do not send funds or deploy publicly as part of this demo.
