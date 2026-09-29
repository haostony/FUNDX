# FUNDX - Milestone 2: Design and Setup

**Submission target:** October 3, 2026  
**Status:** Draft for team review. Replace all bracketed fields and confirm every proposed decision before submission.

Replace the remaining member placeholder with the actual name. Each person should work on a separate feature branch and only commit their assigned paths.

| Member | Suggested role | Files owned |
| --- | --- | --- |
| Member 1 | Smart contracts | `contracts/**` |
| Jensen Jacob | Frontend | `frontend/**` |
| Rahul Muthu | Repository and CI | `.github/workflows/**`, `.gitignore`, `eslint.config.mjs`, `package.json`, `package-lock.json` |
| Haochun Gao | Documentation and integration | `README.md`, `docs/milestone-2-report.md` |

Merge the contracts and frontend pull requests first. Merge the repository/CI pull request after both directories exist, then merge the documentation pull request after the team confirms the design and stack choices. The repository/CI owner should be the only person editing the root package files and lockfile. Open pull requests into `main`; do not push directly to it.

## 1. System Architecture Overview

FUNDX is intended to let a creator propose a campaign, let backers contribute to its escrow, and release funds only after milestone approval. The planned trust boundary places campaign funding and approval rules in a Solidity contract, where transactions and emitted events are publicly verifiable. A browser client presents campaign information and asks the user's wallet to sign transactions; a conventional backend may support discovery and indexing, but must not custody wallet keys or override contract decisions.

The current Milestone 2 prototype is intentionally narrow. The dashboard uses illustrative campaign data in browser memory and its form creates only a temporary preview. The Solidity prototype records campaign proposals but accepts no funds. The proposed architecture below is a design starting point for the team to validate, not a claim that the end-to-end system is already implemented.

```mermaid
flowchart LR
  Visitor[Campaign creator or backer] -->|views and edits preview| Browser[TypeScript browser client]
  Browser -. future: wallet-signed calls .-> Wallet[Browser wallet]
  Wallet -. signed transaction .-> Contract[Solidity campaign contract]
  Contract -. events and state .-> EVM[Local EVM / later test network]
  Browser -->|sample data only| Demo[In-memory prototype data]
  Contract -. future: event indexing only .-> Indexer[Off-chain discovery/indexing]
  Indexer -. future .-> Store[(Database decision pending)]
```

## 2. UML Diagrams

The diagrams show the proposed design as well as the current prototype boundary. Future wallet, escrow, and event-indexing interactions are explicitly labeled and are not implemented in this milestone scaffold.

### Class diagram

```mermaid
classDiagram
  class Campaign {
    +uint256 id
    +address creator
    +string title
    +uint256 goalWei
    +uint64 deadline
  }
  class CampaignDashboard {
    +renderCampaigns()
    +previewCampaign()
  }
  class FUNDXPrototype {
    +uint256 campaignCount
    +createCampaign(title, goalWei, deadline) uint256
    +getCampaign(campaignId) Campaign
  }
  class Milestone {
    +string description
    +uint16 allocationBps
    +bool approved
    +bool released
  }
  CampaignDashboard ..> Campaign : displays sample data
  FUNDXPrototype "1" --> "0..*" Campaign : records
  Campaign "1" o-- "0..*" Milestone : planned model
```

### Sequence diagram: current prototype preview

```mermaid
sequenceDiagram
  actor Visitor
  participant UI as Browser dashboard
  Visitor->>UI: Open dashboard
  UI-->>Visitor: Render sample campaigns
  Visitor->>UI: Submit campaign preview form
  UI->>UI: Validate title and goal
  UI-->>Visitor: Add preview to browser memory
  Note over UI: No wallet, database, or blockchain transaction is used
```

## 3. Design Rationale

The following are candidate decisions inferred from the repository's project description and the prototype scaffold. The team must discuss the alternatives, revise the rationale in its own words, and mark a choice approved before submitting this report. Do not treat AI-generated rationale as a team decision.

