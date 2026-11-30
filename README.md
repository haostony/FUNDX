# FUNDX

FUNDX is a milestone-gated crowdfunding platform. Campaign funding, milestone
votes, payout liabilities, and refunds are enforced by Solidity contracts.
The default demo runs on a local Hardhat chain with a PostgreSQL event index;
the CampaignFactory is also deployed to Sepolia for testnet evaluation.

## Project Status

FUNDX supports campaign creation, contribution, milestone
evidence submission, voting, payout, and remaining-escrow refunds. Campaigns
include a public on-chain description, status filters, and shareable detail
links and PostgreSQL-backed discovery. Chain contracts remain authoritative.
Search falls back to canonical chain-loaded results when its PostgreSQL cursor
is behind the current chain snapshot. Evidence supports URL references and, with the updated Milestone 5 contracts,
file uploads with on-chain SHA-256 integrity verification. Campaign metadata and terms cannot be edited
after creation. The contracts are not audited; the Sepolia deployment is for
testing only and is not production-ready.

## Milestone 5 additions

Creator and backer dashboards, wallet-scoped in-app notifications, evidence file
uploads with on-chain SHA-256 content verification, and selectable 1–8 milestone
plans are implemented. See [the Milestone 5 guide](docs/milestone-5.md) for scope,
setup, migration, and acceptance checks. File uploads require `npm run api` and
persistent evidence storage. Redeploy the updated factory to use the new evidence
contract methods.

## Project Structure

- `frontend/` - Vite/TypeScript dashboard with ethers wallet integration
- `contracts/` - CampaignFactory, isolated Campaign escrows, Hardhat tests
- `backend/` - PostgreSQL event indexer and read API
- `docs/` - milestone reports, feature status, feedback traceability, governance, tests and demo
- `.github/workflows/` - GitHub Actions CI workflow

## Tech Stack

This is the implemented local stack. The governance rules are
recorded in [docs/governance.md](docs/governance.md).

| Layer | Current prototype |
| --- | --- |
| Frontend | Vite and TypeScript |
| Backend / database | Node.js read API and PostgreSQL derived event index |
| Smart contracts | Solidity 0.8.28, Hardhat, OpenZeppelin ReentrancyGuard |
| Wallet client | ethers v6 with EIP-1193 injected wallet |
| Database / indexing | PostgreSQL, unique event IDs and block cursor with reorg rescan |
| Testing | ESLint, TypeScript, Hardhat and Mocha/Chai |
| CI | GitHub Actions |

## Hosted demo

See the [hosted demo guide](docs/hosted-demo.md) for Render, Vercel, Supabase, and MetaMask setup.

## Prerequisites

- Git
- Node.js 22 (the supported project version)
- npm
- A modern browser with MetaMask or another EIP-1193 wallet for transactions

Optional local RPC override: copy `frontend/.env.example` to `frontend/.env.local` and set `VITE_RPC_URL`. The default is `http://127.0.0.1:8545`.

## Installation

```sh
git clone https://github.com/haostony/FUNDX.git
cd FUNDX
npm ci
```

## Running the Project

Start the local blockchain in terminal 1:

```sh
npm run chain
```

Deploy the factory and write its address/ABIs for the frontend in terminal 2:

```sh
npm run deploy:local
```

Start the dashboard in terminal 3:

```sh
npm run dev
```

Start PostgreSQL and the indexer in another terminal:

```sh
docker compose up -d postgres
npm run indexer
```

Run the read API in a separate terminal:

```sh
npm run api
```

Open `http://localhost:5173`. Add MetaMask's Hardhat Local network (`http://127.0.0.1:8545`, chain ID `31337`, currency `ETH`) and import local accounts printed by `npm run chain`. Use only the well-known throwaway keys printed by Hardhat; never use these accounts on a public network. Full walkthrough and reset steps are in [docs/demo.md](docs/demo.md).

## Sepolia Testnet Deployment

