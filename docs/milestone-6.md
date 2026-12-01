# Milestone 6 — Required feature completion

The three previously incomplete features are now implemented locally. The implementation and verification details are recorded below. Existing Milestone 3/4 reports describe historical
scope; this document and the current feature matrix describe the new behavior.

| Required feature | Implemented behavior |
| --- | --- |
| Notifications and dashboards | Separate creator and backer views, with wallet-specific campaign summaries and actions; in-app notification inbox with persistent read/unread state |
| Evidence uploads and content verification | Creator-authorized upload, persistent content-addressed file storage, on-chain SHA-256 commitment, and backer verification of downloaded bytes |
| Variable milestone count | UI selection from 1–8; generated editable allocation fields, positive allocations totaling exactly 10,000 basis points |

## Architecture and data-model changes

The Vite/TypeScript, ethers, Solidity/Hardhat, Node API and PostgreSQL indexer
remain. No new npm dependencies are required.

- **Dashboards:** `?view=creator` filters by connected creator address;
  `?view=backer` filters by a positive contribution from the connected wallet.
  Summary amounts and actions are derived from canonical contract reads. Changing
  accounts clears the previous account's view before loading its state.
- **In-app notifications:** generated from on-chain campaign/milestone states for
  campaigns the wallet created or backed. Includes funding success, voting,
  approval/rejection, payout availability, missed submission, refunds, and
  completion. Refreshes with chain polling (10 seconds), including after a
  transaction or manual refresh. Read IDs are stored in browser localStorage,
  scoped by chain, factory and wallet. These are in-app updates, not email,
  push notifications, or an independent notification worker. They reconstruct
  from current chain state on reopening; read status is local to that browser.
- **Evidence storage:** new API routes persist public raw file bytes on disk,
  under `backend/data/evidence` by default, configurable with `EVIDENCE_DIR`.
  The directory is ignored by Git. Persist/backup that directory separately
  when deploying; deleting it loses file availability, not the on-chain hash.
- **Upload authorization:** creator signs an EIP-191 message binding chain,
  factory, campaign, milestone index, SHA-256 digest, exact size and issuance time.
  Authorization expires after five minutes. The API checks the factory membership,
  connected chain, campaign creator, current milestone, active state, pending
  evidence and submission deadline. An identical retry is idempotent. File bytes
  are bounded to 1 byte–10 MiB and must match the signed hash/size.
- **On-chain evidence model:** `Milestone` adds `evidenceIsFile`.
  `submitMilestoneFile(uri, hash)` stores the SHA-256 file digest and a canonical
  `/api/evidence/<digest>` location. Existing `submitMilestone` continues to support
  legacy links with their URI hash. Both methods share creator/state/deadline
  restrictions and freeze evidence when voting opens.
- **Content verification:** download rehashes stored bytes server-side. Backers
  independently hash the response in the browser and compare to the immutable
  on-chain digest. Mismatches or missing files fail verification. Files are served
  as attachments with `nosniff`, rather than executable same-origin documents.
  Integrity is not proof of authorship, truth, or successful project delivery;
  backers must inspect the evidence and vote.
- **Milestone count:** changing the count preserves retained descriptions and
  redistributes allocations to 100%. Creators can edit the generated allocations.
  A single milestone receives all 10,000 basis points. Counts and positive integer
  allocations are validated in the UI and contract.

## Running and migration

The contract ABI/model changed. Redeploy the factory and use newly created
campaigns; previous deployed campaign contracts cannot gain these methods.
This includes the Sepolia factory documented on November 18 before this change;
its existing campaigns require their matching older ABIs.
Do not reset a chain holding important data. Local demo chains are disposable.

```sh
npm ci
npm run chain           # terminal 1; omit if a suitable local chain is running
npm run deploy:local    # terminal 2; deploy the updated factory and regenerate ABIs
npm run api             # terminal 3; required for file upload and retrieval
npm run dev             # terminal 4
```

PostgreSQL and the indexer remain required for indexed search/activity. The
upload/download service itself does not require PostgreSQL; wallet authorization
reads the chain. Vite proxies `/api` to port 3000 by default. `API_PROXY_URL` can
override that target. A hosted frontend must proxy `/api/evidence` to the same
persistent evidence service, since on-chain evidence paths are relative.

## Demo and acceptance checklist

1. Connect as creator. Select **Creator dashboard**, create campaigns with one
   and eight milestones, and inspect their rendered plans. Enter an invalid
   allocation sum and confirm no transaction is sent.
2. Switch to two backers and fund a campaign. **Backer dashboard** must show only
   campaigns backed by that wallet; **Creator dashboard** must show only its own.
3. As creator, select a file and click **Upload file and submit**. Sign the upload
   authorization, then approve the on-chain submission transaction. The uploaded
   bytes must not change if the local source file is later modified.
4. As backer, download the evidence and click **Verify file integrity**. Check the
   on-chain SHA-256 digest and verified result. Vote and complete the usual payout
   or refund flow.
5. Open **Notifications**, mark updates read, reload/reconnect with the same
   wallet, and confirm read status remains. Switch wallets and check isolation.
6. In an isolated test fixture, tamper with a stored file and verify the server
   and UI reject it. Never deliberately alter real campaign evidence.
7. Verify upload rejection with an ineligible signer, expired signature, mismatched
   bytes, wrong factory/chain, closed milestone, and out-of-range size.

## Validation

See the Milestone 6 rows in [test-plan.md](test-plan.md). The browser test runs
an isolated chain, real API and temporary file directory, uses a simulated signed
wallet, and restores any pre-existing generated deployment/ABI files afterward.
Real MetaMask approval UX remains a manual check. Existing discovery is limited
to the first 100 factory campaigns, including dashboard/notification scope.

An upload followed by a rejected/failed on-chain submission can leave an
unreferenced file. It can be retried; this local implementation has no automatic
orphan-file garbage collection or storage quota beyond the per-file limit.

## Verification recorded November 18, 2026

- Lint, TypeScript check, Solidity compilation and production build passed.
- 22 contract tests passed, including file commitments and every plan size.
- 12 frontend tests passed, including dashboard/notification/hash behavior.
- One local-EVM integration test passed.
- Three backend tests passed, including actual HTTP/file storage and actual
  PostgreSQL replay, persistence and rollback (isolated PostgreSQL 18 on port
  55439, not a mock). The temporary database is stopped after verification.
- Chromium browser E2E passed with the existing success/refund paths and the
  new dashboard, notification, count-selection and file-integrity paths. This
  uses a simulated EIP-1193 wallet with real signatures/transactions to an isolated
  local Hardhat chain; it is not a MetaMask extension test.

Chromium required missing runtime libraries in this environment; these were
extracted under `/tmp/fundx-browser-libs` for testing without changing system
packages. CI already installs Chromium dependencies. No public deployment or
remote CI run was performed for these local changes.
