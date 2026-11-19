# FUNDX Test Plan and Verification

The full case-by-case plan, requirements links, preconditions, expected outcomes, execution status and risk are in [test-plan.md](test-plan.md). The feature coverage matrix is [feature-status.md](feature-status.md). This document summarizes test commands and distinguishes local results, required PostgreSQL integration, browser testing, and student verification.

## Commands

Run at the repository root:

```sh
npm ci
npm run lint
npm run check
npm test
npm run test:integration
npm run test:frontend
npm run test:backend
npm run test:browser
npm run build
```

## What the tests cover

- **Contract rules:** campaign input/deadline validation, goal cap, creator exclusion, frozen funding snapshot, evidence permissions and hash, milestone order, vote eligibility and duplicate prevention, vote deadlines, exact quorum boundary, insufficient quorum, strict-majority/tie rejection, payout accounting, failed funding, expired/rejected milestone refunds, one-time claims, fixed-pool partial refunds, rounding dust, unsolicited Ether isolation, and reentrant withdrawals.
- **Generated contribution sequences:** ten deterministic contribution distributions assert raised funds, escrow balance, goal cap, and funding snapshot. This is not exhaustive property fuzzing over arbitrary governance/refund action sequences.
- **Frontend logic:** search/filter, action availability by role and campaign state, wallet/network validation and account changes, error messages, proportional integer refund calculation, and index-chain/cursor freshness.
- **Backend store mock:** idempotent event insertion and reorg rewind behavior. This is unit/mock coverage, not PostgreSQL integration.
- **PostgreSQL integration:** requires `TEST_DATABASE_URL` and uses a real PostgreSQL database to check duplicate event delivery, block replacement, cursor persistence/restart, and transaction rollback when event persistence fails. The CI workflow starts an isolated PostgreSQL service, checks connectivity, and supplies this variable. The test fails rather than skips when the variable is missing.
- **Local-EVM integration:** Hardhat in-process smoke test deploys, funds, submits evidence, votes, finalizes, and withdraws. It does not involve a browser.
- **Browser-to-chain E2E:** Playwright launches Chromium, a separate local Hardhat RPC, and Vite on isolated ports. A simulated injected EIP-1193 provider (not MetaMask) forwards account and transaction RPC requests to unlocked local Hardhat accounts. It covers wallet rejection/approval, campaign creation, multiple backers, evidence, voting, full payout, a separate partial-refund campaign, account switches, and page reload.
- **Manual MetaMask:** not performed in this environment. Follow the checklist below with the actual MetaMask extension and only local throwaway accounts.

## Local results recorded in this work session

After the code changes described in [m3-feedback-resolution.md](m3-feedback-resolution.md):

- `npm run lint`: passed.
- `npm run check`: passed.
- `npm test`: 19 contract tests passed.
- `npm run test:frontend`: 8 frontend logic tests passed.
- `npm run test:browser`: full Chromium/local-chain UI lifecycle passed, including wallet rejection, pending/approved transaction, full three-milestone success, page reload, and the partial-refund campaign.
- `npm run test:integration`: one local-EVM smoke test passed.
- `npm run test:backend`: in-memory persistence test passed locally; the PostgreSQL test was not available locally because Docker/PostgreSQL and `TEST_DATABASE_URL` were absent. It fails rather than silently skipping without the URL. In [GitHub Actions run 6](https://github.com/haostony/FUNDX/actions/runs/41551576701), the database connection check and real-PostgreSQL regression both passed.
- `npm run build`: passed.

These are implementation-session results, supplemented by the hosted run below; they are not the team's independent verification. `npm ci` reported 72 dependency advisories (19 low, 31 moderate, 21 high, 1 critical) in the dependency tree. The contracts are not audited.

## CI

The [PR #1 GitHub Actions run](https://github.com/haostony/FUNDX/actions/runs/41551576701) completed successfully on commit `c358be6`. It passed locked dependency installation, lint, type/compile, contract tests, frontend logic tests, Chromium browser E2E, the explicit PostgreSQL connectivity check, the non-skippable PostgreSQL integration test, local-EVM smoke, and production build. Thus the real-PostgreSQL synchronization test passed on the hosted PostgreSQL service; it did not run against a local database. The browser run writes a screenshot/trace into ignored `test-results/`; CI uploads diagnostics on failure. The repository administrator still needs to verify branch protection and required checks.

## Required team checklist

- [ ] Compare the feature matrix to the accepted Milestone 1 scope and confirm every Must requirement.
- [ ] Fill the official group number, roster names, IDs, emails, and submission date from course records.
- [ ] Start the local Hardhat node and deploy the factory; add MetaMask network `http://127.0.0.1:8545`, chain ID `31337`, currency `ETH`.
- [ ] Import only the local Hardhat throwaway accounts into MetaMask. Use account 0 as creator and accounts 1 and 2 as backers; never use these keys on a public network.
- [ ] Open the UI, connect as creator, create a campaign, and verify the actual MetaMask transaction prompt, confirmation, and mined status.
- [ ] Switch to each backer account, contribute until the goal is exactly reached, and verify a further contribution and creator contribution are rejected.
- [ ] As creator, submit an HTTPS evidence URL; as backers, verify the displayed reference and URI hash, then approve using separate MetaMask accounts.
- [ ] Verify MetaMask network/account change handling, one deliberately rejected transaction, one confirmed transaction, and wallet reconnect after page reload.
- [ ] Complete the successful three-milestone path, finalize after each deadline, withdraw creator payouts, and compare the on-screen amount with wallet balance changes after accounting for gas.
- [ ] In a separate campaign, approve the first milestone, expire the next, withdraw any creator payout liability, and claim each backer's proportional refund; compare amounts and balances after gas.
- [ ] Verify the exact 50% quorum rule, strict yes majority, tie rejection, duplicate vote rejection, and deadline boundaries with the contract tests or local demo.
- [ ] Run the PostgreSQL test with an isolated `TEST_DATABASE_URL` and inspect actual CI logs; verify it executes (not skipped).
- [ ] Explain that local wallet balances change by transfer amounts plus gas.
- [ ] Never use local Hardhat private keys on a public network.

## Milestone 5 current results

The November 18 feature-completion changes and current verification supersede
historical test counts above: see [Milestone 5 verification](milestone-5.md#verification-recorded-november-18-2026).
New cases cover separate dashboards, participant notifications/read persistence,
1–8 milestone plans, authenticated file uploads and SHA-256 content verification.
The current backend suite includes the file-store HTTP test as well as existing
PostgreSQL integration. Browser coverage starts a real local API in addition to
Vite and Hardhat. Real MetaMask extension approval remains manual.


## Full-application integration coverage (November 19, 2026)

The previously missing live indexer/PostgreSQL/API/UI integration is covered by
`npm run test:application`. Nine scenarios exercise success, refunds, deadline
finalization, signature and file failures, service restart, canonical fallback,
reorganization replay and database transaction rollback. Run `npm run test:all`
for all existing suites plus these scenarios. See the
[full-application test plan](application-integration-tests.md) for exact assertions,
prerequisites, isolation, limitations and CI diagnostics.
