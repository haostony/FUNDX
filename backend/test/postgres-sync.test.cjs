const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { ensureSchema, persistBlock } = require("../src/schema.cjs");

test("PostgreSQL persists events atomically, resumes its cursor, deduplicates replay, and replaces a reorged block", async () => {
  assert.ok(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is required; the PostgreSQL integration test must not be skipped");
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

    await assert.rejects(persistBlock(pool,chainId,{number:2,hash:"0xccc"},[
      {...event,transactionHash:"0xinvalid-index",index:2_147_483_648},
    ]));
    result=await pool.query("SELECT block_number,block_hash FROM indexer_cursor WHERE chain_id=$1",[chainId]);
    assert.deepEqual(result.rows.map(row=>[Number(row.block_number),row.block_hash]),[[1,"0xbbb"]]);
    result=await pool.query("SELECT count(*)::int AS count FROM indexed_blocks WHERE chain_id=$1 AND block_number=2",[chainId]);
    assert.equal(result.rows[0].count,0);

    const vote={...event,transactionHash:"0xvote",name:"VoteCast",payload:{weight:"12"}};
    await persistBlock(pool,chainId,{number:2,hash:"0xccc"},[vote]);
    await persistBlock(pool,chainId,{number:2,hash:"0xccc"},[vote]);
    const resumedPool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
    try {
      const cursor=await resumedPool.query("SELECT block_number,block_hash FROM indexer_cursor WHERE chain_id=$1",[chainId]);
      assert.equal(Number(cursor.rows[0].block_number),2);
      assert.equal(cursor.rows[0].block_hash,"0xccc");
      const events=await resumedPool.query("SELECT event_name,count(*)::int AS count FROM chain_events WHERE chain_id=$1 GROUP BY event_name ORDER BY event_name",[chainId]);
      assert.deepEqual(events.rows.map(row=>[row.event_name,row.count]),[["ContributionReceived",1],["VoteCast",1]]);
    }
    finally { await resumedPool.end(); }
  } finally { await pool.query("DELETE FROM chain_events WHERE chain_id=$1",[chainId]); await pool.query("DELETE FROM indexed_blocks WHERE chain_id=$1",[chainId]); await pool.query("DELETE FROM indexer_cursor WHERE chain_id=$1",[chainId]); await pool.end(); }
});
