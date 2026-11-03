# FUNDX - Milestone 3 MVP

**Due:** October 24, 2026
**Status:** Historical Milestone 3 implementation snapshot. Its deferred-backend and test-status descriptions refer to that milestone only; consult [Milestone 4](milestone-4.md) and the [current feature matrix](feature-status.md) for the current repository.

## Team Information

| Field | Details |
| --- | --- |
| Group # | [Enter group number] |
| Project title | FUNDX - Milestone-Gated Crowdfunding Platform |
| Submission date | [Enter actual date] |

| Team member | SBU ID | Email | Role |
| --- | --- | --- | --- |
| [Name from official roster] | [ID] | [Email] | Frontend |
| [Name from official roster] | [ID] | [Email] | Smart contracts / blockchain |
| [Name from official roster] | [ID] | [Email] | Backend / database |
| [Name from official roster] | [ID] | [Email] | DevOps, testing coordination, and architecture documentation |

The Milestone 2 file-ownership table is not the official roster and does not verify SBU IDs, emails, or each person's course role. Fill these fields from the team's verified course roster; do not infer identity from file history. The backend/database role remains organizational; no backend or database is implemented in this MVP.

## 1. MVP Feature Summary

| Feature | Status | Implementation |
| --- | --- | --- |
| Create/discover campaigns | Implemented locally | CampaignFactory deploys and indexes isolated Campaign addresses; frontend reads them from chain ID 31337. |
| Contributions and escrow | Implemented locally | Backers contribute native ETH until the exact goal; contract state and balance are authoritative. |
| Milestone plan | Implemented locally | 1-8 ordered milestones with fixed basis-point allocations totaling 100%. Current UI creates three milestones. |
| Evidence submission | Implemented locally | Creator submits an immutable HTTPS evidence URI and hash before voting opens. Content is not uploaded or independently verified. |
| Backer votes | Implemented locally | Contribution-weighted snapshot, one vote per eligible backer, auto-finalization on full participation or a 72-hour deadline, quorum and strict majority checked on-chain. |
| Payout | Implemented locally | Finalization books cumulative allocation liability; creator withdraws using a reentrancy-protected pull payment. |
| Failure/timeout refunds | Implemented locally | Failed fundraising, rejected votes, or missed milestone submission enable proportional remaining-escrow pull refunds. |
| Persistent metadata/indexer/database | Deferred | Direct chain reads only; there is no backend, database, event sync, or notification worker. |
| Public testnet deployment | Deferred | Hardhat Local only for Milestone 3. Testnet selection and deployment process require a Milestone 4 team decision. |

## 2. Design Changes Since Milestone 2

- Replaced the proposal-only registry with CampaignFactory plus per-campaign escrow/state contracts. This matches the proposed isolation boundary but costs more deployment gas and increases deployment transaction size.
- Made contracts authoritative for contributions, voting, milestone state, released liabilities, and refunds. The Vite client uses wallet-signed writes and direct JSON-RPC reads; it does not use browser state or a database as financial truth.
- Kept the backend/database/indexer out of this MVP. This avoids building a derived cache before the core path works. Reloads reconstruct display state from the factory and campaign contracts; production reorg recovery is not implemented.
- Chose and documented the approved governance, deadline, payout, and refund terms in [governance.md](governance.md).
- Added fixed-block snapshots for dashboard reads, wallet/account change handling, mined-receipt feedback, local deployment metadata/ABI generation, and an in-process Hardhat smoke test.

### Implemented Architecture

```mermaid
flowchart LR
  Creator[Creator / backer] --> UI[Vite + TypeScript]
  UI -->|read at one block snapshot| RPC[Hardhat JSON-RPC 31337]
  UI -->|request transaction| Wallet[EIP-1193 wallet]
  Wallet -->|signed transaction| RPC
  RPC --> Factory[CampaignFactory]
  Factory -->|deploys and enumerates| Campaign1[Campaign escrow A]
  Factory -->|deploys and enumerates| CampaignN[Campaign escrow N]
  Campaign1 --> StateA[Contributions, votes, releases, refunds]
  CampaignN --> StateN[Isolated campaign state]
  Deploy[Local deploy script] -->|address + ABI| UI
  Note[No backend, database, or indexer in MVP]
```

### Deferred Off-Chain Boundaries

These boundaries are documented for the professor's architecture feedback but are not implemented in this MVP:

```mermaid
flowchart LR
  UI[Browser UI] -. future metadata request .-> API[Authenticated backend API<br/>not implemented]
  API -. authorized writes .-> DB[(Off-chain metadata database<br/>not implemented)]
  Chain[Factory and Campaign logs] -. future event stream .-> Sync[Indexer / synchronization service<br/>not implemented]
  Sync -. idempotent events .-> Events[(CampaignEvent<br/>unique chainId + address + txHash + logIndex)]
  Sync --> Cursor[(IndexingCursor<br/>block number + block hash)]
  Sync -. derived cache .-> DB
  DB -. future notification jobs .-> Worker[Notification worker<br/>not implemented]
  Worker -. future .-> User[Campaign participants]
```

If introduced later, indexed state must be rebuildable from chain logs, process events idempotently using `(chainId, contractAddress, transactionHash, logIndex)`, persist a block/hash cursor, replay after restart, and handle confirmations/reorganizations. API metadata mutations require authenticated authorization and must remain separate from contract-authoritative balances and governance. There are no such entities or recovery mechanisms in the current repository.

