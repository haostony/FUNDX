# Full-application integration tests

`npm run test:application` runs nine scenarios through real Hardhat contracts,
a real PostgreSQL database, the event indexer process, HTTP API, Vite frontend,
Chromium and a simulated injected wallet. It complements contract, utility,
file-store and browser regression tests; it does not replace them.

## Prerequisites and commands

Use the repository's supported Node.js 22, install the locked dependencies and
Chromium, and provision a disposable PostgreSQL database. The database user needs
permission to create and drop a schema in that database. No public RPC, real
wallet, production database, or external credentials are used.

```sh
npm ci
npx playwright install --with-deps chromium
# Example when using the repository's local Docker PostgreSQL:
export TEST_DATABASE_URL=postgres://fundx:fundx_local_only@127.0.0.1:5432/fundx
npm run test:application
# All layers, including existing regression tests and production build:
npm run test:all
```

Missing `TEST_DATABASE_URL` fails explicitly. Tests never silently substitute
mock persistence or skip the PostgreSQL integration. Docker is optional; any
compatible disposable PostgreSQL server works.

## Coverage and expected behavior

| Scenario | Integrated components | Assertions |
| --- | --- | --- |
| HTTP contract and chain isolation | PostgreSQL + API | Health; exact routes; 404/405/400 responses; CORS preflight; foreign-chain campaigns and activity do not leak into configured-chain queries |
| Creation, discovery and event decoding | Factory + campaigns + indexer + PostgreSQL + API | One/eight milestones; title/description/address/creator search; state filtering; SQL-like search input; exact integer wei strings; decoded event payloads; canonical cursor hash |
| Successful lifecycle through the indexed UI | Chromium + signed wallet + Vite + upload API + file store + contracts + indexer + PostgreSQL | Create and fund; upload file; verify SHA-256; backer votes; immediate full-participation finalization; creator withdrawal; completed API projection and event trail; notification persistence; network changes |
| Failure and partial recovery | Contracts + transfers + indexer + database + API | Failed fundraising; tie rejection; deadline expiry; repeated claims rejected; proportional 0.24/0.36 ETH refunds; prior approved unpaid 0.4 ETH remains protected and withdrawable |
| Incomplete voting | Contracts + indexer + API | Early finalization rejected; exact deadline accepted; insufficient quorum rejects; discovery and activity reflect the result |
| Evidence authorization and availability | Real signatures + RPC authorization + HTTP/files + Chromium | Reject wrong caller/chain/factory/campaign/milestone, expired/malformed signature, over-limit authorization and mismatched bytes; reject frozen evidence; persist through API restart; catch altered HTTP response, corrupt disk bytes and missing files |
| Service outage and restart | Indexer + API + database + browser + contracts | Stale index warning and chain fallback; contribution still succeeds with API offline; indexer resumes cursor; no duplicate events after restart |
| Chain reorganization | Hardhat snapshot/revert + indexer + database + API + browser | Changed fork hash invalidates index; orphaned metadata and events disappear; replacement branch is replayed with correct amounts and canonical cursor |
| Mid-block persistence failure | Real PostgreSQL trigger failure + indexer + API | Campaign projection, events, block and cursor roll back together; nonzero indexer exit; removal of fault and restart retries exactly once |

The separate `npm run test:browser` regression still covers the three-milestone
success path, partial refunds, held/rejected transactions, one/eight-milestone UI,
wallet-specific dashboards, read/unread notifications and file tampering.

## Isolation, teardown and diagnostics

- Every run creates a unique PostgreSQL schema using the supplied **test** URL.
  The API and indexer use that schema through connection `search_path`; teardown
  drops only that generated schema. Existing schemas/tables are not truncated.
- Hardhat, API and Vite use dynamically allocated local ports. Contracts and
  generated deployment/ABI files live in a temporary public directory. These
  tests do not overwrite the shared frontend deployment or active demo chain.
- Evidence files use a temporary directory and are deleted at teardown.
- Child processes, browser contexts and providers are closed on success/failure.
  The indexer finishes its current transaction and closes its database pool on
  SIGTERM/SIGINT.
- Service logs and browser traces are retained under ignored
  `test-results/application-*/`. CI uploads `test-results/` after any failure.
- Tests use unlocked throwaway Hardhat accounts and simulated EIP-1193 wallet
  prompts/signatures. Human MetaMask extension approval and public Sepolia
  deployment remain manual verification.

## Regressions found and fixed

The first complete run reproduced two failures:

1. `/api/campaigns-unknown` incorrectly returned campaign results. Campaign API
   routes now match exactly, unsupported methods return 405, and invalid query
   values return 400 instead of a generic database/service error.
2. An injected event-insert failure rolled back cursor/events but left the
   campaign's raised amount updated. Campaign projections now commit in the same
   transaction as events, block and cursor. Reorganization cleanup also uses one
   checked-out database client. Discovery reads use one repeatable-read snapshot
   so their projection and cursor describe the same committed state.

The new regressions assert both the failing state and correct recovery. The
suite tests example scenarios; it is not an exhaustive security proof, fuzzing
campaign, load test, external-wallet test, or public-network finality test.

## Verification recorded November 19, 2026

`npm run test:all` passed locally against isolated PostgreSQL 18 and Chromium:
22 contract tests, 12 frontend tests, three backend tests, one contract workflow
smoke, the existing browser E2E, and all nine new full-application scenarios.
Lint, frontend type checks, Solidity compilation and production build passed.
The CI workflow runs the new suite against PostgreSQL 17 and uploads diagnostics
on failure. A hosted CI result is separate from this local execution record.
