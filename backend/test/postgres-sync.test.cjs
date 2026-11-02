const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { ensureSchema, persistBlock } = require("../src/schema.cjs");

test("PostgreSQL event sync tolerates duplicates and replaces reorged block data", {skip:!process.env.TEST_DATABASE_URL}, async () => {
  const pool = new Pool({connectionString:process.env.TEST_DATABASE_URL});
  const chainId = 900000 + Math.floor(Math.random()*90000);
  try {
    await ensureSchema(pool);
    const event = {address:"0xabc",transactionHash:"0xtx",index:0,name:"ContributionReceived",payload:{amount:"12"}};
    await persistBlock(pool,chainId,{number:1,hash:"0xaaa"},[event,event]);
    let result=await pool.query("SELECT count(*)::int AS count FROM chain_events WHERE chain_id=$1",[chainId]);
    assert.equal(result.rows[0].count,1);
    await persistBlock(pool,chainId,{number:1,hash:"0xbbb"},[{...event,transactionHash:"0xreplacement"}]);
    result=await pool.query("SELECT transaction_hash FROM chain_events WHERE chain_id=$1",[chainId]);
    assert.deepEqual(result.rows.map(row=>row.transaction_hash),["0xreplacement"]);
    const resumedPool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
    try { const cursor=await resumedPool.query("SELECT block_number,block_hash FROM indexer_cursor WHERE chain_id=$1",[chainId]); assert.equal(cursor.rows[0].block_hash,"0xbbb"); }
    finally { await resumedPool.end(); }
  } finally { await pool.query("DELETE FROM chain_events WHERE chain_id=$1",[chainId]); await pool.query("DELETE FROM indexed_blocks WHERE chain_id=$1",[chainId]); await pool.query("DELETE FROM indexer_cursor WHERE chain_id=$1",[chainId]); await pool.end(); }
});
