# FUNDX Milestone 4 Test Plan

Run commands from the repository root. “Passed locally” refers to this implementation session only; it is not the team's independent verification. The repository does not include the accepted Milestone 1 scope artifact.

| ID | Feedback / feature | Component | Type | Preconditions and test location | Steps | Expected result | Current actual status | Remaining risk |
|---|---|---|---|---|---|---|---|---|
| C-01 | F-02, F-09 | CampaignFactory/Campaign | Contract unit + ABI/source inspection | `contracts/test/Campaign.test.cjs` | Deploy multiple campaigns; test allocation totals, goal, duration, descriptions; inspect ABI for metadata/term setters | Valid plans deploy isolated campaigns; invalid plans/deadlines revert; contract exposes no edit setter | Contract tests passed locally (19 total); no edit setter found in source/ABI | No standalone automated assertion for absence of an edit selector |
| C-02 | F-04 | Campaign funding | Contract unit | Hardhat signers; contract test | Creator, backers and outsider attempt contributions below/at/above remaining goal; contribute at exact cutoff | Creator/zero/over-goal/at-or-after-deadline writes fail; exact goal closes funding and snapshots raised amount | Passed locally | Browser uses valid contribution amounts; wallet gas balances are separate |
| C-03 | F-05 | Evidence | Contract + browser | Local Hardhat and Chromium test wallet | Unauthorized creator attempt, invalid URI/hash; submit valid URI then try changing it; inspect rendered reference/hash | Only creator submits matching hash; evidence is immutable during voting and is shown to backers | Contract suite and browser flow passed locally | Reference target content is not uploaded or verified |
| C-04 | F-06 | Voting eligibility | Contract unit | Hardhat signers | Creator/non-backer vote, eligible backer votes twice, backer votes at/after close | Ineligible and duplicate/late votes revert; each original backer weight is counted once | Passed locally | No MetaMask extension approval automation |
| C-05 | M3 governance feedback | Voting thresholds and boundaries | Contract unit | Two backers funded to a known snapshot | Cast less than quorum, exactly 50% turnout with yes majority, full-snapshot approval and 50/50 tie; finalize incomplete voting at deadline | Incomplete voting waits until deadline; full participation auto-finalizes immediately; below-quorum/tie reject and exact quorum with strict yes majority approves | Passed locally | Weighted adversarial combinations remain bounded example cases, not fuzzing |
| C-06 | F-07 | Finalization/payout | Contract unit | Funded campaign | Try early finalization with incomplete voting; auto-finalize complete votes; finalize partial voting at deadline; approve consecutive milestones; withdraw early, once, and twice | Early finalization with incomplete votes reverts; full participation applies the normal result; partial voting is finalizable at deadline; cumulative allocation is withdrawable once by creator | Passed locally | No audited economic/security analysis |
| C-07 | F-08 | Funding-failure refund | Contract unit | Campaign partially funded | Reach funding deadline below goal, activate refunds, claim in reverse order, repeat claim | Pool equals contributions; claims are proportional and one-time; second claim reverts | Passed locally | Native wallet balance changes include gas; tests assert contract accounting/transfers |
| C-08 | F-08 | Partial-refund accounting | Contract unit | Campaign reaches goal; first 30% allocation approved; next milestone expires | Activate refunds and claim in reverse order; verify liability, total refunds, escrow and dust | 70% remaining pool is distributed by fixed original contribution weights; claim order cannot change each entitlement; integer dust remains | Passed locally | No admin dust recovery by design |
| C-09 | F-04/F-08 | Escrow invariants | Contract test | Hardhat; generated contribution proportions | Ten deterministic generated contribution distributions; compare raised amount, contract balance, goal cap, and funding snapshot | Escrow and funding values match the contribution sequence and do not exceed the goal | Passed locally | This is generated example coverage, not exhaustive invariant fuzzing across all actions |
| F-UI-01 | F-01, F-03, F-06, F-08 | Frontend utilities | Unit | `frontend/test/campaign-utils.test.ts` | Search/filter, current index chain/cursor/hash, wallet account/network, role actions, error messages, refund arithmetic | Correct results/actions; integer refund floor; stale or mismatched index rejected | Passed locally (8 tests) | DOM states mostly validated in browser rather than unit-tested |
| BE-01 | F-10 | Event store | Unit/mock | `backend/test/store.test.cjs` | Duplicate delivery and changed block hash through a query mock | Event insert is idempotent; block replacement deletes affected derived rows and commits | Passed locally | Mock is not counted as PostgreSQL integration |
| BE-02 | M3 T7 feedback | PostgreSQL schema/indexer persistence | PostgreSQL integration | Isolated PostgreSQL; set `TEST_DATABASE_URL`; `backend/test/postgres-sync.test.cjs` | Persist duplicate event; replace block; force an invalid event to fail; restart pool and inspect cursor/events | Duplicate rows absent; changed fork rows replaced; failed transaction leaves cursor/block unchanged; persisted cursor resumes | Passed against the isolated GitHub Actions PostgreSQL service in [run 6](https://github.com/haostony/FUNDX/actions/runs/41551576701); local run unavailable because Docker/PostgreSQL is absent | Does not launch the indexer process against a live chain |
| BE-03 | M3 stale index feedback | API/UI | Unit + manual | API/indexer and browser with known chain snapshot | Return same-chain cursor at/after snapshot with matching block hash, stale cursor, wrong chain/fork, or unavailable API | Only current matching index filters results; otherwise status warns and chain-loaded results remain visible | Freshness predicate passed; browser fallback passed locally | No live PostgreSQL-to-API freshness E2E run |
| I-01 | Full lifecycle | Contracts/local EVM | Integration | `npm run test:integration` | Deploy factory in in-process EVM; create, fund, submit, vote, finalize and withdraw | Contract state and payout match the tested lifecycle | One smoke test passed locally | Not a browser test and does not use MetaMask |
| B-01 | M3 T4/T6 feedback; F-01–F-08 | Full UI/local chain | Chromium browser-to-chain E2E | `npm run test:browser`; Playwright Chromium installed | Create and complete a campaign through three milestones; create second campaign, approve first 40%, expire next, refund two backers; exercise rejected and held/approved wallet tx, reload/account switches | Browser UI displays confirmed state; complete campaign pays allocations; second campaign refunds fixed 0.24/0.36 ETH | Passed locally after Chromium installation | Uses a simulated injected EIP-1193 provider proxying unlocked Hardhat accounts; no real MetaMask extension |
| CI-01 | Regression suite | GitHub Actions | CI integration | `.github/workflows/ci.yml`; PostgreSQL service and Chromium | Run lockfile install, lint, type/compile, contracts, frontend/backend, browser, local-EVM, build | All steps pass; CI connectivity check succeeds; PostgreSQL integration is executed and not skipped; browser screenshot/trace uploaded on failure | Passed in [GitHub Actions run 6](https://github.com/haostony/FUNDX/actions/runs/41551576701) for commit `c358be6`; the PostgreSQL service, browser E2E, and all remaining steps succeeded | Branch-protection requirements not independently inspected |
| M-01 | Milestone 4 demo | Manual MetaMask | Manual browser | Local chain/deployment; separate MetaMask test accounts | Follow the step-by-step MetaMask checklist in [testing.md](testing.md), including full success and partial-refund paths | Real extension prompts, account/network changes, confirmations/rejections, and UI state match the local chain | Not performed; remains explicitly unverified | Requires human testing with MetaMask extension |

## Commands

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

For the PostgreSQL test, provision an isolated database and set `TEST_DATABASE_URL`. Without it, `npm run test:backend` fails with an explicit configuration error; do not report the test as passed.

## Independent student verification

- Review contract formulas and state transitions against the current Solidity code.
- Use separate MetaMask accounts for creator and at least two backers; verify account switching updates action availability.
- Confirm wallet prompts, rejected transactions, mined confirmations, and a refresh after browser reload.
- Check the exact 50% quorum and tie outcomes using the contract tests or local demo.
- Verify the first 0.4 ETH payout and the remaining 0.24/0.36 ETH claims; account for gas separately.
- Verify the indexer's database cursor and actual PostgreSQL integration test; do not rely on the in-memory mock.
- Compare all rows in [feature-status.md](feature-status.md) to the team's accepted Milestone 1 scope and fill all official team fields.


## Milestone 6 additions

| Case | Preconditions / action | Expected result | Coverage |
| --- | --- | --- | --- |
| M5-01 | Create plans with 1–8 milestones; try zero/nine and invalid allocations | Exact count; positive integer BPS sum 10,000; invalid input rejected | Contract, frontend utility; browser creates one/eight |
| M5-02 | Switch creator/backer/disconnected wallets and dashboard views | Only owned/backed campaigns and account-specific amounts/actions shown | Frontend utility + browser |
| M5-03 | Open notifications after funding/evidence/outcomes; mark read and reload | Participant-only messages; read state persists per wallet/factory/chain | Frontend utility + browser reload/account-switch flow |
| M5-04 | Creator signs upload; read back bytes after server restart | Hash/size/signature validated; durable content address and identical bytes | Real HTTP/file-store test + browser/API/chain flow |
| M5-05 | Ineligible signer, expired authorization, mismatched content or size | Upload rejected; no false success or hash commitment | Evidence API tests; browser uploads with chain authorization |
| M5-06 | Submit file hash on chain then attempt evidence replacement | Creator-only SHA-256 commitment; noncanonical URI and mutation rejected | Contract suite |
| M5-07 | Backer verifies original and tampered downloaded file | Original matches on-chain hash; corruption fails server/browser verification | Evidence API + browser |

The upload/download tests use actual local files and HTTP, not a PostgreSQL mock.
The browser test uses a real local API, chain and signature with a simulated
injected wallet; human MetaMask extension confirmation remains manual.


## Full-application integration coverage (November 19, 2026)

The previously missing live indexer/PostgreSQL/API/UI integration is covered by
`npm run test:application`. Nine scenarios exercise success, refunds, deadline
finalization, signature and file failures, service restart, canonical fallback,
reorganization replay and database transaction rollback. Run `npm run test:all`
for all existing suites plus these scenarios. See the
[full-application test plan](application-integration-tests.md) for exact assertions,
prerequisites, isolation, limitations and CI diagnostics.
