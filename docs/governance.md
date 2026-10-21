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

The local demo uses chain ID 31337; optional testnet evaluation uses Sepolia chain ID 11155111. Each deployment has one CampaignFactory address and campaign addresses enumerated by that factory. The UI checks the configured chain ID and reads financial state directly from contracts. The factory address and chain ID bind displayed campaign identity to the contract used for transactions.

There is no backend, database, indexer, notification worker, or upload storage. Campaign title, short project description (up to 1,000 bytes), goal, milestone descriptions, and evidence URI/hash are stored on-chain and publicly visible. Evidence content itself is not uploaded or verified; the hash only binds the submitted URI string. Search uses currently loaded factory entries; large-scale indexing and production reorganization recovery remain future work.

## Deployment Scope

The default and previously verified demo network is Hardhat Local. Sepolia deployment tooling is included for testnet evaluation, but no public deployment has been performed. Each campaign deploys a separate contract, isolating escrow but increasing deployment cost and factory transaction size. Never use Hardhat demo keys on Sepolia or mainnet.
