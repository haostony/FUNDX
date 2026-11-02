const test = require("node:test");
const assert = require("node:assert/strict");
const { persistBlock } = require("../src/schema.cjs");

test("event persistence is idempotent and rewinds rows when a block is replaced", async () => {
  const calls = [];
  let blockHash = "0xold";
  const client = { query: async (sql, args=[]) => { calls.push({sql,args}); if (sql.startsWith("SELECT")) return {rowCount:1,rows:[{block_hash:blockHash}]}; if (sql.startsWith("INSERT INTO indexed_blocks")) blockHash=args[2]; return {rowCount:1,rows:[]}; }, release() {} };
  const pool = { connect: async () => client };
  const event = {address:"0xabc",transactionHash:"0xtx",index:0,name:"ContributionReceived",payload:{amount:"5"}};
  await persistBlock(pool,31337,{number:7,hash:"0xold"},[event]);
  await persistBlock(pool,31337,{number:7,hash:"0xnew"},[event,event]);
  assert.equal(calls.filter(c=>c.sql.includes("ON CONFLICT(chain_id,transaction_hash,log_index) DO NOTHING")).length,3);
  assert.ok(calls.some(c=>c.sql.startsWith("DELETE FROM chain_events")));
  assert.ok(calls.some(c=>c.sql==="COMMIT"));
});
