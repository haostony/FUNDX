# FUNDX Milestone 4: Feature-Complete Design

## Final architecture

The CampaignFactory and per-campaign contracts remain the source of truth for campaign state and funds. The frontend reads financial state directly from the configured chain and signs writes through MetaMask. A Node.js indexer copies factory and campaign events into PostgreSQL for campaign search and recovery after a service restart. The API exposes indexed campaign discovery; it cannot modify chain state or custody keys.

The index is disposable and can be rebuilt from the deployment block. Event identity is `(chain_id, transaction_hash, log_index)`. A stored block cursor includes its hash; if the chain hash at that cursor changes, the indexer clears the derived records and replays from deployment. This full rescan is simple and safe for the local demo, but will be expensive for a large public chain.

## Trade-offs

- Direct contract reads keep financial state trustworthy, while a database improves search and event history. The trade-off is operating PostgreSQL and an indexer.
- Event replay and idempotent keys make restarts safe. Full reindex after a detected reorganization favors correctness over speed.
- Per-campaign escrow contracts isolate funds and state, at higher deployment gas than a shared escrow.
- The default demo uses Hardhat Local and throwaway accounts. Sepolia tooling exists, but public deployment and security audit remain outside this release.

## Test plan and integration

| ID | Component | Type | Description | Status |
|---|---|---|---|---|
| T1 | Contract rules | Unit | Funding, evidence, voter permissions, quorum, deadlines, payout/refund accounting and reentrancy. | Implemented |
| T2 | Campaign lifecycle | Integration | Deploys and executes a successful campaign from creation through payout on an in-process local EVM. | Implemented |
| T3 | Frontend logic | Unit | Search/filter behavior, campaign actions, wallet account and chain validation. | Implemented |
| T4 | Wallet UX | Browser integration | Uses an injected EIP-1193 test wallet to connect, submit an approved transaction, and verify wallet rejection handling. The actual MetaMask extension UI remains a manual check. | Automated mock-wallet flow; extension UI manual |
| T5 | Contract invariants | Property-style Hardhat | Exercises generated contribution sequences and asserts funding, escrow and accounting invariants. | Implemented |
| T6 | Frontend UI | Browser integration | Exercise campaign form validation and pending, success and failure transaction states in a browser. | Planned |
| T7 | PostgreSQL index | Integration | Verify duplicate event handling, block replacement, cursor persistence and restart recovery against PostgreSQL. | Implemented |

Run `npm run lint`, `npm run check`, `npm test`, `npm run test:integration`, `npm run test:frontend`, `npm run test:backend`, `npm run test:browser`, and `npm run build`. CI provisions PostgreSQL and Chromium and runs the automated checks. The actual MetaMask extension UI remains a human browser check because CI does not install or unlock a real user's wallet.

## Ten-minute demo outline

1. Start Hardhat, deploy the factory, start PostgreSQL, indexer, API, and frontend.
2. Create a campaign with the creator account; show it in the app and the indexed search.
3. Fund it from two backers, submit evidence, vote, finalize, and withdraw the approved payout.
4. Show a failed milestone/refund path and the event record in the index.
5. Explain chain authority versus the rebuildable database, plus the gas and reorg-replay trade-offs.
6. Close with automated CI coverage and the manual MetaMask browser checklist.

## Remaining release limits

No contract audit or public deployment is claimed. Evidence is a public URI plus a hash of that URI, not uploaded content. The indexer uses a full rescan on reorg and is intended for the course-scale demo, not high-volume production. Team members should run the demo and checks on a clean machine before submission.
