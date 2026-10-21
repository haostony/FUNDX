# FUNDX MVP Governance and Accounting

**Status:** Rules below were approved for this local MVP during implementation on October 19, 2026. The full team should independently review them before submission or any public deployment.

## Funding

- Campaign duration is 1-90 days; the UI defaults to 7 days. The deadline and goal are immutable after factory deployment.
- Contributions are positive ETH amounts, cannot exceed the remaining goal, and stop when the goal is met or the deadline passes.
- The creator cannot contribute. If the goal is not met at the deadline, anyone can call `finalizeFundingFailure`; this transaction enables contributor refund claims.
- Reaching the exact goal closes funding and snapshots each backer's contribution weight. No later contribution can change voting weight, quorum, or refund entitlement.

## Milestone Voting

- A campaign has 1-8 ordered milestones. Allocations are positive basis points and must total 10,000.
- Only the creator can submit the current milestone. Submission stores an evidence URI and `keccak256(utf8(evidenceURI))`; both become immutable when the 72-hour voting window opens.
- Voting weight is each backer's original contribution. The creator and non-backers cannot vote. Each backer has one immutable vote per milestone.
- Quorum requires cast weight of at least 50% of the funding snapshot. Approval requires yes weight to be strictly greater than 50% of cast weight. A tie or insufficient quorum rejects the milestone.
- Anyone may finalize after the vote deadline by submitting a transaction. Deadlines do not execute code automatically.
- A rejection makes remaining escrow refundable. An unsubmitted milestone also makes remaining escrow refundable 30 days after funding closes or the prior milestone is finalized.

## Payouts and Refunds

- An approved milestone creates a creator payout liability equal to the new cumulative allocation target minus amounts already released. The target is `goalWei * cumulativeAllocationBps / 10,000` using integer arithmetic.
- Finalization records a pull-payment credit. Only the creator can call `withdrawPayout`; a failing or reentrant receiver cannot block campaign progress.
- When refunds activate, the contract snapshots `address(this).balance - payoutLiability`. Each backer can claim once for `floor(originalContribution * refundPoolSnapshot / fundingSnapshot)`.
- Refunds use the fixed snapshot, not a progressively shrinking balance, so claim order cannot change entitlements. Prior released amounts are excluded and cannot be reclaimed.
- Integer division can leave rounding dust locked in the campaign contract. There is no owner sweep in this MVP; the dust is not represented as refundable.

## Identity and Off-Chain Data

The MVP uses chain ID 31337, one deployed CampaignFactory address, and campaign addresses enumerated by that factory. The UI checks the chain ID and reads financial state directly from contracts. The factory address and chain ID bind displayed campaign identity to the contract used for transactions.

There is no backend, database, indexer, notification worker, or upload storage. Campaign title, goal, milestone descriptions, and evidence URI/hash are stored on-chain. Evidence content itself is not uploaded or verified; the hash only binds the submitted URI string. Search/indexing and production reorganization recovery remain future work.

## Deployment Scope

The only implemented and approved Milestone 3 network is the local Hardhat chain. Each campaign deploys a separate contract, isolating escrow but increasing deployment cost and factory transaction size. No public deployment or testnet target is selected for Milestone 3. The team must choose a testnet and approve a deployment process in Milestone 4 before any public deployment.