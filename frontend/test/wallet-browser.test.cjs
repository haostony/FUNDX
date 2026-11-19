const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright");
const path = require("node:path");

const root = path.resolve(__dirname, "../../");
const contracts = path.join(root, "contracts");
const frontend = path.join(root, "frontend");
const hardhatCli = path.join(root, "node_modules", "hardhat", "internal", "cli", "bootstrap.js");
const viteCli = path.join(root, "node_modules", "vite", "bin", "vite.js");
const accounts = [
  "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
];
let chain, vite, browser, api;
let context, page, traceStarted = false;

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitFor(url, predicate, label, timeout = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const response = await fetch(url); if (await predicate(response)) return; } catch {}
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function rpc(url, method, params = []) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json();
  if (!response.ok || body.error) throw new Error(body.error?.message ?? `RPC ${method} failed`);
  return body.result;
}

async function createCampaign(page, title, { holdForWalletApproval = false, milestoneCount = 3 } = {}) {
  await page.getByRole("button", { name: /Create campaign/ }).click();
  await page.locator("#campaign-title").fill(title);
  await page.locator("#campaign-description").fill(`${title} browser E2E fixture.`);
  await page.locator("#campaign-goal").fill("1");
  await page.locator("#milestone-count").selectOption(String(milestoneCount));
  assert.equal(await page.locator("#milestone-inputs .milestone-input-row").count(), milestoneCount);
  if (holdForWalletApproval) await page.evaluate(() => window.ethereum.holdNextTransaction());
  await page.getByRole("button", { name: "Create on-chain" }).click();
  if (holdForWalletApproval) {
    await page.locator("#transaction-status").filter({ hasText: "confirm the transaction in your wallet" }).waitFor();
    await page.evaluate(() => window.ethereum.waitForHeldTransaction());
    await page.evaluate(() => window.ethereum.approveHeldTransaction());
  }
  await page.waitForFunction(() => {
    const status = document.querySelector("#transaction-status")?.textContent ?? "";
    return status.includes("Create campaign: confirmed") || status.includes("Create campaign: failed") || status.includes("Create campaign: Request rejected");
  }, null, { timeout: 30_000 }).catch(async () => {
    const status = await page.locator("#transaction-status").textContent();
    assert.fail(`Campaign creation did not finish. Last status: ${status}`);
  });
  assert.match(await page.locator("#transaction-status").textContent(), /Create campaign: confirmed/);
  const card = page.locator(".chain-card").filter({ hasText: title });
  await card.waitFor();
  return card;
}

async function switchAccount(page, address) {
  await page.evaluate((account) => window.ethereum.setAccount(account), address);
  await page.getByRole("button", { name: new RegExp(`^${address.slice(0, 6)}`) }).waitFor();
}

async function contribute(page, title, address, amount) {
  await switchAccount(page, address);
  const card = page.locator(".chain-card").filter({ hasText: title });
  await card.locator("[data-contribution]").fill(amount);
  await card.getByRole("button", { name: "Contribute" }).click();
  await page.locator("#transaction-status").filter({ hasText: "Contribute: confirmed" }).waitFor({ timeout: 30_000 });
}

async function approveMilestone(page, title, evidence, chainUrl, milestoneIndex) {
  await switchAccount(page, accounts[0]);
  const card = page.locator(".chain-card").filter({ hasText: title });
  const milestone = card.locator(".milestone-item.is-active");
  await milestone.locator("[data-evidence]").fill(evidence);
  await milestone.getByRole("button", { name: "Submit for vote" }).click();
  await page.locator("#transaction-status").filter({ hasText: "Submit milestone: confirmed" }).waitFor({ timeout: 30_000 });
  const evidenceLink = milestone.getByRole("link", { name: "Evidence" });
  await assertEventually(evidenceLink, "milestone evidence");
  assert.equal(await evidenceLink.getAttribute("href"), evidence);
  assert.match(await milestone.locator("code").textContent(), /^0x[0-9a-f]{64}$/i);

  for (const address of accounts.slice(1)) {
    await switchAccount(page, address);
    await card.locator(".milestone-item.is-active").getByRole("button", { name: "Approve" }).click();
    await page.locator("#transaction-status").filter({ hasText: "Cast vote: confirmed" }).waitFor({ timeout: 30_000 });
  }

  await assertEventually(card.locator(".milestone-item").nth(milestoneIndex).locator(".state-pill").filter({ hasText: "Approved" }), "approved milestone state");
}

