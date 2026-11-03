# FUNDX Milestone 4: Feature-Complete Design and Status

**Status:** Implementation and report draft; the team must review the code, rerun checks, verify the official roster, and complete the manual wallet check before submission.

## Team information

| Field | Details |
|---|---|
| Group number | [Fill from official course roster] |
| Project | FUNDX — Milestone-Gated Crowdfunding Platform |
| Submission date | [Enter actual submission date] |

| Team member | SBU ID | Email | Responsibility |
|---|---|---|---|
| [Verified roster entry] | [Verify] | [Verify] | Frontend |
| [Verified roster entry] | [Verify] | [Verify] | Smart contracts / blockchain |
| [Verified roster entry] | [Verify] | [Verify] | Backend / database |
| [Verified roster entry] | [Verify] | [Verify] | DevOps, testing, documentation |

The repository has no Milestone 1 requirements artifact or verified course roster. Do not treat Milestone 2's file-ownership table as the roster. The feature matrix therefore traces the implemented lifecycle and the professor feedback supplied to the team; the team must compare it with its accepted Milestone 1 feature list before submission.

## Complete feature list

The full contract/backend/UI/test comparison is in [feature-status.md](feature-status.md). The implementation provides campaign creation, discovery/search, funding, evidence references, weighted voting, finalization, payouts, and proportional refunds. Contract rules remain authoritative.

Key scope boundaries:

- Evidence is an HTTP(S) URL/reference and a hash of the URI string; it is not file upload or content verification.
- Campaign metadata and financial/governance terms have no edit operation after creation. This includes descriptive metadata.
- The UI defaults to three milestones allocated 40%/30%/30%; creators may change those three allocations as long as positive basis points total 10,000. The contract accepts 1–8 milestones.
- PostgreSQL indexing and a read-only API are implemented. They are derived discovery/activity services, never authorization or financial state.
- The browser E2E uses a simulated injected EIP-1193 wallet forwarding real browser transactions to an isolated local Hardhat chain. It does not automate MetaMask's extension approval UI.
- No notification worker or evidence upload service is present. Their inclusion in the accepted Milestone 1 scope cannot be confirmed from repository artifacts.

## Updated design documentation

### Component architecture

```mermaid
flowchart LR
  User[Creator or backer] --> Browser[Vite + TypeScript UI]
  Browser -->|canonical reads at one block| RPC[Configured EVM JSON-RPC]
  Browser -->|requests signed transaction| Wallet[MetaMask / EIP-1193 wallet]
  Wallet -->|signed write| Factory[CampaignFactory]
  Factory -->|deploys and enumerates| Campaigns[Per-campaign escrow contracts]
  Campaigns -->|authoritative events and state| RPC
  RPC --> Indexer[Node.js event indexer]
  Indexer -->|block + events + cursor transaction| DB[(PostgreSQL derived index)]
  API[Read-only Node.js search/activity API] --> DB
  Browser -->|search with chain and snapshot| API
  Browser -. stale, behind, or unavailable index .-> Fallback[Canonical chain-loaded search]
```

### On-chain class model

```mermaid
classDiagram
  class CampaignFactory {
    +uint256 campaignCount
    -address[] campaigns
    +createCampaign(title:string, goalWei:uint256, deadline:uint64, descriptions:string[], allocations:uint16[]) address
    +createCampaignWithDescription(title:string, description:string, goalWei:uint256, deadline:uint64, descriptions:string[], allocations:uint16[]) address
    +campaignAt(index:uint256) address
  }
  class Campaign {
    +string title
    +string description
    +address payable immutable creator
    +uint256 immutable goalWei
    +uint64 immutable fundingDeadline
    +State state
    +uint256 totalRaised
    +uint256 fundingSnapshot
    +uint256 currentMilestoneIndex
    +uint64 submissionDeadline
    +uint256 releasedTotal
    +uint256 payoutLiability
    +uint256 refundPoolSnapshot
    +uint256 totalRefunded
    +mapping(address => uint256) contributions
    +mapping(uint256 => mapping(address => bool)) hasVoted
    +mapping(address => bool) refundClaimed
    +mapping(address => uint256) withdrawablePayout
    +milestoneCount() uint256
    +getMilestone(index:uint256) Milestone
    +contribute() payable
    +finalizeFundingFailure()
    +submitMilestone(uri:string, hash:bytes32)
    +vote(support:bool)
    +finalizeMilestone()
    +expireMilestoneSubmission()
    +claimRefund() uint256
    +withdrawPayout() uint256
  }
  class Milestone {
    +string description
    +uint16 allocationBps
    +string evidenceURI
    +bytes32 evidenceHash
    +uint64 votingEndsAt
    +uint256 yesWeight
    +uint256 noWeight
    +MilestoneState status
  }
  CampaignFactory "1" o-- "0..*" Campaign : deploys / enumerates
  Campaign "1" *-- "1..8" Milestone : ordered fixed plan
```

