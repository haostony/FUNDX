# FUNDX Local Demo

This walkthrough runs on a local Hardhat chain with test ETH. Do not import Hardhat demo keys into a public network or use real funds.

## Requirements and installation

- Node.js 22+ and npm.
- Docker Desktop with Docker Compose if demonstrating PostgreSQL search/activity.
- MetaMask (or another EIP-1193 wallet) for the manual wallet demo.
- Six terminals in the project root for the full stack.

Install dependencies once:

```sh
npm ci
```

Optional local settings are in `backend/.env.example` and `frontend/.env.example`. Copy them to `backend/.env` and `frontend/.env.local` only if you need to override defaults. For the development-only voting time control, explicitly configure the loopback RPC by copying `frontend/.env.example` to `frontend/.env.local` with `VITE_CHAIN_ID=31337` and `VITE_RPC_URL=http://127.0.0.1:8545`, then restart Vite. Do not commit environment files or secrets. The backend loads `backend/.env`; Vite loads `frontend/.env.local`.

## Start the full stack

**Terminal 1 — local chain**

```sh
npm run chain
```

Hardhat prints 20 public, throwaway accounts with 10,000 test ETH. The first three are the creator/backer fixtures below. Their keys are unsafe on every public chain.

**Terminal 2 — deploy contracts**

```sh
npm run deploy:local
```

This deploys the factory to chain `31337` and writes the local deployment address and compiled ABIs for the frontend.

**Terminal 3 — PostgreSQL**

```sh
docker compose up -d postgres
```

The compose service creates a local `fundx` database. It is not intended for public or production use.

**Terminal 4 — event indexer**

```sh
npm run indexer
```

The indexer starts from the recorded deployment block, persists events and a block/hash cursor, and polls for new blocks. Leave this terminal running.

**Terminal 5 — read API**

```sh
npm run api
```

