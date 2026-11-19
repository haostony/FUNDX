const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const { JsonRpcProvider, Contract, Interface } = require("ethers");
const { ensureSchema, persistBlock, resetChain } = require("./schema.cjs");

async function main() {
  const envFile = path.resolve(__dirname, "../.env");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const chainId = BigInt(process.env.CHAIN_ID || "31337");
  const deploymentPath = process.env.DEPLOYMENT_FILE || path.resolve(__dirname, "../../frontend/public/deployments", `${chainId}.json`);
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));
  if (BigInt(deployment.chainId) !== chainId) throw new Error("Indexer deployment chain does not match CHAIN_ID");
  const abiDirectory = process.env.CONTRACT_ABI_DIR || path.resolve(__dirname, "../../frontend/public/contracts");
  const factoryAbi = JSON.parse(fs.readFileSync(path.join(abiDirectory, "factory-abi.json"), "utf8"));
  const campaignAbi = JSON.parse(fs.readFileSync(path.join(abiDirectory, "campaign-abi.json"), "utf8"));
  const factoryInterface = new Interface(factoryAbi), campaignInterface = new Interface(campaignAbi);
  const provider = new JsonRpcProvider(process.env.RPC_URL || "http://127.0.0.1:8545");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL || "postgres://fundx:fundx_local_only@localhost:5432/fundx" });
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    if ((await provider.getNetwork()).chainId !== chainId) throw new Error("Indexer RPC chain does not match CHAIN_ID");
    await ensureSchema(pool);
    console.log(`Indexing chain ${chainId} from block ${deployment.deploymentBlock || 0}`);
    while (!stopping) {
      const latest = await provider.getBlockNumber();
      const cursor = await pool.query("SELECT block_number, block_hash FROM indexer_cursor WHERE chain_id=$1", [chainId.toString()]);
      let start = Number(deployment.deploymentBlock || 0);
      if (cursor.rowCount) {
        const actual = await provider.getBlock(Number(cursor.rows[0].block_number));
        if (!actual || actual.hash !== cursor.rows[0].block_hash) await resetChain(pool, chainId.toString());
        else start = Number(cursor.rows[0].block_number) + 1;
      }
      for (let number = start; number <= latest && !stopping; number += 1) {
        const block = await provider.getBlock(number);
        if (!block) break; // Do not advance the cursor past an unavailable block.
        const known = await pool.query("SELECT address,created_block FROM campaigns WHERE chain_id=$1", [chainId.toString()]);
        const addresses = new Map(known.rows.map(row => [row.address, Number(row.created_block)]));
        const factoryLogs = await provider.getLogs({ address:deployment.factoryAddress, fromBlock:number, toBlock:number });
        const decoded = [];
        for (const log of factoryLogs) {
          const event = factoryInterface.parseLog(log);
          if (event?.name === "CampaignCreated") {
            addresses.set(String(event.args.campaignAddress).toLowerCase(), number);
            decoded.push(decodeLog(log, event));
          }
        }
        const projections = await Promise.all([...addresses].map(async ([address, createdBlock]) => {
          const contract = new Contract(address, campaignAbi, provider);
          const [creator,title,description,goalWei,fundingDeadline,state,totalRaised] = await Promise.all(
            ["creator","title","description","goalWei","fundingDeadline","state","totalRaised"].map(method => contract.getFunction(method).staticCall({ blockTag:number })));
          return { address, creator, title, description, goalWei, fundingDeadline, state, totalRaised, createdBlock };
        }));
        const logs = addresses.size ? await provider.getLogs({ address:[...addresses.keys()], fromBlock:number, toBlock:number }) : [];
        for (const log of logs) {
          const event = campaignInterface.parseLog(log);
          if (event) decoded.push(decodeLog(log, event));
        }
        // Reject a block that changed while RPC reads were in flight.
        const canonical = await provider.getBlock(number);
        if (!canonical || canonical.hash !== block.hash || [...factoryLogs, ...logs].some(log => log.blockHash !== block.hash)) break;
        // Metadata, financial projection, events, block and cursor share one DB transaction.
        await persistBlock(pool, chainId.toString(), block, decoded, projections);
        if (number % 100 === 0) console.log(`Indexed through block ${number}`);
      }
      if (!stopping) await new Promise(resolve => setTimeout(resolve, Math.max(25, Number(process.env.INDEX_POLL_MS) || 2000)));
    }
  } finally {
    provider.destroy();
    await pool.end();
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
  }
}

function decodeLog(log, event) {
  return { address:log.address, transactionHash:log.transactionHash, index:log.index, name:event.name,
    payload:Object.fromEntries(event.fragment.inputs.map((input, i) => [input.name, String(event.args[i])])) };
}
main().catch(error => { console.error(error); process.exitCode = 1; });