### Campaign lifecycle

```mermaid
stateDiagram-v2
  [*] --> Funding
  Funding --> Active: exact goal reached; snapshot fixed
  Funding --> Refundable: funding deadline and permissionless finalize transaction
  Active --> Active: approved milestone; payout liability created
  Active --> Completed: final milestone approved
  Active --> Refundable: rejected vote or missed submission, followed by transaction
  state Active {
    [*] --> Pending
    Pending --> Voting: creator submits matching URI/hash
    Voting --> Released: quorum and strict yes majority
    Voting --> Rejected: no quorum, tie, or no majority
  }
```

### Funding, governance, and payout transaction sequence

```mermaid
sequenceDiagram
  actor Creator
  actor Backer
  participant UI as FUNDX UI
  participant Wallet as EIP-1193 wallet
  participant Factory as CampaignFactory
  participant C as Campaign
  Creator->>UI: Enter title, description, goal, milestones, allocations
  UI->>Wallet: Request create transaction
  Wallet->>Factory: Signed createCampaignWithDescription(...)
  Factory-->>UI: CampaignCreated + mined receipt
  Backer->>UI: Enter ETH contribution
  UI->>Wallet: Request contribute transaction
  Wallet->>C: Signed contribution; exact goal closes funding
  C-->>UI: Confirmed receipt; refresh canonical state at one block
  Creator->>Wallet: Sign evidence URI and URI hash
  Wallet->>C: submitMilestone(...)
  Backer->>Wallet: Sign one weighted vote each
  Wallet->>C: vote(support)
  Note over C: Voting closes at votingEndsAt; a transaction is still required
  actor Finalizer
  Finalizer->>Wallet: Sign finalizeMilestone()
  Wallet->>C: Finalize after deadline; record result and payout liability
  Creator->>Wallet: Sign withdrawPayout()
  Wallet->>C: Pull approved allocation
```

### Persistence and synchronization model

`indexed_blocks` and `indexer_cursor` are keyed by chain ID; the cursor stores the last committed block number and hash. `chain_events` is uniquely identified by `(chain_id, transaction_hash, log_index)` and records contract address, block identity, event name, and decoded payload. `campaigns` is keyed by `(chain_id, address)` and contains search metadata plus derived status/raised totals. Block records, events, and cursor advancement are committed in one PostgreSQL transaction. A cursor hash mismatch triggers deletion and a full replay from deployment. The API returns the indexed-through block; the browser compares it to its canonical read snapshot and does not apply stale index results.

## Full test plan and current verification

The full test-by-test plan, preconditions, expected behavior, actual status, and remaining risk are maintained in [test-plan.md](test-plan.md). The feedback mapping is in [m3-feedback-resolution.md](m3-feedback-resolution.md).

Local implementation verification in this work session:

- `npm run lint`: passed.
- `npm run check`: passed.
- `npm test`: 20 contract tests passed, including approval, tie rejection, and insufficient-quorum outcomes after setting a block timestamp beyond the vote deadline.
- `npm run test:integration`: one in-process Hardhat lifecycle test passed.
- `npm run test:frontend`: 10 frontend logic tests passed, including development/chain/loopback RPC gates and no-backward-time behavior.
- `npm run test:backend`: the in-memory store test passed. The PostgreSQL test cannot pass locally because Docker/PostgreSQL and `TEST_DATABASE_URL` are unavailable; it now fails explicitly instead of skipping when the URL is absent.
- `npm run test:browser`: full Chromium UI-to-isolated-local-chain flow passed, including direct-RPC time advancement, already-passed deadline handling, separate finalization, campaign creation, voting, payouts/refunds, and reload. It injects a simulated EIP-1193 provider, not MetaMask.
- `npm run build`: passed.
- The production bundle was checked to confirm both the development panel labels and `evm_setNextBlockTimestamp` are absent.

Remote verification:

