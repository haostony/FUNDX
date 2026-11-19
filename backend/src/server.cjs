const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const envFile = path.resolve(__dirname, "../.env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const { createEvidenceHandler } = require("./evidence.cjs");
const { chainUploadAuthorizer } = require("./evidence-auth.cjs");
const evidence = createEvidenceHandler({ directory: process.env.EVIDENCE_DIR || path.resolve(__dirname, "../data/evidence"), authorize: chainUploadAuthorizer() });
const pool = new Pool({ connectionString: process.env.DATABASE_URL || "postgres://fundx:fundx_local_only@localhost:5432/fundx" });
const server = http.createServer(async (req,res) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.FRONTEND_ORIGIN || "http://localhost:5173");
  res.setHeader("Content-Type","application/json");
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Fundx-Chain, X-Fundx-Factory, X-Fundx-Campaign, X-Fundx-Milestone, X-Fundx-Hash, X-Fundx-Size, X-Fundx-Issued, X-Fundx-Signature");
    res.writeHead(204); res.end(); return;
  }
  if (await evidence(req, res)) return;
  if (req.url === "/health") { try { await pool.query("SELECT 1"); res.end(JSON.stringify({ok:true})); } catch(error) { console.error("Database health check failed:",error); res.statusCode=503; res.end(JSON.stringify({ok:false})); } return; }
  const activity = req.url?.match(/^\/api\/campaigns\/(0x[0-9a-fA-F]{40})\/events(?:\?.*)?$/);
  if (activity) {
    try { const chainId=Number(process.env.CHAIN_ID||31337); const result=await pool.query("SELECT block_number,event_name,payload,transaction_hash FROM chain_events WHERE chain_id=$1 AND contract_address=$2 ORDER BY block_number DESC,log_index DESC LIMIT 100",[chainId,activity[1].toLowerCase()]); res.end(JSON.stringify({events:result.rows})); }
    catch(error) { console.error("Campaign activity query failed:",error); res.statusCode=503; res.end(JSON.stringify({error:"Campaign activity unavailable"})); } return;
  }
  if (req.url?.startsWith("/api/campaigns")) {
    try { const url=new URL(req.url,"http://localhost"); const q=url.searchParams.get("q")||""; const state=url.searchParams.get("state"); const chainId=Number(url.searchParams.get("chainId")||process.env.CHAIN_ID||31337); if(!Number.isSafeInteger(chainId)||chainId<=0) throw new Error("Invalid chain ID"); const [result,cursor]=await Promise.all([pool.query(`SELECT chain_id,address,creator,title,description,goal_wei,funding_deadline,state,total_raised FROM campaigns WHERE chain_id=$4 AND ($1='' OR to_tsvector('simple',title||' '||description) @@ plainto_tsquery('simple',$1) OR address ILIKE $2 OR creator ILIKE $2) AND ($3::smallint IS NULL OR state=$3) ORDER BY created_block DESC LIMIT 100`,[q,`%${q}%`,state===""||state===null?null:Number(state),chainId]),pool.query("SELECT block_number,block_hash FROM indexer_cursor WHERE chain_id=$1",[chainId])]); res.end(JSON.stringify({chainId,indexedThrough:cursor.rowCount?Number(cursor.rows[0].block_number):-1,indexedHash:cursor.rows[0]?.block_hash??"",campaigns:result.rows})); }
    catch(error) { console.error("Campaign index query failed:",error); res.statusCode=503; res.end(JSON.stringify({error:"Campaign index unavailable"})); } return;
  }
  res.statusCode=404; res.end(JSON.stringify({error:"Not found"}));
});
server.listen(Number(process.env.API_PORT||3000),"0.0.0.0",()=>console.log("FUNDX index API listening on :3000"));