### Contract Class Diagram

```mermaid
classDiagram
  class CampaignFactory {
    +uint256 campaignCount
    -address[] campaigns
    +createCampaign(title, goalWei, fundingDeadline, descriptions, allocations) address
    +campaignAt(index) address
  }
  class Campaign {
    +address creator
    +uint256 goalWei
    +uint64 fundingDeadline
    +State state
    +uint256 totalRaised
    +uint256 fundingSnapshot
    +uint256 releasedTotal
    +uint256 payoutLiability
    +uint256 refundPoolSnapshot
    +mapping(address => uint256) contributions
    +mapping(uint256 => mapping(address => bool)) hasVoted
    +mapping(address => bool) refundClaimed
    +contribute() payable
    +submitMilestone(uri, hash)
    +vote(support)
    +finalizeMilestone()
    +withdrawPayout()
    +claimRefund() uint256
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
  CampaignFactory "1" o-- "0..*" Campaign : deploys and enumerates
  Campaign "1" *-- "1..8" Milestone : owns ordered plan
```

### Sequence: Funding, Vote, and Release

```mermaid
sequenceDiagram
  actor Creator
  actor BackerA
  actor BackerB
  participant UI as FUNDX UI
  participant Wallet as EIP-1193 wallet
  participant Factory as CampaignFactory
  participant Campaign as Campaign contract
  Creator->>UI: Create campaign and allocation plan
  UI->>Wallet: Request signed Factory transaction
  Wallet->>Factory: createCampaign(...)
  Factory-->>UI: CampaignCreated(address)
  BackerA->>UI: Enter contribution
  UI->>Wallet: Request signed contribution
  Wallet->>Campaign: contribute(value)
  Campaign-->>UI: Mined receipt; refresh at block snapshot
  BackerB->>Wallet: Sign second contribution
  Wallet->>Campaign: contribute(value); goal reached
  Campaign-->>UI: Funding snapshot fixed
  Creator->>Wallet: Sign milestone submission with evidence URI/hash
  Wallet->>Campaign: submitMilestone(uri, hash)
  BackerA->>Wallet: Sign one vote
  Wallet->>Campaign: vote(support)
  BackerB->>Wallet: Sign one vote
  Wallet->>Campaign: vote(support)
  Note over Campaign: Last full-snapshot vote finalizes immediately; otherwise voting closes after 72 hours
  opt Incomplete voting after deadline
    actor Finalizer
    Finalizer->>Wallet: Sign finalize transaction
    Wallet->>Campaign: finalizeMilestone()
  end
  Campaign-->>UI: State, payout liability, and remaining escrow refreshed
  Creator->>Wallet: Sign withdrawal
  Wallet->>Campaign: withdrawPayout()
```

### State and Failure Paths

```mermaid
stateDiagram-v2
  [*] --> Funding
  Funding --> Active: goal reached / contribution snapshot
  Funding --> Refundable: deadline passed below goal / finalizeFundingFailure
  Active --> Voting: creator submits frozen evidence
  Voting --> Active: quorum + strict majority / release liability / next milestone
  Voting --> Refundable: rejection, tie, or insufficient quorum
  Active --> Refundable: 30-day milestone submission expiry
  Active --> Completed: final milestone approved
  Refundable --> Refundable: each backer claims once
```

Deadlines are conditions checked by transactions; they do not trigger themselves. CampaignFactory deploys one Campaign per campaign, so funds and campaign state do not share a pooled escrow.

## 3. Test Plan / Test Suite

Executed implementation-session results and the student's independent verification checklist are recorded in [testing.md](testing.md). Automated coverage includes creation/allocations, contributions, snapshots, authorization, duplicate votes, quorum/threshold, expiry, payouts, refunds/dust, reentrancy, and a local-EVM smoke flow. Planned backend/indexer recovery tests are not applicable because that subsystem is not part of this MVP.

## 4. Known Issues and Limitations

- Local Hardhat chain only for Milestone 3; no public testnet, production RPC configuration, or audited contract review. The team must select a testnet and deployment process before Milestone 4 public testing.
- Per-campaign deployments have higher gas and larger creation transactions than a shared escrow contract.
- No API, database, chain indexer, authentication service, or notification worker. Direct reads are acceptable for this local MVP but lack production confirmation/reorganization recovery.
- Campaign descriptions and evidence URI/hash are on-chain; evidence content is not uploaded or proven by the hash. The current UI accepts HTTPS URLs only.
- Refund claims floor integer division. Any residual dust remains locked; previously released amounts are not refundable.
- Current UI creates exactly three milestones even though the contract accepts up to eight.
- A finalizer or expiry caller must submit a transaction; timeouts are never automatic.
- No contract audit, formal verification, gas study, or public deployment has been performed.
- CI branch protection and required reviewers are repository settings; verify them manually in GitHub.

## 5. How to Run / Demo

Follow [demo.md](demo.md) for dependency installation, local-chain startup, deployment, wallet setup, account roles, core flow, refund demo, and reset instructions. The exact automated checks are:

```sh
npm run lint
npm run check
npm test
npm run test:integration
npm run build
```

## AI Use and Human Verification

GitHub Copilot assisted with initial contract/UI scaffolding, test drafts, and documentation. Students must be able to explain the shipped code, independently rerun the checks, personally verify the wallet and refund scenarios, and revise rationale in their own words. The human verification checklist is in [testing.md](testing.md). Passing AI-assisted tests is not evidence of production security.