| Design decision to resolve | Alternatives considered | Candidate rationale / trade-off |
| --- | --- | --- |
| Which campaign data belongs on-chain | Put all text and state on-chain; put all data in a conventional database; keep value/approval state on-chain and descriptive content off-chain | Keeping only state needed for trust and settlement on-chain may reduce cost and expose verifiable decisions; off-chain descriptions are cheaper to edit and search. The team must decide how to make descriptions tamper-evident and what the contract guarantees. |
| How users authorize actions | Browser wallet signs direct contract calls; backend submits transactions; custodial account model | Direct wallet signing avoids giving a server custody of user keys and makes consent explicit, but adds wallet/network UX and transaction failures. |
| Milestone approval and refunds | Creator-only approval; one-person-one-vote; contribution-weighted vote; quorum plus deadline-based refund | Contribution-weighted voting is a candidate because backers have different stake sizes, but it can let large backers dominate and does not solve voter apathy. The team must specify quorum, thresholds, deadlines, and partial-refund behavior before escrow code is written. |
| Campaign discovery and indexing | Query contract state directly; event indexer plus database; centralized campaign database | Direct reads minimize infrastructure but may be awkward for search and history. An indexer/database can improve discovery, but it is a derived view and must be rebuildable from chain events. |

## 4. Tech Stack and Justification

This table describes what is currently wired into the scaffold and the candidate reason. It is not evidence that the team has approved the stack.

| Layer / component | Technology in scaffold | Candidate justification; team confirmation required |
| --- | --- | --- |
| Blockchain / smart contracts | Solidity 0.8.x | The project brief is a blockchain crowdfunding platform, and Solidity targets EVM-compatible contracts. The prototype only records proposal metadata; escrow rules are not implemented. |
| Backend | None in this prototype | Defer a backend until the team confirms a need for off-chain indexing or campaign discovery. |
| Frontend | Vite + TypeScript | Fast local development and static type checks for the current dashboard. The team should assess whether React or another component framework is appropriate for the planned full interface. |
| Database / storage | None in current prototype; future choice pending | No persistence is needed for the demo. Decide whether an off-chain search/event index is needed and select storage only after defining its data and consistency requirements. |
| Testing | Hardhat, Mocha/Chai, TypeScript compiler | Covers contract validation and frontend type errors with local commands. Add integration and security tests as the contract and wallet flow grow. |
| CI/CD | GitHub Actions | Runs checks, tests, and builds on pushes and pull requests. Deployment is intentionally out of scope for Milestone 2. |

## 5. Repository and CI Setup

Repository URL: https://github.com/haostony/FUNDX

- [ ] Repository created and all team members have access. Verify in GitHub settings.
- [ ] Branch protection / PR review process in place. Configure in GitHub settings.
- [ ] CI pipeline runs automatically on push / PR. Workflow file is present locally; verify after it is pushed.
- [ ] README with setup instructions committed. The local README now documents setup but is not yet committed or pushed.

CI runs `npm ci`, ESLint, TypeScript checks, Solidity compilation and tests, and a production frontend build. Branch protection cannot be enabled through repository files; a repository administrator must configure required reviews and checks in GitHub.

## 6. Prototype Status

### What runs

- The browser dashboard renders illustrative campaign examples, campaign search, and a form that adds a temporary campaign preview in the current page session.
- `FUNDXPrototype.sol` accepts and reads campaign proposal metadata on a local EVM. It validates title, goal, and deadline and emits `CampaignProposed`.
- Hardhat tests cover valid and invalid campaign proposals. Node's test runner covers API health and unknown routes.

### Run locally

```sh
npm ci
npm run dev
```

Open the local Vite URL printed by the command. Run `npm run lint`, `npm run check`, `npm test`, and `npm run build` to verify the code and contract locally.

### Known limitations

- The frontend form and campaign data are not persisted and are not connected to the contract.
- No wallet connection, contribution, milestone voting, escrow, refund, or fund release is implemented.
- The contract is a local proposal registry only; it does not hold or transfer funds and is not audited or deployed.
- The prototype has no backend, database, wallet integration, or event indexer.
- Dashboard totals and sample campaigns are illustrative, not live data.
- `npm audit` reported 46 advisories in the development dependency tree. The suggested Hardhat 3 / toolbox 7 remediation is a major-version migration and has not been applied; review and test that toolchain upgrade before using it beyond the local prototype.

## 7. AI Tool Use and Human Review

GitHub Copilot was used to scaffold code and draft portions of this report and its diagrams. The team must review the implementation, run the provided checks, and be able to explain every submitted design and code decision. Team members must provide the human-approved architecture choices and rationale in Section 3/4, fill in the roster and roles, and describe their own review/testing work before submission. AI output is not evidence that a contract is secure or that requirements are satisfied.

## Before submission

- Replace team, group, role, and date placeholders.
- Have the team select, reject, or revise each proposed architecture and stack decision; rewrite rationales based on that discussion.
- Confirm the diagrams match the team's approved design and identify planned versus implemented parts.
- Push the workflow and README, confirm the GitHub Actions run, verify all team members have access, and configure branch protection/reviews.
- Rehearse the 10-minute presentation and verify the demo on a teammate's machine.
