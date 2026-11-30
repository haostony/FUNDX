# Hosted FUNDX demo

The Vercel frontend uses the existing Render service for HTTPS JSON-RPC, campaign indexing, the faucet, and evidence requests. Uploads go directly to Render so they can retain the 10 MiB application limit.

## Render

Use the existing Node web service with the repository root, Node.js 22, build command `npm ci --include=dev && npm run compile --prefix contracts`, start command `npm run start:hosted`, and health check path `/health`.

Set these environment variables in Render:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase Session Pooler connection string with TLS |
| `FRONTEND_ORIGIN` | Exact Vercel production origin, without a trailing slash |
| `SUPABASE_URL` | Supabase project HTTPS URL |
| `SUPABASE_STORAGE_KEY` | Server-side Supabase secret key |
| `SUPABASE_EVIDENCE_BUCKET` | Optional private bucket name. Defaults to `evidence`. |

Create the private bucket in the existing Supabase project with a file size limit of at least 10 MiB. Allow `application/octet-stream` if restricting MIME types. Keep database and Storage credentials in Render.

## Vercel

Build the Vite app from the repository root with `npm ci` and `npm run build --prefix frontend`. Publish `frontend/dist`. Set `VITE_DEMO_API_URL` to the Render HTTPS origin and redeploy.

## Reviewing the demo

1. Open the Vercel deployment and select **Connect wallet**. Approve adding or switching to **FUNDX Demo** in MetaMask.
2. Select **Claim demo ETH**. The faucet sends 10 simulated ETH per wallet per chain instance, subject to availability.
3. Use a separate demo wallet to contribute and vote. The network uses chain ID **31338** and the Render `/rpc` URL.

A cold start can take time. A Render restart creates a new Hardhat chain and ends the previous campaigns. The site loads the current factory dynamically. The indexer reconciles old projections against block hashes. Evidence files remain in Supabase Storage. If MetaMask shows pending transactions from the previous chain, clear activity for the demo network in MetaMask before retrying.

## Verification

Check Render's `/health` and `/api/campaigns?chainId=31338`. Use `/api/demo/deployment` to verify the factory is published. Check that MetaMask can transact on `/rpc` and that the gateway rejects administrative methods. Test file upload, download and integrity verification with a wallet that owns a demo campaign.
