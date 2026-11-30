const { spawn } = require("node:child_process");
const { mkdir, readFile } = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { Wallet } = require("ethers");
const { Pool } = require("pg");
const { ensureSchema } = require("./schema.cjs");

const root = path.resolve(__dirname, "../..");
const contracts = path.join(root, "contracts");
const hardhat = require.resolve("hardhat/internal/cli/cli");
const children = new Set();
let stopping = false;

function start(script, args = [], cwd = root, stdio = "inherit") {
  const child = spawn(process.execPath, [script, ...args], { cwd, stdio });
  children.add(child);
  child.once("close", () => children.delete(child));
  return child;
}

function exitWhenDone(child, name) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve() : reject(new Error(name + " exited with code " + code)));
  });
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  process.exitCode = code;
  const deadline = setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
  }, 5000);
  deadline.unref();
}

function supervise(child, name) {
  child.once("error", () => {
    console.error(name + " failed to start");
    stop(1);
  });
  child.once("close", () => {
    if (stopping) return;
    console.error(name + " stopped unexpectedly");
    stop(1);
  });
}

async function main() {
  if (!process.env.DATABASE_URL || !process.env.FRONTEND_ORIGIN ||
      !process.env.SUPABASE_URL || !process.env.SUPABASE_STORAGE_KEY) {
    throw new Error("Configure DATABASE_URL, FRONTEND_ORIGIN, SUPABASE_URL and SUPABASE_STORAGE_KEY.");
  }
  const publicRoot = path.join(root, "backend/data/hosted");
  await mkdir(publicRoot, { recursive: true });
  Object.assign(process.env, {
    FUNDX_HOSTED: "1",
    CHAIN_ID: "31338",
    RPC_URL: "http://127.0.0.1:8545",
    FUNDX_PUBLIC_DIR: publicRoot,
    DEPLOYMENT_FILE: path.join(publicRoot, "deployments/31338.json"),
    CONTRACT_ABI_DIR: path.join(publicRoot, "contracts"),
    FUNDX_DEPLOYER_KEY: Wallet.createRandom().privateKey,
    FUNDX_FAUCET_KEY: Wallet.createRandom().privateKey,
  });

  const chain = start(hardhat, ["node", "--hostname", "127.0.0.1"], contracts, "ignore");
  // Suppress Hardhat console output because it prints configured private keys.
  supervise(chain, "Hardhat");
  let ready = false;
  for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
    try {
      const response = await fetch(process.env.RPC_URL, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        signal: AbortSignal.timeout(1000),
      });
      ready = (await response.json()).result === "0x7a6a";
    } catch { /* The node is still starting. */ }
    if (ready) break;
    await delay(500);
  }
  if (!ready) throw new Error("Hardhat did not start on the demo chain.");
  await exitWhenDone(start(hardhat, ["run", "--no-compile", "scripts/deploy.cjs", "--network", "hosted"], contracts), "Factory deployment");
  await readFile(process.env.DEPLOYMENT_FILE);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  try {
    await ensureSchema(pool);
  } finally {
    await pool.end();
  }
  if (stopping) return;
  supervise(start(path.join(__dirname, "indexer.cjs")), "Indexer");
  supervise(start(path.join(__dirname, "server.cjs")), "API");
}

process.once("SIGTERM", () => stop(0));
process.once("SIGINT", () => stop(0));
main().catch(error => {
  if (!stopping) console.error("FUNDX hosted startup:", error.code || error.message);
  stop(1);
});