- [GitHub Actions run 6](https://github.com/haostony/FUNDX/actions/runs/41551576701) for [PR #1](https://github.com/haostony/FUNDX/pull/1) completed successfully against commit `c358be6`.
- Chromium browser E2E passed on GitHub Actions.
- CI initialized its PostgreSQL service, passed the explicit database connectivity query, and passed `npm run test:backend`. Because the integration test fails if `TEST_DATABASE_URL` is missing, this verifies the test ran against the real PostgreSQL service rather than being skipped.
- The full CI job passed lint, typecheck/compile, contract tests, frontend tests, browser E2E, PostgreSQL integration, local-chain smoke, and production build.
- The pull request remains open and unmerged. Branch protection and required-check settings were not independently inspected.

These are implementation-session and hosted-CI results, not the team's independent verification or a security audit. Team members must personally execute the MetaMask scenarios in [testing.md](testing.md).

## Tradeoffs and remaining risks

| Risk / tradeoff | Impact | Mitigation / follow-up |
|---|---|---|
| Solidity escrow is not audited | Contract defects could put funds at risk on any public chain | Keep demo local; obtain independent review before real deployment |
| Simulated EIP-1193 browser test | Does not prove MetaMask extension behavior or human confirmation UX | Complete the manual MetaMask checklist in [testing.md](testing.md) using only Hardhat Local |
| Local development time control advances a shared chain clock | Every campaign on the local node observes the advanced time; the change cannot be undone in place | Use only the explicitly configured loopback Hardhat endpoint; restart and redeploy Hardhat to reset |
| Local PostgreSQL was unavailable in this environment | The integration could not run locally; hosted CI is the available real-database evidence | GitHub Actions run 6 initialized PostgreSQL, passed the connection check, and passed the non-skippable PostgreSQL regression |
| Indexer follows latest head without confirmation depth | Search/activity may reorganize on networks with reorgs | UI marks lagging index and uses direct chain state; add finality policy before production |
| npm reports 72 dependency advisories (19 low, 31 moderate, 21 high, 1 critical) on clean install | Existing dependency tree may include known vulnerable transitive packages | Review and remediate dependencies before any non-local deployment; no automatic breaking upgrade was applied |
| Reorganization handling full-rescans from deployment | Recovery is simple but may be slow on large networks | Acceptable for course-scale local demo; incremental ancestor rewind is future scaling work |
| Evidence URL is not uploaded or content-pinned | URI target can change/disappear; hash only commits to the URI string | Clearly label evidence limitation; add content-addressed storage only if approved scope requires it |
| Campaign terms cannot be edited | Errors in initial metadata cannot be corrected in place | Confirm inputs before signing; create a replacement campaign if needed |
| Refund divisions leave integer dust | Tiny remainder may remain locked in escrow | Fixed snapshot preserves claim-order independence; no owner sweep is implemented |
| Roster and original Milestone 1 acceptance artifacts are absent | Cannot independently confirm identities or every originally committed optional feature | Team fills official roster and compares this matrix with accepted Milestone 1 requirements |

## Ten-minute presentation outline

1. **0:00–1:00 — Problem and scope:** milestone-gated crowdfunding and accepted feature checklist.
2. **1:00–2:00 — Architecture:** per-campaign escrow, wallet signatures, PostgreSQL as a rebuildable read index.
3. **2:00–4:00 — Successful lifecycle:** create, fund from two accounts, submit evidence, vote, finalize, and withdraw.
4. **4:00–6:00 — Partial-refund lifecycle:** approve the first 40% milestone, miss the next submission deadline, and claim 0.24/0.36 ETH from remaining escrow.
5. **6:00–7:00 — Governance/tradeoffs:** contribution weights, quorum, strict majority/tie, deadlines, immutability, URI/hash evidence.
6. **7:00–8:30 — Testing and integration:** contract boundaries, browser/local-chain E2E, PostgreSQL/CI configuration, and what was not locally verified.
7. **8:30–9:15 — Risks:** unaudited contracts, wallet-extension manual verification, indexer reorg and finality policy, no upload.
8. **9:15–10:00 — AI disclosure and human review:** Copilot assisted code/test/documentation work; team independently reviews, runs tests, and explains each shipped rule.

## AI-use disclosure

GitHub Copilot assisted with codebase inspection, frontend and test implementation, test execution/debugging, and documentation updates during this phase. The team must review AI-generated changes, run the tests independently, validate the governance policy, and be able to explain and maintain the code. AI assistance is not independent verification, a course-staff approval, or a security audit.
