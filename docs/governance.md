# FUNDX MVP Governance and Accounting

**Status:** Rules below were approved for this local MVP during implementation on October 19, 2026. The full team should independently review them before submission or any public deployment.

## Funding

- Campaign duration is 1-90 days; the UI defaults to 7 days. The deadline and goal are immutable after factory deployment.
- Contributions are positive ETH amounts, cannot exceed the remaining goal, and stop when the goal is met or the deadline passes.
- The creator cannot contribute. If the goal is not met at the deadline, anyone can call `finalizeFundingFailure`; this transaction enables contributor refund claims.
- Reaching the exact goal closes funding and snapshots each backer's contribution weight. No later contribution can change voting weight, quorum, or refund entitlement.
- The contract rejects contributions at the funding deadline (`block.timestamp >= fundingDeadline`) and rejects any amount larger than the remaining goal rather than accepting an overpayment or refunding excess.
- Funding closes immediately at the exact goal, before evidence submission or voting begins.

## Milestone Voting

- A campaign has 1-8 ordered milestones. Allocations are positive basis points and must total 10,000.
- Only the creator can submit the current milestone. Submission stores an evidence URI and `keccak256(utf8(evidenceURI))`; both become immutable when the 72-hour voting window opens.
- Voting weight is each backer's original contribution. The creator and non-backers cannot vote. Each backer has one immutable vote per milestone.
- The denominator for quorum is the fixed `fundingSnapshot`; turnout is `yesWeight + noWeight`. Quorum uses `votesCast * 2 >= fundingSnapshot`, so exactly 50% turnout is sufficient.
- Approval uses `yesWeight * 2 > votesCast`, so yes votes must strictly exceed 50% of cast weight. A tie, a no majority, or insufficient quorum rejects the milestone.
- Voting is accepted only while `block.timestamp < votingEndsAt`; votes cannot be changed or removed. When all of the fixed `fundingSnapshot` voting weight has voted, the last vote transaction immediately finalizes the result, even if time remains.
- If voting weight is still outstanding at the deadline, anyone may finalize by submitting a transaction. A deadline alone does not execute code. The UI shows the recorded tally, voter power, turnout, thresholds, deadline, and the reason a finalized vote did not pass.
- A rejection makes remaining escrow refundable. An unsubmitted milestone also makes remaining escrow refundable 30 days after funding closes or the prior milestone is finalized.

## Payouts and Refunds

- An approved milestone creates a creator payout liability equal to the new cumulative allocation target minus amounts already released. The target is `goalWei * cumulativeAllocationBps / 10,000` using integer arithmetic.
- Finalization records a pull-payment credit. Only the creator can call `withdrawPayout`; a failing or reentrant receiver cannot block campaign progress.
- When refunds activate, the contract snapshots `totalRaised - releasedTotal - totalRefunded`; unsolicited Ether is not part of this pool. It checks that the contract balance still covers payout liabilities plus the refund pool. Each backer can claim once for `floor(originalContribution * refundPoolSnapshot / fundingSnapshot)`.
- Refunds use the fixed snapshot, not a progressively shrinking balance, so claim order cannot change entitlements. Prior released amounts are excluded and cannot be reclaimed.
- Integer division can leave rounding dust locked in the campaign contract. There is no owner sweep in this MVP; the dust is not represented as refundable.
- The UI displays each connected backer's fixed-snapshot claim amount in wei-derived ETH units before the claim. A claim transaction is still required; an expired deadline alone never transfers funds.

## Campaign and Milestone State Machine

```mermaid
stateDiagram-v2
  [*] --> Funding
  Funding --> Active: exact goal reached / funding snapshot fixed
  Funding --> Refundable: deadline passed and finalizeFundingFailure transaction
  Active --> Refundable: vote rejected at finalization
  Active --> Refundable: submission deadline passed and expireMilestoneSubmission transaction
  Active --> Completed: final milestone approved
  Active --> Active: milestone approved and another milestone remains

  state Active {
    [*] --> Pending
    Pending --> Voting: creator submits URI and matching hash before deadline
    Pending --> [*]: submission expires; campaign becomes Refundable
    Voting --> Released: quorum reached and yes > half of cast weight
    Voting --> Rejected: quorum missed, tie, or no majority
    Released --> [*]
    Rejected --> [*]
  }
```

Finalization and expiry are permissionless transaction calls, not automatic timer jobs. A campaign that reaches its goal may not accept further funding. Campaign metadata, goal, deadline, milestone order, and allocations have no edit function; no descriptive edits are supported in the current UI either. This avoids changing governance or funding terms after backers commit.

## Identity and Off-Chain Data

The local demo uses chain ID 31337; optional testnet evaluation uses Sepolia chain ID 11155111. Each deployment has one CampaignFactory address and campaign addresses enumerated by that factory. The UI checks the configured chain ID and reads financial state directly from contracts. The factory address and chain ID bind displayed campaign identity to the contract used for transactions.

The Node.js API and PostgreSQL event indexer are implemented for campaign search, activity history, and recovery after service restart. The index is derived and disposable; it does not authorize or submit financial actions. The UI reads campaign, voting, payout, escrow, and refund state directly from contracts at one block snapshot. Search includes the chain ID and compares the database cursor height and block hash with that snapshot. If the API is unavailable, belongs to another chain/fork, or is behind the chain snapshot, the UI marks the index condition and uses canonical on-chain-loaded results instead of filtering with stale rows.

Campaign title, short project description (up to 1,000 bytes), goal, milestone descriptions, and evidence URI/hash are stored on-chain and publicly visible. Evidence content itself is not uploaded or verified; the UI accepts an HTTP(S) URL (including a gateway URL) and the contract checks `keccak256(utf8(uri))`. The hash binds the URI string, not the contents later served at that URL. There is no separate metadata editor, notification worker, or file-upload service.

The backend exposes read-only campaign search and event routes; it has no privileged metadata write route and therefore does not treat a supplied wallet address as authentication. PostgreSQL identities include chain ID plus campaign address; event identities include chain ID, transaction hash, and log index. Each committed block, its events, and the cursor are persisted in one database transaction. A cursor stores the block hash; a changed cursor hash clears the chain's derived rows and triggers a full replay from the configured deployment block. The API returns the cursor identity, and the UI checks its block hash against the configured RPC before using indexed results; a lagging, different-chain, or different-fork index is bypassed. This local-scale reorg strategy favors recovery simplicity over large-chain efficiency. The indexer currently follows the latest block without a confirmation-depth delay, so treat its search/activity output as an untrusted, potentially reorganizable cache.

## Deployment Scope

The default reproducible demo network is Hardhat Local. A `CampaignFactory` is deployed on Sepolia at `0xDD1fD4902a55B9DD28C7Fb57d300571A30d9756d` (chain ID `11155111`) for testnet evaluation. Each campaign deploys a separate contract, isolating escrow but increasing deployment cost and factory transaction size. Never use Hardhat demo keys on Sepolia or mainnet.

## Milestone 5 file evidence extension

The reference-only method remains available. The new `submitMilestoneFile`
method freezes a SHA-256 commitment to the actual file bytes, a canonical
`/api/evidence/<digest>` path, and `evidenceIsFile=true`. File storage and
signature-based upload authorization are handled by the API; creator-only,
current-milestone and submission-deadline rules still apply on-chain. Backers
can verify downloaded bytes against the stored digest before voting. This
checks integrity, not truth or project quality. See [Milestone 5](milestone-5.md)
for public-file storage, deployment and availability requirements.
