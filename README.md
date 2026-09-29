# FUNDX

FUNDX is a milestone-gated crowdfunding platform that uses blockchain
smart contracts to manage campaign funding, milestone approval, and
fund distribution.

## Project Status

FUNDX is preparing its Milestone 2 Design and Setup submission. The code in
this branch is a prototype scaffold for team review, not a deployed product.
The team must review and approve the architecture and stack decisions recorded
as proposals in [the Milestone 2 report](docs/milestone-2-report.md).

## Project Structure

- `frontend/` - Vite and TypeScript campaign dashboard prototype
- `contracts/` - Solidity campaign registry prototype and Hardhat tests
- `docs/` - Milestone 2 design report and UML diagrams
- `.github/workflows/` - GitHub Actions CI workflow

## Tech Stack

The current implementation is a proposed baseline. The team must confirm
these choices and their rationale before treating them as final design
decisions; see the Milestone 2 report.

| Layer | Current prototype |
| --- | --- |
| Frontend | Vite and TypeScript |
| Backend | None in this prototype |
| Smart contracts | Solidity 0.8.x and Hardhat |
| Database | None in the prototype; campaign examples are in browser memory |
| Testing | ESLint, TypeScript check, Hardhat and Mocha/Chai |
| CI | GitHub Actions |

## Prerequisites

- Git
- Node.js 22 or newer
- npm
- A modern browser
- MetaMask is not required for the current prototype; wallet integration is
	future work.

## Installation

```sh
git clone https://github.com/haostony/FUNDX.git
cd FUNDX
npm ci
```

## Running the Project

Start the prototype:

```sh
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5173`).
The UI shows sample campaigns and a browser-session-only campaign preview form.
The Solidity contract is compiled and tested locally; the UI does not connect
to it. Nothing is persisted and no funds are collected.

## Development Workflow

1. Create a feature branch from `main`.
2. Make and test your changes with `npm run lint`, `npm run check`, `npm test`, and `npm run build`.
3. Push the feature branch to GitHub and open a pull request into `main`.
4. GitHub Actions runs the checks on pushes and pull requests.
5. Request review from another team member and merge only after checks pass.

Repository access and branch protection are GitHub settings; a team member
with repository administration access must verify them. The CI workflow is
present in this local project and becomes active on GitHub after it is pushed.

## Testing

```sh
npm run lint
npm run check
npm test
npm run build
```

Current tests cover campaign proposal validation. They are initial prototype
tests, not a full security or integration test plan.

## Milestone 2

- [Draft design report and UML diagrams](docs/milestone-2-report.md)

## Team

FUNDX is being developed by a four-person CSE 416 project team. Names, SBU
IDs, contact details, and milestone roles belong in the Milestone 2 report;
they have not been filled in because they were not provided here.