FUNDX's `CampaignFactory` is deployed to Sepolia (chain ID `11155111`):
[0xDD1fD4902a55B9DD28C7Fb57d300571A30d9756d](https://sepolia.etherscan.io/address/0xDD1fD4902a55B9DD28C7Fb57d300571A30d9756d).
The public factory address and ABI files are checked into the repository so
teammates can use the same deployment. This is a testnet deployment, not a
production release.

### Run the existing Sepolia deployment

From the repository root, install dependencies if needed and copy the example
environment file:

```sh
npm ci
cp frontend/.env.sepolia.example frontend/.env.local
```

Open `frontend/.env.local`. Keep `VITE_CHAIN_ID=11155111` and set
`VITE_RPC_URL` to your own provider's Ethereum Sepolia HTTPS endpoint, for
example:

```env
VITE_CHAIN_ID=11155111
VITE_RPC_URL=https://your-sepolia-rpc-provider/your-api-key
```

Save the file, then start the frontend:

```sh
npm run dev
```

Open the local Vite URL, connect MetaMask, and choose Sepolia. Each account
that submits a transaction needs Sepolia test ETH. Teammates do not need the
deployer private key to use this deployment. `.env.local` is Git-ignored; do
not commit it or share an RPC URL containing your API key. The Vite URL is
local to your computer; hosting the frontend publicly is a separate step.

To deploy a new factory, create a separate test-only wallet holding faucet ETH,
copy `contracts/.env.example` to `contracts/.env`, and set
`SEPOLIA_RPC_URL` and `DEPLOYER_PRIVATE_KEY`. `ETHERSCAN_API_KEY` is optional.
Never use Hardhat's public demo keys or a wallet containing real assets. Then
run:

```sh
npm run deploy:sepolia
```

That command creates another public factory deployment and rewrites the local
frontend deployment files. A test ETH transaction fee is charged. Campaign
descriptions, milestones, contributions, votes, evidence references, and
financial state are public on-chain. Full setup and deployment notes are in
[docs/testnet.md](docs/testnet.md).

## Full-application integration tests

`npm run test:application` exercises contracts, the live indexer, PostgreSQL,
the API, uploads and Chromium together, including failures and recovery.
Set `TEST_DATABASE_URL` to a disposable PostgreSQL database; tests use isolated
schemas, ports and deployment files. `npm run test:all` runs every test layer and
the production build. See [setup, coverage and diagnostics](docs/application-integration-tests.md).

## Development Workflow

1. Create a feature branch from `main`.
2. Make and test your changes with `npm run lint`, `npm run check`, `npm test`, `npm run test:integration`, `npm run test:frontend`, `npm run test:backend`, `npm run test:browser`, and `npm run build`.
3. Push the feature branch to GitHub and open a pull request into `main`.
4. GitHub Actions runs the checks on pushes and pull requests, including a PostgreSQL service and Chromium browser run.
5. Request review from another team member and merge only after checks pass.

Repository access and branch protection are GitHub settings; a team member
with repository administration access must verify them. The CI workflow is
present in this local project and becomes active on GitHub after it is pushed.

## Testing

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

`npm test` runs contract accounting/governance tests. `npm run test:integration`
runs the local-EVM workflow smoke test. `npm run test:browser` exercises the UI
against an isolated local chain with a simulated injected EIP-1193 provider; it
does not automate MetaMask's extension UI. The PostgreSQL-backed test requires
`TEST_DATABASE_URL` and fails rather than skipping when that variable is unset.
See the [full
test plan](docs/test-plan.md), [feature status](docs/feature-status.md),
[feedback resolution](docs/m3-feedback-resolution.md), and
[manual verification checklist](docs/testing.md).

## Milestone 2 History

- [Draft design report and UML diagrams](docs/milestone-2-report.md)

## Milestones

- [MVP report](docs/milestone-3.md)
- [Milestone 4 report, final design and presentation outline](docs/milestone-4.md)
- [Milestone 4 feature-to-test status](docs/feature-status.md)
- [Milestone 3 feedback resolution](docs/m3-feedback-resolution.md)
- [Milestone 4 full test plan](docs/test-plan.md)
- [Governance and accounting rules](docs/governance.md)
- [Reviewer demo instructions](docs/demo.md)
- [Tests and verification](docs/testing.md)
- [Testnet setup](docs/testnet.md)
- [10-minute presentation outline](docs/milestone-3-presentation.md)

## Team

FUNDX is being developed by a four-person CSE 416 project team. Team-owned
roster and role details remain in the Milestone 2 report; do not invent missing
IDs, contacts, or member names.
