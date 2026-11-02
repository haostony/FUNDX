const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright");
const path = require("node:path");

const root = path.resolve(__dirname, "../../");
const account = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
let chain, vite, browser;

async function waitFor(url, predicate, label, timeout = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const response = await fetch(url); if (await predicate(response)) return; } catch {}
    await delay(500);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test("injected wallet connects and supports transaction rejection and approval", async (t) => {
  chain = spawn("npm", ["run", "chain"], { cwd: root, stdio: "ignore" });
  t.after(() => chain?.kill("SIGTERM"));
  const rpcStart = Date.now();
  let rpcReady = false;
  while (!rpcReady && Date.now() - rpcStart < 45_000) {
    try { const response=await fetch("http://127.0.0.1:8545",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_chainId",params:[]})}); rpcReady=response.ok && (await response.json()).result==="0x7a69"; } catch {}
    if (!rpcReady) await delay(500);
  }
  assert.ok(rpcReady, "Timed out waiting for Hardhat RPC");
  const deploy = spawnSync("npm", ["run", "deploy:local"], { cwd: root, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  vite = spawn("npm", ["run", "dev", "--prefix", "frontend", "--", "--host", "127.0.0.1", "--port", "5174", "--strictPort"], { cwd: root, stdio: "ignore" });
  t.after(() => vite?.kill("SIGTERM"));
  await waitFor("http://127.0.0.1:5174", async (r) => r.ok, "Vite dashboard");
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  t.after(() => browser?.close());
  const context = await browser.newContext();
  t.after(() => context.close());
  await context.addInitScript(({ accountAddress }) => {
    let rejectNext = false;
    window.ethereum = {
      request: async ({ method, params = [] }) => {
        if (method === "eth_chainId") return "0x7a69";
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [accountAddress];
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
        if (method === "eth_sendTransaction" && rejectNext) { rejectNext = false; throw Object.assign(new Error("User rejected transaction"), { code: 4001 }); }
        const response = await fetch("http://127.0.0.1:8545", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc:"2.0", id:1, method, params }) });
        const body = await response.json();
        if (body.error) throw Object.assign(new Error(body.error.message), body.error);
        return body.result;
      },
      on() {},
      rejectNextTransaction() { rejectNext = true; },
    };
  }, { accountAddress: account });
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:5174");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: /0xf39f/ }).waitFor();

  await page.evaluate(() => window.ethereum.rejectNextTransaction());
  await page.getByRole("button", { name: /Create campaign/ }).click();
  await page.locator("#campaign-title").fill("Wallet rejection test");
  await page.locator("#campaign-description").fill("Browser wallet test campaign.");
  await page.locator("#campaign-goal").fill("1");
  await page.getByRole("button", { name: "Create on-chain" }).click();
  await page.getByRole("status").filter({ hasText: "rejected in wallet" }).waitFor();

  await page.getByRole("button", { name: /Create campaign/ }).click();
  await page.locator("#campaign-title").fill("Wallet approval test");
  await page.locator("#campaign-description").fill("Approved browser wallet transaction.");
  await page.locator("#campaign-goal").fill("1");
  await page.getByRole("button", { name: "Create on-chain" }).click();
  await page.getByRole("status").filter({ hasText: "confirmed on the local chain" }).waitFor({ timeout: 30_000 });
  await page.getByRole("heading", { name: "Wallet approval test" }).waitFor();
  await context.close();
});