The API is read-only. Health check: [http://localhost:3000/health](http://localhost:3000/health).

**Terminal 6 — dashboard**

```sh
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). To use separate browser sessions for creator and backers, open the second dashboard with:

```sh
npm run dev --prefix frontend -- --host 0.0.0.0 --port 5174 --strictPort
```

Use separate browser profiles or wallets; both dashboards connect to the same local chain.

## Wallet setup

Add a custom wallet network:

- Network: `Hardhat Local`
- RPC: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency: `ETH`

Import account 0 as creator and accounts 1 and 2 as backers using the private keys printed by the local node. Use only these public throwaway keys on this local chain.

## Successful campaign: all milestones pass

1. Connect account 0, create `FUNDX Success Demo` with goal `1 ETH`, three milestones, and the default allocations `40% / 30% / 30%`. The creator may edit those three percentages before creation if they remain positive and total 100%; the terms cannot be edited after deployment.
   - **Expected:** state `Funding`; raised `0 / 1 ETH`; no escrow contributions yet.
2. Switch to account 1 and contribute `0.4 ETH`. Switch to account 2 and contribute `0.6 ETH`.
   - **Expected:** state changes to `Active` immediately at exactly `1 ETH`; raised `1 / 1 ETH`; voting snapshot `1 ETH`; further contributions are disabled/rejected.
3. Switch to the creator and submit an HTTP(S) evidence URL for milestone 1.
   - **Expected:** the milestone enters `Voting`; the UI shows the URL reference and its URI hash. This is not a file upload, and the hash does not verify the remote content.
4. Switch to each backer and approve once.
   - **Expected:** each vote is weighted by the original `0.4 / 0.6 ETH` contribution. Turnout is `1 / 1 ETH`, quorum is met, and yes weight is `1 ETH`.
5. In the milestone's **Local development time control** panel, check the displayed current blockchain time and voting deadline, then choose **Advance past voting deadline**. If the deadline is already passed, refresh the campaign and use its separate **Finalize** button instead.
   - **Important:** this control advances time for the entire local Hardhat chain; it cannot be reversed except by resetting the chain. It does not cast votes or finalize/approve the milestone.
6. Submit the separate **Finalize** transaction from any connected account. The contract still applies its normal quorum and strict-majority rules.
   - **Expected:** milestone 1 is approved; a `0.4 ETH` creator payout liability is recorded; `0.6 ETH` remains in escrow.
7. Connect the creator and withdraw.
   - **Expected transfer:** creator receives `0.4 ETH` before gas; remaining escrow `0.6 ETH`.
8. Repeat evidence submission, two backer votes, time advancement, separate finalization, and creator withdrawal for milestones 2 and 3.
   - **Expected transfers:** milestone 2 pays `0.3 ETH` (cumulative released `0.7 ETH`, escrow `0.3 ETH`); milestone 3 pays `0.3 ETH` (cumulative released `1 ETH`, escrow `0 ETH`). Campaign status becomes `Completed`.

## Partial completion followed by a stalled milestone and refunds

Start a fresh local campaign named `FUNDX Partial Refund Demo`, with a `1 ETH` goal and allocations `40% / 30% / 30%`.

1. Fund it with account 1 contributing `0.4 ETH` and account 2 contributing `0.6 ETH`.
   - **Expected:** state `Active`, raised `1 ETH`, snapshot `1 ETH`.
2. Submit evidence and have both backers approve milestone 1; use the local development time control, then separately finalize.
   - **Expected:** approved payout `0.4 ETH`; remaining refundable escrow basis `0.6 ETH`. Connect the creator and withdraw `0.4 ETH` before proceeding.
3. Do not submit evidence for milestone 2. Advance local time beyond the 30-day submission deadline:

   ```sh
   npm run demo:expire-milestone
   ```

   Refresh the page and submit the `Enable refunds (milestone expired)` transaction.
   - **Expected:** campaign state `Refundable`; refund pool `0.6 ETH`; milestone 1's `0.4 ETH` release is excluded and cannot be recovered.
4. Connect backer account 1 and claim the UI-displayed `0.24 ETH` refund. Connect account 2 and claim `0.36 ETH`.
   - **Expected transfers:** account 1 receives `0.24 ETH` before gas; account 2 receives `0.36 ETH` before gas; total refunded `0.6 ETH`; remaining refundable escrow is `0 ETH`. Claims use one fixed snapshot, so claim order does not change the amounts.
   - The backers' net loss before gas is their share of the already released `0.4 ETH` (account 1: `0.16 ETH`; account 2: `0.24 ETH`).

Amounts above are campaign transfers, not exact native-wallet balance deltas. Wallet balance deltas also include transaction gas.

## Rejected vote followed by refunds

For a faster refund-path demo, start a separate campaign, fund it to goal, and submit evidence for its first milestone. Cast a tied vote or leave turnout below 50%, then use the milestone's **Local development time control** to advance past the displayed vote deadline. Click the separate **Finalize** button. The unchanged contract rules should reject the vote, record no payout, and set the campaign to `Refundable`; backers can then claim the displayed proportional refunds. Advancing time alone never rejects or refunds a campaign.

## Governance details shown in the UI

- Funding closes when the exact goal is reached; overfunding is rejected.
- Voting lasts 72 hours after evidence submission. Each original backer contribution is that backer's fixed voting weight; the creator cannot vote.
- Quorum is at least 50% of the funding snapshot. Approval requires yes weight strictly greater than half of votes cast; a tie fails.
- A vote, payout, funding-failure finalization, expiry, or refund requires an on-chain transaction. A deadline alone does not run code.
- The evidence URL and hash are public. The URL's contents are not uploaded or independently verified. The development time control is visible only in Vite development mode with chain 31337 and an explicitly configured loopback `VITE_RPC_URL`; it sends Hardhat time methods directly to that RPC, not through MetaMask. Production builds and public networks do not expose the control.

## Verification commands

```sh
npm run lint
npm run check
npm test
npm run test:integration
npm run test:frontend
npm run test:backend
npm run test:browser
npm run build
```

`npm run test:backend` requires `TEST_DATABASE_URL` for its actual PostgreSQL integration test and fails if it is missing. `npm run test:browser` uses Playwright Chromium and a simulated injected EIP-1193 provider forwarding requests to an isolated local chain; it does not automate MetaMask's extension interface.

## Reset

Stop the chain with Ctrl+C and restart `npm run chain`. This resets the local blockchain clock, campaigns, and account balances; it is the only way to undo a time advance. Redeploy with `npm run deploy:local`, then refresh the dashboard. To discard the local PostgreSQL demo data as well, stop the stack with `docker compose down -v`; this deletes the local Docker volume.

## Troubleshooting

- Chain unavailable: check terminal 1 and port 8545.
- Missing deployment/ABI files: start the chain, then rerun `npm run deploy:local`.
- Wrong network or wallet account: select chain 31337 and reconnect; creator and backers need separate accounts.
- Search index behind: keep the indexer running; the UI marks lag and falls back to on-chain-loaded results.
- PostgreSQL/API unavailable: check `docker compose ps`, terminal 5, and `/health`; campaign transactions still use canonical contract state.
- Finalize action unavailable: check the milestone's displayed voting deadline and blockchain time, use the development-only local time control if configured, then refresh. Never attempt time advancement on a public network.

No public deployment is part of this demo. Optional Sepolia tooling and its requirements are in [testnet.md](testnet.md).
