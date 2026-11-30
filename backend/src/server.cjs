const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const envFile = path.resolve(__dirname, "../.env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const { createEvidenceHandler } = require("./evidence.cjs");
const { chainUploadAuthorizer } = require("./evidence-auth.cjs");
const hosted = process.env.FUNDX_HOSTED === "1";
const demoHandler = hosted ? require("./demo-api.cjs").createDemoHandler(jsonReply) : null;
const evidence = createEvidenceHandler({ directory:process.env.EVIDENCE_DIR || path.resolve(__dirname, "../data/evidence"), authorize:chainUploadAuthorizer(), storage: hosted ? require("./evidence-storage.cjs").supabaseStorage({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_STORAGE_KEY, bucket: process.env.SUPABASE_EVIDENCE_BUCKET || "evidence" }) : undefined });
const pool = new Pool({ connectionString:process.env.DATABASE_URL || "postgres://fundx:fundx_local_only@localhost:5432/fundx" });
function jsonReply(res, status, body) { res.writeHead(status, {"Content-Type":"application/json"}); res.end(JSON.stringify(body)); }
const json = jsonReply;

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.FRONTEND_ORIGIN || "http://localhost:5173");
  const url = new URL(req.url, "http://localhost");
  if (demoHandler) {
    try { if (await demoHandler(req, res, url)) return; }
    catch { json(res, 503, { error: "Demo service is starting or temporarily unavailable." }); return; }
  }
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Fundx-Chain, X-Fundx-Factory, X-Fundx-Campaign, X-Fundx-Milestone, X-Fundx-Hash, X-Fundx-Size, X-Fundx-Issued, X-Fundx-Signature");
    res.writeHead(204); res.end(); return;
  }
  if (await evidence(req, res)) return;
  const activity = url.pathname.match(/^\/api\/campaigns\/(0x[0-9a-fA-F]{40})\/events$/);
  if (!["/health", "/api/campaigns"].includes(url.pathname) && !activity) { json(res, 404, {error:"Not found"}); return; }
  if (req.method !== "GET") { res.setHeader("Allow", "GET, OPTIONS"); json(res, 405, {error:"Method not allowed"}); return; }
  if (url.pathname === "/health") {
    try { await pool.query("SELECT 1"); json(res, 200, {ok:true}); }
    catch (error) { console.error("Database health check failed:", error); json(res, 503, {ok:false}); }
    return;
  }
  const chainParam = url.searchParams.get("chainId") ?? process.env.CHAIN_ID ?? "31337";
  const chainId = Number(chainParam);
  const stateParam = url.searchParams.get("state");
  const state = stateParam === null || stateParam === "" ? null : Number(stateParam);
  if (!/^\d+$/.test(chainParam) || !Number.isSafeInteger(chainId) || chainId <= 0
    || (state !== null && (!/^[0-3]$/.test(stateParam) || !Number.isInteger(state)))) {
    json(res, 400, {error:"Invalid chain ID or campaign state"}); return;
  }
  try {
    if (activity) {
      const result = await pool.query("SELECT block_number,event_name,payload,transaction_hash FROM chain_events WHERE chain_id=$1 AND contract_address=$2 ORDER BY block_number DESC,log_index DESC LIMIT 100", [chainId, activity[1].toLowerCase()]);
      json(res, 200, {events:result.rows});
    } else {
      const q = url.searchParams.get("q") || "";
      const client = await pool.connect();
      try {
        // Projection and cursor must come from the same committed snapshot.
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const result = await client.query(`SELECT chain_id,address,creator,title,description,goal_wei,funding_deadline,state,total_raised
          FROM campaigns WHERE chain_id=$4 AND ($1='' OR to_tsvector('simple',title||' '||description) @@ plainto_tsquery('simple',$1)
          OR address ILIKE $2 OR creator ILIKE $2) AND ($3::smallint IS NULL OR state=$3) ORDER BY created_block DESC,address LIMIT 100`, [q,`%${q}%`,state,chainId]);
        const cursor = await client.query("SELECT block_number,block_hash FROM indexer_cursor WHERE chain_id=$1", [chainId]);
        await client.query("COMMIT");
        json(res, 200, {chainId,indexedThrough:cursor.rowCount ? Number(cursor.rows[0].block_number) : -1,indexedHash:cursor.rows[0]?.block_hash ?? "",campaigns:result.rows});
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    }
  } catch (error) { console.error("Campaign query failed:", error); json(res, 503, {error:"Campaign index unavailable"}); }
});
const port = Number(process.env.PORT || process.env.API_PORT || 3000);
server.listen(port, "0.0.0.0", () => console.log(`FUNDX index API listening on :${port}`));
