const { readFile } = require("node:fs/promises");
const { JsonRpcProvider, NonceManager, Wallet, getAddress, parseEther } = require("ethers");

const methods = new Set([
  "eth_blockNumber", "eth_call", "eth_chainId", "eth_estimateGas", "eth_feeHistory",
  "eth_gasPrice", "eth_getBalance", "eth_getBlockByHash", "eth_getBlockByNumber",
  "eth_getCode", "eth_getLogs", "eth_getStorageAt", "eth_getTransactionByHash",
  "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_maxPriorityFeePerGas",
  "eth_sendRawTransaction", "net_version", "web3_clientVersion",
]);

async function readJson(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new Error("Request is too large.");
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function createDemoHandler(json) {
  const provider = new JsonRpcProvider(process.env.RPC_URL);
  const faucet = new NonceManager(new Wallet(process.env.FUNDX_FAUCET_KEY, provider));
  const claimAmount = "10";
  const amount = parseEther(claimAmount);
  const wallets = new Set();
  const sources = new Map();
  const rpcSources = new Map();
  let queue = Promise.resolve();

  function take(map, key, max, windowMs) {
    const now = Date.now();
    for (const [address, entry] of map) {
      if (entry.until <= now) map.delete(address);
    }
    let entry = map.get(key);
    if (!entry) {
      if (map.size >= 2048) return false;
      entry = { used: 0, until: now + windowMs };
      map.set(key, entry);
    }
    if (entry.used >= max) return false;
    entry.used++;
    return true;
  }

  async function rpc(req, res, source) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
      return res.end();
    }
    if (req.method !== "POST") return json(res, 405, { error: "Use POST." });
    if (!take(rpcSources, source, 480, 60_000)) return json(res, 429, { error: "RPC rate limit reached." });
    try {
      const body = await readJson(req, 128 * 1024);
      const batch = Array.isArray(body) ? body : [body];
      if (batch.length < 1 || batch.length > 25) return json(res, 400, { error: "Invalid RPC batch size." });
      const results = await Promise.all(batch.map(async request => {
        const id = request?.id;
        const fail = (code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
        if (request?.jsonrpc !== "2.0" || (typeof id !== "string" && typeof id !== "number") ||
            (request.params !== undefined && !Array.isArray(request.params))) return fail(-32600, "Invalid request");
        if (!methods.has(request.method)) return fail(-32601, "Method unavailable");
        if (request.method === "eth_getLogs") {
          const filter = request.params?.[0];
          const from = filter?.fromBlock;
          const to = filter?.toBlock;
          if (!filter?.blockHash && (to !== from) &&
              (!/^0x[0-9a-f]+$/i.test(from) || !/^0x[0-9a-f]+$/i.test(to) || BigInt(to) - BigInt(from) > 250n)) {
            return fail(-32602, "Use a block hash or a range of at most 250 blocks");
          }
        }
        try {
          const response = await fetch(process.env.RPC_URL, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id, method: request.method, params: request.params || [] }),
            signal: AbortSignal.timeout(8000),
          });
          return await response.json();
        } catch {
          return fail(-32000, "Demo chain did not respond");
        }
      }));
      json(res, 200, Array.isArray(body) ? results : results[0]);
    } catch {
      json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON or request size" } });
    }
  }

  return async (req, res, url) => {
    const source = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",").at(-1).trim();
    if (url.pathname === "/rpc") {
      await rpc(req, res, source);
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/demo/deployment") {
      res.setHeader("Cache-Control", "no-store");
      const [deployment, factoryAbi, campaignAbi] = await Promise.all([
        process.env.DEPLOYMENT_FILE,
        process.env.CONTRACT_ABI_DIR + "/factory-abi.json",
        process.env.CONTRACT_ABI_DIR + "/campaign-abi.json",
      ].map(async file => JSON.parse(await readFile(file, "utf8"))));
      json(res, 200, { deployment, factoryAbi, campaignAbi });
      return true;
    }
    if (req.method !== "POST" || url.pathname !== "/api/demo/faucet") return false;
    let address;
    try { address = getAddress((await readJson(req, 1024)).address); }
    catch { json(res, 400, { error: "Enter a valid wallet address." }); return true; }
    if (wallets.has(address)) {
      json(res, 429, { error: "This wallet already claimed funds on the current demo chain." });
      return true;
    }
    if (wallets.size >= 300 || !take(sources, source, 5, 60 * 60_000)) {
      json(res, 429, { error: "The demo faucet claim limit was reached. Try again later." });
      return true;
    }
    wallets.add(address);
    const transfer = queue.then(async () => {
      try {
        const tx = await faucet.sendTransaction({ to: address, value: amount, gasLimit: 21000 });
        json(res, 200, { hash: tx.hash, amount: claimAmount });
      } catch {
        faucet.reset();
        wallets.delete(address);
        json(res, 503, { error: "The demo faucet is temporarily unavailable." });
      }
    });
    queue = transfer.catch(() => {});
    await transfer;
    return true;
  };
}

module.exports = { createDemoHandler };
