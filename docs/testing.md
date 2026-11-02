# FUNDX MVP Testing

## Automated Commands

Run from the repository root:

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

The GitHub Actions workflow in this feature branch is configured to run the same checks on pushes and pull requests to `main`; this branch has not been pushed, so no GitHub Actions run for these changes is recorded yet. The integration smoke test deploys to Hardhat's local in-process EVM, creates a campaign, funds it, submits evidence, votes, finalizes, and withdraws the payout. It does not connect to a public chain or require secrets.

## Current Contract Coverage

The Hardhat suite covers:

- Factory creation, isolated campaign addresses, and invalid allocations.
- The 1-90 day funding deadline boundary, goal cap, creator exclusion, and funding snapshot.
- Creator-only milestone submission, evidence validation/freeze, and ordered milestones.
- Eligible voters, creator/ineligible rejection, immutable duplicate-vote rejection, and voting deadlines.
- Quorum and strict approval boundaries, including insufficient quorum and ties.
- Cumulative payout accounting, withdrawal liability, and remaining escrow after partial release.
- Funding failure refunds, expired milestone refunds, one-time claims, and fixed-pool proportional rounding.
- Reentrant payout recipient protection.

## Verification Recorded

Executed locally during implementation on October 19, 2026, after a successful `npm ci`:

- `npm run lint`: passed.
- `npm run check`: passed frontend TypeScript and Hardhat compilation.
- `npm test`: 13 passing contract tests.
- `npm run test:integration`: 1 passing local-EVM workflow smoke test.
- `npm run build`: passed frontend production build and contract compilation.
- Browser/local-RPC manual smoke: created a campaign, made two local-account contributions totaling 1 ETH, submitted milestone evidence, cast two votes, advanced local time, finalized, withdrew 0.4 ETH, expired the next milestone, and claimed proportional 0.24/0.36 ETH refunds. Confirmed final remaining escrow was 0. The browser test adapter forwarded actual JSON-RPC transactions to unlocked Hardhat accounts; it was not a MetaMask UI test.
- `npm audit` during clean install reported 58 dependency advisories (19 low, 13 moderate, 25 high, 1 critical), primarily in the existing Hardhat/toolbox development tree. No major framework migration was applied; review before any non-local use.

These are implementation-session checks, not the students' independent verification. The team must rerun the commands and personally verify the scenarios below.

## Product-readiness change verification

On October 21, 2026, the updated code passed `npm run lint`, `npm run check`,
`npm test` (14 passing), `npm run test:integration` (1 passing),
`npm run test:frontend` (6 passing), and `npm run build`. The Sepolia deployment
path was not run because it requires a configured RPC endpoint, a dedicated
testnet deployer key, and an Etherscan API key.

## Team Verification Checklist

- [ ] Use separate local accounts for creator and at least two backers.
- [ ] Confirm funding stops exactly at goal and creator contribution is rejected.
- [ ] Confirm evidence URI/hash do not change after voting opens.
- [ ] Confirm duplicate/ineligible votes fail and account/network switches refresh eligibility.
- [ ] Confirm insufficient quorum/tie reject, and no transaction finalizes before the vote deadline.
- [ ] Confirm milestone release is exact, creator withdrawal is one-time, and previous release is excluded from later refunds.
- [ ] Confirm each backer can claim once, in either order, with the documented integer-rounding dust.
- [ ] Explain that Hardhat accounts are public throwaway keys and never use them on public networks.

## Milestone 4 Additions

- `npm run test:backend` checks event idempotency and block replacement; the PostgreSQL integration test runs when `TEST_DATABASE_URL` is set and is enabled in CI.
- A property-style contract test exercises ten generated contribution distributions and checks that raised funds, escrow balance, goal cap, and funding snapshot remain consistent.
- `npm run test:browser` launches Chromium, a local Hardhat node, and Vite; an injected EIP-1193 test wallet exercises connect, transaction rejection, and approved campaign creation. It does not automate MetaMask's own extension interface.
- Frontend form and transaction-state browser tests remain planned.

## Not Yet Covered

The indexer currently rebuilds its full derived tables when it detects a changed cursor block; deeper multi-block reorganization testing remains planned. The MetaMask extension UI still needs a manual check. The PostgreSQL-backed integration test requires `TEST_DATABASE_URL`; it is skipped when no database is configured. Contracts are not audited. These gaps are explicit limitations, not passing tests.
