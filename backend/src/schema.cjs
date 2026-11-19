const SCHEMA = `
CREATE TABLE IF NOT EXISTS indexed_blocks (
  chain_id BIGINT NOT NULL, block_number BIGINT NOT NULL, block_hash TEXT NOT NULL,
  PRIMARY KEY (chain_id, block_number)
);
CREATE TABLE IF NOT EXISTS indexer_cursor (
  chain_id BIGINT PRIMARY KEY, block_number BIGINT NOT NULL, block_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS campaigns (
  chain_id BIGINT NOT NULL, address TEXT NOT NULL, creator TEXT NOT NULL, title TEXT NOT NULL,
  description TEXT NOT NULL, goal_wei NUMERIC(78,0) NOT NULL, funding_deadline BIGINT NOT NULL,
  state SMALLINT NOT NULL, total_raised NUMERIC(78,0) NOT NULL, created_block BIGINT NOT NULL,
  PRIMARY KEY (chain_id, address)
);
CREATE TABLE IF NOT EXISTS chain_events (
  chain_id BIGINT NOT NULL, contract_address TEXT NOT NULL, block_number BIGINT NOT NULL,
  block_hash TEXT NOT NULL, transaction_hash TEXT NOT NULL, log_index INTEGER NOT NULL,
  event_name TEXT NOT NULL, payload JSONB NOT NULL,
  PRIMARY KEY (chain_id, transaction_hash, log_index)
);
CREATE INDEX IF NOT EXISTS campaigns_search_idx ON campaigns USING GIN
  (to_tsvector('simple', title || ' ' || description));
CREATE INDEX IF NOT EXISTS events_campaign_block_idx ON chain_events (chain_id, contract_address, block_number);
`;

async function ensureSchema(pool) { await pool.query(SCHEMA); }

async function persistBlock(pool, chainId, block, logs, campaigns = []) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query("SELECT block_hash FROM indexed_blocks WHERE chain_id=$1 AND block_number=$2", [chainId, block.number]);
    if (existing.rowCount && existing.rows[0].block_hash !== block.hash) {
      await client.query("DELETE FROM chain_events WHERE chain_id=$1 AND block_number >= $2", [chainId, block.number]);
      await client.query("DELETE FROM indexed_blocks WHERE chain_id=$1 AND block_number >= $2", [chainId, block.number]);
      await client.query("DELETE FROM campaigns WHERE chain_id=$1 AND created_block >= $2", [chainId, block.number]);
    }
    for (const campaign of campaigns) {
      await client.query(`INSERT INTO campaigns(chain_id,address,creator,title,description,goal_wei,funding_deadline,state,total_raised,created_block)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(chain_id,address) DO UPDATE SET creator=EXCLUDED.creator,title=EXCLUDED.title,
          description=EXCLUDED.description,goal_wei=EXCLUDED.goal_wei,funding_deadline=EXCLUDED.funding_deadline,
          state=EXCLUDED.state,total_raised=EXCLUDED.total_raised,created_block=EXCLUDED.created_block`,
        [chainId,campaign.address.toLowerCase(),campaign.creator.toLowerCase(),campaign.title,campaign.description,
          campaign.goalWei.toString(),Number(campaign.fundingDeadline),Number(campaign.state),campaign.totalRaised.toString(),campaign.createdBlock]);
    }
    await client.query("INSERT INTO indexed_blocks(chain_id,block_number,block_hash) VALUES($1,$2,$3) ON CONFLICT(chain_id,block_number) DO UPDATE SET block_hash=EXCLUDED.block_hash", [chainId, block.number, block.hash]);
    for (const log of logs) {
      await client.query(`INSERT INTO chain_events(chain_id,contract_address,block_number,block_hash,transaction_hash,log_index,event_name,payload)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT(chain_id,transaction_hash,log_index) DO NOTHING`,
      [chainId, log.address.toLowerCase(), block.number, block.hash, log.transactionHash, log.index, log.name, JSON.stringify(log.payload)]);
    }
    await client.query("INSERT INTO indexer_cursor(chain_id,block_number,block_hash) VALUES($1,$2,$3) ON CONFLICT(chain_id) DO UPDATE SET block_number=EXCLUDED.block_number,block_hash=EXCLUDED.block_hash", [chainId, block.number, block.hash]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function resetChain(pool, chainId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const table of ["chain_events", "indexed_blocks", "campaigns", "indexer_cursor"]) {
      await client.query(`DELETE FROM ${table} WHERE chain_id=$1`, [chainId]);
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

module.exports = { SCHEMA, ensureSchema, persistBlock, resetChain };