async function assertEventually(locator, label) {
  try { await locator.waitFor({ timeout: 10_000 }); }
  catch { assert.fail(`Timed out waiting for ${label}`); }
}

test("browser E2E with an injected test wallet creates, funds, votes, releases, and refunds through the UI", async (t) => {
  const chainPort = await unusedPort();
  const frontendPort = await unusedPort();
  const chainUrl = `http://127.0.0.1:${chainPort}`;
  const frontendUrl = `http://127.0.0.1:${frontendPort}`;
  const apiPort = await unusedPort();
  const evidenceDirectory = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "fundx-browser-evidence-"));
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const env = { ...process.env, LOCAL_RPC_URL: chainUrl, RPC_URL: chainUrl, VITE_RPC_URL: chainUrl, API_PROXY_URL: apiUrl, API_PORT: String(apiPort), EVIDENCE_DIR: evidenceDirectory };
  const generatedFiles = ["deployments/31337.json", "contracts/factory-abi.json", "contracts/campaign-abi.json"];
  const savedGenerated = await Promise.all(generatedFiles.map(async file => {
    try { return await fs.readFile(path.join(frontend,"public",file)); } catch { return undefined; }
  }));

  t.after(async () => {
    const resultsPath = process.env.TEST_ARTIFACTS_DIR || path.join(root, "test-results");
    if (context && page) {
      await fs.mkdir(resultsPath, { recursive: true });
      await page.screenshot({ path: path.join(resultsPath, "browser-e2e.png"), fullPage: true }).catch(() => {});
    }
    if (context && traceStarted) {
      await context.tracing.stop({ path: path.join(process.env.TEST_ARTIFACTS_DIR || path.join(root, "test-results"), "browser-trace.zip") });
    }
    await context?.close();
    await browser?.close();
    vite?.kill("SIGTERM");
    chain?.kill("SIGTERM");
    api?.kill("SIGTERM");
    await fs.rm(evidenceDirectory, {recursive:true, force:true});
    for (let i=0; i<generatedFiles.length; i++) {
      const file=path.join(frontend,"public",generatedFiles[i]);
      if (savedGenerated[i]) await fs.writeFile(file,savedGenerated[i]); else await fs.rm(file,{force:true});
    }
  });

  chain = spawn(process.execPath, [hardhatCli, "node", "--hostname", "127.0.0.1", "--port", String(chainPort)], {
    cwd: contracts, env, stdio: "ignore",
  });
  const rpcStart = Date.now();
  let rpcReady = false;
  while (!rpcReady && Date.now() - rpcStart < 45_000) {
    try { rpcReady = (await rpc(chainUrl, "eth_chainId")) === "0x7a69"; } catch {}
    if (!rpcReady) await delay(250);
  }
  assert.ok(rpcReady, "Timed out waiting for isolated Hardhat RPC");

  const deploy = spawnSync(process.execPath, [hardhatCli, "run", "scripts/deploy.cjs", "--network", "localhost"], {
    cwd: contracts, env, encoding: "utf8",
  });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);

  api = spawn(process.execPath, [path.join(root,"backend/src/server.cjs")], { cwd:root, env, stdio:"ignore" });
  await waitFor(`${apiUrl}/api/evidence/${"0".repeat(64)}`, async response => response.status === 404, "evidence API");

  vite = spawn(process.execPath, [viteCli, "--host", "127.0.0.1", "--port", String(frontendPort), "--strictPort"], {
    cwd: frontend, env, stdio: "ignore",
  });
  await waitFor(frontendUrl, async (response) => response.ok, "isolated Vite dashboard");

  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  context = await browser.newContext();
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  traceStarted = true;
  const { HDNodeWallet, getBytes } = require("ethers");
  await context.exposeFunction("signTestMessage", (hex, address) => {
    const index=accounts.findIndex(account => account.toLowerCase() === address.toLowerCase());
    assert.ok(index >= 0);
    return HDNodeWallet.fromPhrase("test test test test test test test test test test test junk", undefined, `m/44'/60'/0'/0/${index}`).signMessage(getBytes(hex));
  });
  await context.addInitScript(({ accountList, rpcEndpoint }) => {
    let selectedAccount = accountList[0];
    let rejectNext = false;
    let holdNext = false;
    let releaseHeld;
    let heldTransactionReady;
    const listeners = new Map();
    window.ethereum = {
      request: async ({ method, params = [] }) => {
        if (method === "personal_sign") return window.signTestMessage(params[0], params[1]);
        if (method === "eth_chainId") return "0x7a69";
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [selectedAccount];
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
        if (method === "eth_sendTransaction" && holdNext) {
          holdNext = false;
          await new Promise((resolve) => {
            releaseHeld = resolve;
            heldTransactionReady?.();
            heldTransactionReady = undefined;
          });
        }
        if (method === "eth_sendTransaction" && rejectNext) {
          rejectNext = false;
          throw Object.assign(new Error("User rejected transaction"), { code: 4001 });
        }
        const response = await fetch(rpcEndpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        const body = await response.json();
        if (body.error) throw Object.assign(new Error(body.error.message), body.error);
        return body.result;
      },
      on(event, listener) {
        const registered = listeners.get(event) ?? [];
        registered.push(listener);
        listeners.set(event, registered);
      },
      setAccount(account) {
        selectedAccount = account;
        for (const listener of listeners.get("accountsChanged") ?? []) listener([account]);
      },
      holdNextTransaction() { holdNext = true; },
      waitForHeldTransaction() {
        if (releaseHeld) return Promise.resolve();
        return new Promise((resolve) => { heldTransactionReady = resolve; });
      },
      approveHeldTransaction() { releaseHeld?.(); releaseHeld = undefined; },
      rejectNextTransaction() { rejectNext = true; },
    };
  }, { accountList: accounts, rpcEndpoint: chainUrl });

  page = await context.newPage();
  await page.goto(frontendUrl);
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: /^0xf39f/ }).waitFor();

  await page.evaluate(() => window.ethereum.rejectNextTransaction());
  await page.getByRole("button", { name: /Create campaign/ }).click();
  await page.locator("#campaign-title").fill("Rejected transaction fixture");
  await page.locator("#campaign-description").fill("The simulated wallet rejects this transaction.");
  await page.locator("#campaign-goal").fill("1");
  await page.getByRole("button", { name: "Create on-chain" }).click();
  await page.locator("#transaction-status").filter({ hasText: "rejected in wallet" }).waitFor();
  await page.getByRole("button", { name: /Create campaign/ }).click();
  await page.getByRole("button", { name: "Cancel" }).click();

  const successTitle = "Successful browser E2E";
  await createCampaign(page, successTitle, { holdForWalletApproval: true });
  await contribute(page, successTitle, accounts[1], "0.4");
  await contribute(page, successTitle, accounts[2], "0.6");

  for (let index = 1; index <= 3; index += 1) {
    await approveMilestone(page, successTitle, `https://example.test/success-${index}`, chainUrl, index - 1);
    await switchAccount(page, accounts[0]);
    const card = page.locator(".chain-card").filter({ hasText: successTitle });
    await card.getByRole("button", { name: /^Withdraw / }).click();
    await page.locator("#transaction-status").filter({ hasText: "Withdraw creator payout: confirmed" }).waitFor({ timeout: 30_000 });
  }
  await page.locator(".chain-card").filter({ hasText: successTitle }).getByText("Completed", { exact: true }).waitFor();
  await page.reload();
  await page.locator(".chain-card").filter({ hasText: successTitle }).getByText("Completed", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: /^0xf39f/ }).waitFor();

  const refundTitle = "Partial refund browser E2E";
  await createCampaign(page, refundTitle);
  await contribute(page, refundTitle, accounts[1], "0.4");
  await contribute(page, refundTitle, accounts[2], "0.6");
  await approveMilestone(page, refundTitle, "https://example.test/partial-success", chainUrl, 0);
  const refundCard = page.locator(".chain-card").filter({ hasText: refundTitle });
  await switchAccount(page, accounts[0]);
  await rpc(chainUrl, "evm_increaseTime", [30 * 24 * 60 * 60 + 1]);
  await rpc(chainUrl, "evm_mine");
  await page.getByRole("button", { name: "Refresh" }).click();
  await refundCard.getByRole("button", { name: "Enable refunds (milestone expired)" }).click();
  await page.locator("#transaction-status").filter({ hasText: "Expire milestone: confirmed" }).waitFor({ timeout: 30_000 });

  await refundCard.getByRole("button", { name: /^Withdraw 0\.4 ETH/ }).click();
  await page.locator("#transaction-status").filter({ hasText: "Withdraw creator payout: confirmed" }).waitFor({ timeout: 30_000 });
  await switchAccount(page, accounts[1]);
  await refundCard.getByRole("button", { name: "Claim 0.24 ETH proportional refund" }).click();
  await page.locator("#transaction-status").filter({ hasText: "Claim refund: confirmed" }).waitFor({ timeout: 30_000 });
  await switchAccount(page, accounts[2]);
  await refundCard.getByRole("button", { name: "Claim 0.36 ETH proportional refund" }).click();
  await page.locator("#transaction-status").filter({ hasText: "Claim refund: confirmed" }).waitFor({ timeout: 30_000 });
  await refundCard.getByText("0.4 ETH / 0.6 ETH").waitFor();

  // Milestone 5: selectable counts, distinct dashboards, durable inbox, and file integrity.
  await switchAccount(page, accounts[0]);
  await page.getByRole("link", {name:"Creator dashboard", exact:true}).click();
  await page.getByText("Your campaigns", {exact:true}).waitFor();
  await createCampaign(page, "Eight milestone plan", {milestoneCount:8});
  assert.equal(await page.locator(".chain-card").filter({hasText:"Eight milestone plan"}).locator(".milestone-item").count(),8);
  await page.getByRole("button",{name:/Create campaign/}).click();
  await page.locator("#campaign-title").fill("Invalid allocation");
  await page.locator("#campaign-description").fill("Invalid total must not submit.");
  await page.locator("#campaign-goal").fill("1");
  await page.locator("#milestone-count").selectOption("1");
  await page.locator('[name="allocation1"]').fill("9999");
  await page.getByRole("button",{name:"Create on-chain"}).click();
  await page.locator("#transaction-status").filter({hasText:"allocations totaling exactly 10,000"}).waitFor();
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await createCampaign(page, "Single file evidence plan", {milestoneCount:1});
  assert.equal(await page.locator(".chain-card").filter({hasText:"Single file evidence plan"}).locator(".milestone-item").count(),1);
  await page.getByRole("link", {name:"Backer dashboard", exact:true}).click();
  assert.equal(await page.locator(".chain-card").count(),0, "creator has not backed any campaigns");
  await page.getByRole("link", {name:"Explore campaigns", exact:true}).click();
  await contribute(page,"Single file evidence plan",accounts[1],"0.4");
  await contribute(page,"Single file evidence plan",accounts[2],"0.6");
  await page.getByRole("link", {name:"Backer dashboard", exact:true}).click();
  const fileCard=page.locator(".chain-card").filter({hasText:"Single file evidence plan"});
  await fileCard.waitFor();
  assert.equal(await page.locator(".chain-card").filter({hasText:"Eight milestone plan"}).count(),0, "unbacked campaign is excluded");
  await switchAccount(page,accounts[0]);
  await page.getByRole("link", {name:"Creator dashboard", exact:true}).click();
  await fileCard.waitFor();
  const fileBytes=Buffer.from("Milestone 5 evidence: the delivered project report.");
  const { uploadMessage, digest } = require("../../backend/src/evidence.cjs");
  const deployment = JSON.parse(await fs.readFile(path.join(frontend,"public/deployments/31337.json"),"utf8"));
  const uploadInfo = {chainId:"31337",factory:deployment.factoryAddress,campaign:(await fileCard.getAttribute("id")).slice("campaign-".length),milestone:0,hash:digest(fileBytes),size:fileBytes.length,issued:Date.now()};
  const uploadAs = async (accountIndex, overrides={}) => {
    const info={...uploadInfo,...overrides};
    const signer=HDNodeWallet.fromPhrase("test test test test test test test test test test test junk",undefined,`m/44'/60'/0'/0/${accountIndex}`);
    const signature=await signer.signMessage(uploadMessage(info));
    const headers=Object.fromEntries(Object.entries(info).map(([key,value])=>[`x-fundx-${key === "chainId" ? "chain" : key}`,String(value)]));
    headers["x-fundx-signature"]=signature;
    return fetch(apiUrl+"/api/evidence",{method:"POST",headers,body:fileBytes});
  };
  assert.equal((await uploadAs(1)).status,403,"backer cannot authorize a creator upload");
  assert.equal((await uploadAs(0,{chainId:"1"})).status,403,"wrong chain is rejected");
  assert.equal((await uploadAs(0,{factory:accounts[2]})).status,403,"wrong factory is rejected");
  await fileCard.locator("[data-evidence-file]").setInputFiles({name:"report.txt",mimeType:"text/plain",buffer:fileBytes});
  await fileCard.getByRole("button", {name:"Upload file and submit", exact:true}).click();
  await page.locator("#transaction-status").filter({hasText:"Upload evidence: confirmed"}).waitFor({timeout:30_000});
  assert.equal((await uploadAs(0)).status,403,"frozen voting evidence rejects another upload");
  const fileUrl=await fileCard.getByRole("link",{name:"Evidence",exact:true}).getAttribute("href");
  assert.match(fileUrl,/^\/api\/evidence\/[0-9a-f]{64}$/);
  await switchAccount(page,accounts[1]);
  await page.getByRole("link", {name:"Backer dashboard", exact:true}).click();
  await fileCard.getByRole("button",{name:"Verify file integrity"}).click();
  await fileCard.getByText("Verified: file bytes match the on-chain SHA-256 hash.",{exact:true}).waitFor();
  await page.locator("#notifications summary").click();
  await page.locator("#notification-list").getByText(/Milestone 1: evidence submitted/).waitFor();
  await page.getByRole("button",{name:"Mark all read",exact:true}).click();
  assert.equal(await page.locator("#notification-count").textContent(),"0");
  await page.reload();
  await page.getByRole("button",{name:"Connect wallet"}).click();
  await page.getByRole("button",{name:/^0xf39f/}).waitFor(); // Test wallet resets to creator on page load.
  await switchAccount(page,accounts[1]);
  await fileCard.waitFor();
  await page.waitForFunction(() => document.querySelector("#notification-count")?.textContent === "0");
  // A compromised download endpoint cannot bypass independent client verification.
  await page.route(`**${fileUrl}`, route => route.fulfill({status:200,contentType:"application/octet-stream",body:"replaced by untrusted server"}));
  await fileCard.getByRole("button",{name:"Verify file integrity"}).click();
  await fileCard.getByText(/does not match the on-chain content hash/).waitFor();
  await page.unroute(`**${fileUrl}`);
  await fs.writeFile(path.join(evidenceDirectory,fileUrl.split("/").pop()),"tampered file bytes");
  await fileCard.getByRole("button",{name:"Verify file integrity"}).click();
  await fileCard.getByText(/Verification failed:/).waitFor();
});
