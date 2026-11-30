const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { Wallet, parseEther } = require("ethers");
const { createDemoHandler } = require("../src/demo-api.cjs");

async function listen(server, t) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return "http://127.0.0.1:" + server.address().port;
}

test("demo RPC rejects privileged methods and the faucet funds a wallet only once", async t => {
  const upstreamMethods = [];
  const faucets = [];
  process.env.FUNDX_FAUCET_KEY = Wallet.createRandom().privateKey;
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    const results = (Array.isArray(body) ? body : [body]).map(call => {
      upstreamMethods.push(call.method);
      const resultsByMethod = {
        eth_chainId: "0x7a6a", eth_getTransactionCount: "0x0", eth_blockNumber: "0x1",
        eth_gasPrice: "0x3b9aca00", eth_maxPriorityFeePerGas: "0x3b9aca00",
      };
      if (call.method === "eth_getBlockByNumber") {
        return { jsonrpc: "2.0", id: call.id, result: {
          number: "0x1", timestamp: "0x1", gasLimit: "0x1c9c380", gasUsed: "0x0",
          difficulty: "0x0", hash: "0x" + "11".repeat(32), parentHash: "0x" + "00".repeat(32),
          miner: "0x" + "00".repeat(20), extraData: "0x", transactions: [], baseFeePerGas: "0x3b9aca00",
        } };
      }
      if (call.method === "eth_sendRawTransaction") {
        const transaction = require("ethers").Transaction.from(call.params[0]);
        faucets.push(transaction);
        return { jsonrpc: "2.0", id: call.id, result: transaction.hash };
      }
      return { jsonrpc: "2.0", id: call.id, result: resultsByMethod[call.method] ?? null };
    });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(Array.isArray(body) ? results : results[0]));
  });
  process.env.RPC_URL = await listen(upstream, t);
  const json = (res, code, data) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const handler = createDemoHandler(json);
  const origin = await listen(createServer((req, res) => handler(req, res, new URL(req.url, "http://localhost"))), t);
  const post = (path, body) => fetch(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const batch = ["eth_chainId", "hardhat_reset", "eth_sendTransaction", "evm_snapshot"]
    .map((method, id) => ({ jsonrpc: "2.0", method, id, params: [] }));
  const rpcResponse = await post("/rpc", batch);
  assert.equal(rpcResponse.status, 200);
  const [chain, ...blocked] = await rpcResponse.json();
  assert.equal(chain.result, "0x7a6a");
  assert.ok(blocked.every(result => result.error.code === -32601));
  assert.deepEqual(upstreamMethods, ["eth_chainId"]);

  const { address } = Wallet.createRandom();
  const claim = await post("/api/demo/faucet", { address });
  assert.equal(claim.status, 200);
  assert.equal((await claim.json()).amount, "10");
  assert.equal(faucets.length, 1);
  assert.equal(faucets[0].to, address);
  assert.equal(faucets[0].value, parseEther("10"));
  assert.equal((await post("/api/demo/faucet", { address })).status, 429);
});
