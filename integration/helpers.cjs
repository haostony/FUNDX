const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { Pool } = require("pg");
const { JsonRpcProvider, ContractFactory, Contract, HDNodeWallet, getBytes, parseEther } = require("ethers");
const { chromium } = require("playwright");
const { digest, uploadMessage } = require("../backend/src/evidence.cjs");
const root = path.resolve(__dirname, "..");
const mnemonic = "test test test test test test test test test test test junk";
const wallets = Array.from({ length: 4 }, (_, i) => HDNodeWallet.fromPhrase(mnemonic, undefined, `m/44'/60'/0'/0/${i}`));

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function until(label, predicate, timeout = 20_000) {
  let last;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { if (await predicate()) return; } catch (error) { last = error; }
    await delay(100);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ""}`);
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  let timer;
  try {
    await Promise.race([exited, new Promise(resolve => { timer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 5000); })]);
    if (child.exitCode === null && child.signalCode === null) await exited;
  } finally { clearTimeout(timer); }
}

async function applicationFixture(t) {
  assert.ok(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL must point to a disposable PostgreSQL database; full-stack tests never skip database coverage");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "fundx-application-"));
  const schema = `app_${process.pid}_${Date.now()}`;
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const scoped = new URL(process.env.TEST_DATABASE_URL);
  scoped.searchParams.set("options", `${scoped.searchParams.get("options") || ""} -c search_path=${schema}`.trim());
  const db = new Pool({ connectionString: scoped.toString() });
  const services = new Map();
  const logDirectory = path.join(root, "test-results", `application-${schema}`);
  await fs.mkdir(logDirectory, { recursive: true });
  let browser, provider;
  const contexts = [];
  t.after(async () => {
    await Promise.all(contexts.map(async (context, i) => {
      try { await context.tracing.stop({ path: path.join(logDirectory, `browser-${i}.zip`) }); } catch {}
      await context.close();
    }));
    await browser?.close();
    await Promise.all([...services.values()].map(stop));
    provider?.destroy();
    await db.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
    await fs.rm(temp, { recursive: true, force: true });
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const [chainPort, apiPort, uiPort] = await Promise.all([unusedPort(), unusedPort(), unusedPort()]);
  const rpcUrl = `http://127.0.0.1:${chainPort}`;
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const uiUrl = `http://127.0.0.1:${uiPort}`;
  const publicDir = path.join(temp, "public");
  const evidenceDir = path.join(temp, "evidence");
  const abiDir = path.join(publicDir, "contracts");
  const deploymentFile = path.join(publicDir, "deployments/31337.json");
  await fs.mkdir(abiDir, { recursive: true });
  await fs.mkdir(path.dirname(deploymentFile), { recursive: true });
  const env = { ...process.env, DATABASE_URL: scoped.toString(), CHAIN_ID: "31337", RPC_URL: rpcUrl,
    LOCAL_RPC_URL: rpcUrl, VITE_RPC_URL: rpcUrl, VITE_CHAIN_ID: "31337", API_PORT: String(apiPort),
    API_PROXY_URL: apiUrl, FRONTEND_ORIGIN: uiUrl, FUNDX_PUBLIC_DIR: publicDir,
    CONTRACT_ABI_DIR: abiDir, DEPLOYMENT_FILE: deploymentFile, EVIDENCE_DIR: evidenceDir, INDEX_POLL_MS: "100" };
  function launch(name, file, args = [], cwd = root) {
    const child = spawn(process.execPath, [file, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    const logFile = path.join(logDirectory, `${name}.log`);
    child.on("error", error => { fs.appendFile(logFile, `${error.stack}\n`).catch(() => {}); });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { fs.appendFile(logFile, data).catch(() => {}); });
    services.set(name, child);
    return child;
  }
  launch("chain", path.join(root, "node_modules/hardhat/internal/cli/bootstrap.js"), ["node", "--hostname", "127.0.0.1", "--port", String(chainPort)], path.join(root, "contracts"));
  provider = new JsonRpcProvider(rpcUrl, 31337, { cacheTimeout: -1 });
  provider.pollingInterval = 50;
  await until("isolated local blockchain", async () => (await provider.getNetwork()).chainId === 31337n);
  const factoryArtifact = JSON.parse(await fs.readFile(path.join(root, "contracts/artifacts/src/CampaignFactory.sol/CampaignFactory.json"), "utf8"));
  const campaignArtifact = JSON.parse(await fs.readFile(path.join(root, "contracts/artifacts/src/Campaign.sol/Campaign.json"), "utf8"));
  const signers = await Promise.all(wallets.map(wallet => provider.getSigner(wallet.address)));
  const factory = await new ContractFactory(factoryArtifact.abi, factoryArtifact.bytecode, signers[0]).deploy();
  const receipt = await factory.deploymentTransaction().wait();
  const factoryAddress = await factory.getAddress();
  await fs.writeFile(deploymentFile, JSON.stringify({ chainId: "31337", factoryAddress, networkName: "Hardhat Local", deploymentBlock: receipt.blockNumber }));
  await fs.writeFile(path.join(abiDir, "factory-abi.json"), JSON.stringify(factoryArtifact.abi));
  await fs.writeFile(path.join(abiDir, "campaign-abi.json"), JSON.stringify(campaignArtifact.abi));

  const startIndexer = () => launch("indexer", path.join(root, "backend/src/indexer.cjs"));
  const stopIndexer = () => stop(services.get("indexer"));
  const startApi = async () => {
    launch("api", path.join(root, "backend/src/server.cjs"));
    await until("API and PostgreSQL health", async () => (await fetch(`${apiUrl}/health`)).status === 200);
  };
  const stopApi = () => stop(services.get("api"));
  startIndexer();
  await until("PostgreSQL schema initialized", async () => Boolean((await db.query("SELECT to_regclass('campaigns') AS name")).rows[0].name));
  await startApi();
  launch("vite", path.join(root, "node_modules/vite/bin/vite.js"), ["--host", "127.0.0.1", "--port", String(uiPort), "--strictPort"], path.join(root, "frontend"));
  await until("frontend and deployment files", async () => (await fetch(`${uiUrl}/deployments/31337.json`)).status === 200);
  async function api(endpoint) {
    const response = await fetch(apiUrl + endpoint);
    assert.equal(response.status, 200, `${endpoint}: ${await response.clone().text()}`);
    return response.json();
  }
  async function caughtUp() {
    const height = await provider.getBlockNumber();
    await until(`index cursor at block ${height}`, async () => {
      const result = await api("/api/campaigns");
      const block = await provider.getBlock(result.indexedThrough);
      return result.indexedThrough >= height && result.indexedHash === block?.hash;
    });
  }
  async function create(title, { allocations = [10_000], goal = parseEther("1"), days = 7, description = `${title} saffron community project` } = {}) {
    const latest = await provider.getBlock("latest");
    const count = await factory.campaignCount();
    await (await factory.createCampaignWithDescription(title, description, goal, latest.timestamp + days * 86400 + 1,
      allocations.map((_, i) => `Deliverable ${i + 1}`), allocations)).wait();
    return new Contract(await factory.campaignAt(count), campaignArtifact.abi, signers[0]);
  }
  const tx = async operation => (await operation).wait();
  const fund = async (campaign, a = parseEther("0.4"), b = parseEther("0.6")) => {
    await tx(campaign.connect(signers[1]).contribute({ value: a }));
    await tx(campaign.connect(signers[2]).contribute({ value: b }));
  };
  async function submit(campaign) {
    const { keccak256, toUtf8Bytes } = require("ethers");
    const uri = "https://example.test/integration-evidence";
    await tx(campaign.submitMilestone(uri, keccak256(toUtf8Bytes(uri))));
  }
  async function upload(campaign, bytes, { wallet = wallets[0], fields = {}, signature } = {}) {
    const info = { chainId:"31337", factory:factoryAddress, campaign:await campaign.getAddress(), milestone:Number(await campaign.currentMilestoneIndex()), hash:digest(bytes), size:bytes.length, issued:Date.now(), ...fields };
    const headers = Object.fromEntries(Object.entries(info).map(([key, value]) => [`x-fundx-${key === "chainId" ? "chain" : key}`, String(value)]));
    headers["x-fundx-signature"] = signature || await wallet.signMessage(uploadMessage(info));
    return fetch(`${apiUrl}/api/evidence`, { method:"POST", headers, body:bytes });
  }
  async function openBrowser() {
    browser ||= await chromium.launch({ headless:true, ...(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH } : {}) });
    const context = await browser.newContext();
    contexts.push(context);
    await context.tracing.start({ screenshots:true, snapshots:true, sources:true });
    await context.exposeFunction("signIntegrationMessage", (hex, address) => {
      const wallet = wallets.find(wallet => wallet.address.toLowerCase() === address.toLowerCase());
      assert.ok(wallet, "Unknown integration wallet");
      return wallet.signMessage(getBytes(hex));
    });
    await context.addInitScript(({ addresses, rpcUrl }) => {
      let account = addresses[0], chain = "0x7a69", reject = false;
      const listeners = {};
      window.ethereum = {
        on: (name, listener) => { (listeners[name] ||= []).push(listener); },
        setAccount: address => { account = address; (listeners.accountsChanged || []).forEach(listener => listener(address ? [address] : [])); },
        setChain: value => { chain = value; (listeners.chainChanged || []).forEach(listener => listener(value)); },
        rejectNext: () => { reject = true; },
        request: async ({ method, params = [] }) => {
          if (method === "eth_chainId") return chain;
          if (method === "eth_accounts" || method === "eth_requestAccounts") return account ? [account] : [];
          if (method === "wallet_switchEthereumChain") { chain = params[0].chainId; return null; }
          if (method === "wallet_addEthereumChain") return null;
          if ((method === "eth_sendTransaction" || method === "personal_sign") && reject) { reject = false; throw Object.assign(new Error("Rejected in test wallet"), { code:4001 }); }
          if (method === "personal_sign") return window.signIntegrationMessage(params[0], params[1]);
          const response = await fetch(rpcUrl, { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({jsonrpc:"2.0", id:1, method, params}) });
          const result = await response.json();
          if (result.error) throw Object.assign(new Error(result.error.message), result.error);
          return result.result;
        },
      };
    }, { addresses:wallets.map(wallet => wallet.address), rpcUrl });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on("pageerror", error => { fs.appendFile(path.join(logDirectory, "page-errors.log"), `${error.stack}\n`).catch(() => {}); });
    await page.goto(uiUrl);
    await page.getByRole("button", { name:"Connect wallet" }).click();
    await page.getByRole("button", { name:/^0xf39f/i }).waitFor();
    return page;
  }
  async function refresh(page) {
    await page.getByRole("button", { name:"Refresh", exact:true }).click();
  }
  async function account(page, index) {
    await page.evaluate(address => window.ethereum.setAccount(address), wallets[index].address);
    await page.getByRole("button", { name:new RegExp(`^${wallets[index].address.slice(0,6)}`, "i") }).waitFor();
  }
  async function confirmed(page, label) {
    await page.locator("#transaction-status").filter({ hasText:`${label}: confirmed` }).waitFor();
  }
  return { root, temp, db, services, apiUrl, uiUrl, publicDir, evidenceDir, logDirectory, provider, factory, factoryAddress,
    signers, wallets, create, tx, fund, submit, upload, api, caughtUp, startIndexer, stopIndexer, startApi, stopApi, openBrowser, refresh, account, confirmed };
}
module.exports = { applicationFixture, until, delay, wallets };
