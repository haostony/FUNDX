const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const { JsonRpcProvider, Contract, Interface } = require("ethers");
const { ensureSchema, persistBlock } = require("./schema.cjs");

async function main() {
  const envFile = path.resolve(__dirname, "../.env");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const chainId = BigInt(process.env.CHAIN_ID || "31337");
  const rpcUrl = process.env.RPC_URL || "http://127.0.0.1:8545";
  const deploymentPath = process.env.DEPLOYMENT_FILE || path.resolve(__dirname, "../../frontend/public/deployments", `${chainId}.json`);
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));
  const factoryAbi = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/public/contracts/factory-abi.json"), "utf8"));
  const campaignAbi = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/public/contracts/campaign-abi.json"), "utf8"));
  const factory = new Interface(factoryAbi), campaignInterface = new Interface(campaignAbi);
  const provider = new JsonRpcProvider(rpcUrl, Number(chainId));
  const pool = new Pool({ connectionString: process.env.DATABASE_URL || "postgres://fundx:fundx_local_only@localhost:5432/fundx" });
  await ensureSchema(pool);
  let start = Number(deployment.deploymentBlock || 0);
  console.log(`Indexing chain ${chainId} from block ${start}`);
  while (true) {
    const latest = await provider.getBlockNumber();
    const cursor = await pool.query("SELECT block_number, block_hash FROM indexer_cursor WHERE chain_id=$1", [chainId.toString()]);
    if (cursor.rowCount) {
      const actual = await provider.getBlock(Number(cursor.rows[0].block_number));
      if (!actual || actual.hash !== cursor.rows[0].block_hash) {
        await pool.query("BEGIN");
        try { await pool.query("DELETE FROM chain_events WHERE chain_id=$1", [chainId.toString()]); await pool.query("DELETE FROM indexed_blocks WHERE chain_id=$1", [chainId.toString()]); await pool.query("DELETE FROM campaigns WHERE chain_id=$1", [chainId.toString()]); await pool.query("DELETE FROM indexer_cursor WHERE chain_id=$1", [chainId.toString()]); await pool.query("COMMIT"); }
        catch (error) { await pool.query("ROLLBACK"); throw error; }
        start = Number(deployment.deploymentBlock || 0);
      } else start = Number(cursor.rows[0].block_number) + 1;
    }
    for (let number = start; number <= latest; number += 1) {
      const block = await provider.getBlock(number);
      if (!block) continue;
      const factoryLogs = await provider.getLogs({ address: deployment.factoryAddress, fromBlock: number, toBlock: number });
      for (const log of factoryLogs) {
        let parsed; try { parsed = factory.parseLog(log); } catch { continue; }
        if (parsed?.name !== "CampaignCreated") continue;
        const address = String(parsed.args.campaignAddress).toLowerCase();
        const contract = new Contract(address, campaignAbi, provider);
        const [creator,title,description,goalWei,fundingDeadline,state,totalRaised] = await Promise.all(["creator","title","description","goalWei","fundingDeadline","state","totalRaised"].map(m=>contract.getFunction(m).staticCall({blockTag:number})));
        await pool.query(`INSERT INTO campaigns(chain_id,address,creator,title,description,goal_wei,funding_deadline,state,total_raised,created_block)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(chain_id,address) DO UPDATE SET title=EXCLUDED.title,description=EXCLUDED.description`,
          [chainId.toString(),address,String(creator).toLowerCase(),title,description,goalWei.toString(),Number(fundingDeadline),Number(state),totalRaised.toString(),number]);
      }
      const known = await pool.query("SELECT address FROM campaigns WHERE chain_id=$1", [chainId.toString()]);
      const addresses = known.rows.map(row=>row.address);
      const logs = addresses.length ? await provider.getLogs({ address: addresses, fromBlock:number, toBlock:number }) : [];
      const decoded=[];
      for (const log of logs) { try { const ev=campaignInterface.parseLog(log); if(ev) decoded.push({address:log.address,transactionHash:log.transactionHash,index:log.index,name:ev.name,payload:Object.fromEntries(ev.fragment.inputs.map((input,i)=>[input.name,typeof ev.args[i]==="bigint"?ev.args[i].toString():String(ev.args[i])]))}); } catch {} }
      for (const row of known.rows) {
        const contract = new Contract(row.address, campaignAbi, provider);
        const [state,totalRaised] = await Promise.all([contract.state({blockTag:number}),contract.totalRaised({blockTag:number})]);
        await pool.query("UPDATE campaigns SET state=$3,total_raised=$4 WHERE chain_id=$1 AND address=$2",[chainId.toString(),row.address,Number(state),totalRaised.toString()]);
      }
      await persistBlock(pool,chainId.toString(),{number,hash:block.hash},[...factoryLogs.map(log=>({address:log.address,transactionHash:log.transactionHash,index:log.index,name:"CampaignCreated",payload:{data:log.data}})),...decoded]);
      if (number % 100 === 0) console.log(`Indexed through block ${number}`);
    }
    start=latest+1;
    await new Promise(resolve=>setTimeout(resolve,2000));
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
