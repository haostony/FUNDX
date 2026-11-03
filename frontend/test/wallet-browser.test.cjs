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
let chain, vite, browser;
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

async function createCampaign(page, title, { holdForWalletApproval = false } = {}) {
  await page.getByRole("button", { name: /Create campaign/ }).click();
  await page.locator("#campaign-title").fill(title);
  await page.locator("#campaign-description").fill(`${title} browser E2E fixture.`);
  await page.locator("#campaign-goal").fill("1");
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

async function approveMilestone(page, title, evidence, chainUrl, milestoneIndex, { useUiTimeControl = false } = {}) {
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

  if (useUiTimeControl) {
    const timePanel = milestone.locator(".dev-time-panel");
    const displayedTimes = await timePanel.locator("time").allTextContents();
    assert.equal(displayedTimes.length, 2);
    assert.ok(displayedTimes.every((value) => value.trim().length > 0));
    assert.match(await timePanel.textContent(), /Current blockchain time/);
    assert.match(await timePanel.textContent(), /Selected milestone voting deadline/);
    assert.ok((await milestone.locator(".vote-actions small").textContent()).includes(`Closes ${displayedTimes[1]}`));
    const advanceButton = milestone.getByRole("button", { name: "Advance past voting deadline" });
    await advanceButton.waitFor();
    await advanceButton.click();
    await page.locator("#transaction-status").filter({ hasText: "No vote was cast or finalized" }).waitFor({ timeout: 10_000 });
    await milestone.locator(".state-pill").filter({ hasText: "Voting open" }).waitFor();
    assert.equal(await milestone.getByRole("button", { name: "Finalize" }).isEnabled(), true);
    await advanceButton.click();
    await page.locator("#transaction-status").filter({ hasText: "Voting deadline already passed" }).waitFor({ timeout: 10_000 });
    await milestone.locator(".state-pill").filter({ hasText: "Voting open" }).waitFor();
  } else {
    await rpc(chainUrl, "evm_increaseTime", [72 * 60 * 60 + 1]);
    await rpc(chainUrl, "evm_mine");
    await page.getByRole("button", { name: "Refresh" }).click();
  }
  const active = card.locator(".milestone-item.is-active");
  await active.getByRole("button", { name: "Finalize" }).click();
  await page.locator("#transaction-status").filter({ hasText: "Finalize vote: confirmed" }).waitFor({ timeout: 30_000 });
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
  const env = { ...process.env, LOCAL_RPC_URL: chainUrl, VITE_RPC_URL: chainUrl };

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

  vite = spawn(process.execPath, [viteCli, "--host", "127.0.0.1", "--port", String(frontendPort), "--strictPort"], {
    cwd: frontend, env, stdio: "ignore",
  });
  await waitFor(frontendUrl, async (response) => response.ok, "isolated Vite dashboard");

  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  context = await browser.newContext();
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  traceStarted = true;
  await context.addInitScript(({ accountList, rpcEndpoint }) => {
    let selectedAccount = accountList[0];
    let rejectNext = false;
    let holdNext = false;
    let releaseHeld;
    let heldTransactionReady;
    const listeners = new Map();
    window.ethereum = {
      request: async ({ method, params = [] }) => {
        if (method === "evm_setNextBlockTimestamp" || method === "evm_mine") {
          throw new Error("Hardhat time-control methods must use the configured local RPC directly.");
        }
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
    await approveMilestone(page, successTitle, `https://example.test/success-${index}`, chainUrl, index - 1, { useUiTimeControl: index === 1 });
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
});
