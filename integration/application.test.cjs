const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { parseEther, sha256 } = require("ethers");
const { applicationFixture, until } = require("./helpers.cjs");

// Real processes + PostgreSQL + Chromium. No mocked database, indexer, API or contracts.
test("full application integration", { timeout:300_000 }, async t => {
  const f = await applicationFixture(t);

  await t.test("API contracts: health, methods, input validation, chain isolation and unknown routes", async () => {
    assert.deepEqual(await f.api("/health"), {ok:true});
    assert.equal((await fetch(f.apiUrl + "/not-a-route")).status,404);
    assert.equal((await fetch(f.apiUrl + "/api/campaigns-unknown")).status,404);
    assert.equal((await fetch(f.apiUrl + "/api/campaigns",{method:"POST"})).status,405);
    for (const query of ["chainId=no", "chainId=-1", "chainId=1.5", "state=bad", "state=9"]) {
      assert.equal((await fetch(`${f.apiUrl}/api/campaigns?${query}`)).status,400, query);
    }
    assert.deepEqual((await f.api("/api/campaigns?chainId=1")).campaigns,[]);
    const foreign = f.wallets[3].address.toLowerCase();
    await f.db.query("INSERT INTO campaigns(chain_id,address,creator,title,description,goal_wei,funding_deadline,state,total_raised,created_block) VALUES(1,$1,$1,'Foreign chain sentinel','Isolation fixture',100,1,0,0,1)",[foreign]);
    await f.db.query("INSERT INTO chain_events(chain_id,contract_address,block_number,block_hash,transaction_hash,log_index,event_name,payload) VALUES(1,$1,1,'0xforeignblock','0xforeigntx',0,'ContributionReceived','{}')",[foreign]);
    assert.equal((await f.api("/api/campaigns?chainId=1")).campaigns.length,1);
    assert.equal((await f.api("/api/campaigns?q=sentinel")).campaigns.length,0,"default chain excludes foreign records");
    assert.equal((await f.api(`/api/campaigns/${foreign}/events`)).events.length,0);
    assert.equal((await f.api(`/api/campaigns/${foreign}/events?chainId=1`)).events.length,1);
    const preflight=await fetch(f.apiUrl+"/api/evidence",{method:"OPTIONS",headers:{Origin:f.uiUrl}});
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get("access-control-allow-origin"),f.uiUrl);
    assert.match(preflight.headers.get("access-control-allow-headers"),/X-Fundx-Signature/i);
  });

  await t.test("factory -> indexer -> PostgreSQL -> API preserves plans, exact amounts, filters and decoded events", async () => {
    const one=await f.create("Indexed single plan");
    const eight=await f.create("Indexed eight plan",{allocations:Array(8).fill(1250),description:"Distinct turquoise material"});
    const amount=123456789012345678n;
    await f.tx(one.connect(f.signers[1]).contribute({value:amount}));
    await f.caughtUp();
    const byTitle=await f.api("/api/campaigns?q=turquoise&state=0");
    assert.deepEqual(byTitle.campaigns.map(item=>item.address),[(await eight.getAddress()).toLowerCase()]);
    for (const q of ["Indexed single plan", await one.getAddress(), f.wallets[0].address]) {
      assert.ok((await f.api(`/api/campaigns?q=${encodeURIComponent(q)}`)).campaigns.some(item=>item.address === (one.target).toLowerCase()));
    }
    assert.deepEqual((await f.api("/api/campaigns?q="+encodeURIComponent("' OR 1=1 --"))).campaigns,[]);
    const row=(await f.api("/api/campaigns")).campaigns.find(item=>item.address === one.target.toLowerCase());
    assert.equal(row.total_raised,amount.toString());
    assert.equal(row.goal_wei,parseEther("1").toString());
    assert.equal(await eight.milestoneCount(),8n);
    const activity=await f.api(`/api/campaigns/${one.target}/events`);
    assert.equal(activity.events[0].event_name,"ContributionReceived");
    assert.equal(activity.events[0].payload.amount,amount.toString());
    assert.match(activity.events[0].transaction_hash,/^0x[0-9a-f]{64}$/);
    const block=await f.provider.getBlock(byTitle.indexedThrough);
    assert.equal(byTitle.indexedHash,block.hash);
  });

  await t.test("browser -> signed upload -> contract -> database -> indexed UI completes a funded campaign", async () => {
    const page=await f.openBrowser();
    await page.getByRole("link",{name:"Creator dashboard",exact:true}).click();
    await page.getByRole("button",{name:/Create campaign/}).click();
    await page.locator("#campaign-title").fill("Full stack file campaign");
    await page.locator("#campaign-description").fill("A verified file delivered through all application layers.");
    await page.locator("#campaign-goal").fill("1");
    await page.locator("#milestone-count").selectOption("1");
    await page.getByRole("button",{name:"Create on-chain"}).click();
    await f.confirmed(page,"Create campaign");
    const card=page.locator(".chain-card").filter({hasText:"Full stack file campaign"});
    await card.waitFor();
    const address=(await card.getAttribute("id")).slice("campaign-".length);
    for (const [index,amount] of [[1,"0.4"],[2,"0.6"]]) {
      await f.account(page,index);
      await page.getByRole("link",{name:"Explore campaigns",exact:true}).click();
      await card.locator("[data-contribution]").fill(amount);
      await card.getByRole("button",{name:"Contribute",exact:true}).click();
      await f.confirmed(page,"Contribute");
    }
    await f.account(page,0);
    await page.getByRole("link",{name:"Creator dashboard",exact:true}).click();
    const bytes=Buffer.from("Complete deliverable through the real API and file store.");
    await card.locator("[data-evidence-file]").setInputFiles({name:"deliverable.txt",mimeType:"text/plain",buffer:bytes});
    await card.getByRole("button",{name:"Upload file and submit"}).click();
    await f.confirmed(page,"Upload evidence");
    assert.equal(await card.locator("code").textContent(),sha256(bytes));
    for (const index of [1,2]) {
      await f.account(page,index);
      await page.getByRole("link",{name:"Backer dashboard",exact:true}).click();
      await card.waitFor();
      await card.getByRole("button",{name:"Verify file integrity"}).click();
      await card.getByText("Verified: file bytes match the on-chain SHA-256 hash.",{exact:true}).waitFor();
      await card.getByRole("button",{name:"Approve",exact:true}).click();
      await f.confirmed(page,"Cast vote");
    }
    await card.getByText("Completed",{exact:true}).waitFor();
    await f.account(page,0);
    await page.getByRole("link",{name:"Creator dashboard",exact:true}).click();
    await card.getByRole("button",{name:"Withdraw 1 ETH",exact:true}).click();
    await f.confirmed(page,"Withdraw creator payout");
    await f.caughtUp();
    await f.refresh(page);
    await page.locator("#index-status").filter({hasText:"Search index is current"}).waitFor();
    const row=(await f.api("/api/campaigns?state=3")).campaigns.find(item=>item.address === address.toLowerCase());
    assert.ok(row,"Completed state reaches the read API");
    const events=(await f.api(`/api/campaigns/${address}/events`)).events;
    for (const name of ["ContributionReceived","FundingClosed","MilestoneSubmitted","VoteCast","MilestoneFinalized","CampaignCompleted","PayoutWithdrawn"]) {
      assert.ok(events.some(item=>item.event_name === name),name);
    }
    assert.equal(events.find(item=>item.event_name === "MilestoneSubmitted").payload.evidenceHash,sha256(bytes));
    assert.equal(await f.provider.getBalance(address),0n);
    await page.getByRole("link",{name:/Notifications/}).click();
    await page.locator("#notification-list").getByText("All milestones approved. Campaign completed.",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Mark all read"}).click();
    await page.reload();
    await page.getByRole("button",{name:"Connect wallet"}).click();
    await card.waitFor();
    await until("notification read status persists",async()=>await page.locator("#notification-count").textContent() === "0");
    await page.evaluate(()=>window.ethereum.setChain("0x1"));
    await page.getByRole("button",{name:"Connect wallet"}).waitFor();
    assert.equal(await page.locator(".chain-card").count(),0,"wrong-network session has no creator campaigns");
    await page.getByRole("button",{name:"Connect wallet"}).click();
    await card.waitFor();
    await page.close();
  });

  await t.test("funding failure, tie rejection and partial-release expiry agree across transfers, database and activity API", async () => {
    const failed=await f.create("Failed funding integration");
    await f.tx(failed.connect(f.signers[1]).contribute({value:parseEther("0.2")}));
    await f.provider.send("evm_setNextBlockTimestamp",[Number(await failed.fundingDeadline())]);
    await f.tx(failed.finalizeFundingFailure());
    await f.tx(failed.connect(f.signers[1]).claimRefund());
    await assert.rejects(f.tx(failed.connect(f.signers[1]).claimRefund()));
    assert.equal(await f.provider.getBalance(failed.target),0n);

    const tied=await f.create("Tie rejection integration");
    await f.fund(tied,parseEther("0.5"),parseEther("0.5"));
    await f.submit(tied);
    await f.tx(tied.connect(f.signers[1]).vote(true));
    await f.tx(tied.connect(f.signers[2]).vote(false));
    assert.equal(await tied.state(),2n);
    await f.tx(tied.connect(f.signers[2]).claimRefund());
    await f.tx(tied.connect(f.signers[1]).claimRefund());
    assert.equal(await f.provider.getBalance(tied.target),0n);

    const partial=await f.create("Partial release integration",{allocations:[4000,6000]});
    await f.fund(partial);
    await f.submit(partial);
    await f.tx(partial.connect(f.signers[1]).vote(true));
    await f.tx(partial.connect(f.signers[2]).vote(true));
    await f.provider.send("evm_setNextBlockTimestamp",[Number(await partial.submissionDeadline())]);
    await f.tx(partial.expireMilestoneSubmission());
    // Refund before collecting the outstanding approved payout: liabilities remain isolated.
    const b=await f.tx(partial.connect(f.signers[2]).claimRefund());
    const a=await f.tx(partial.connect(f.signers[1]).claimRefund());
    const claimed=receipt=>receipt.logs.map(log=>{try{return partial.interface.parseLog(log);}catch{return null;}}).find(log=>log?.name === "RefundClaimed").args.amount;
    assert.equal(claimed(a),parseEther("0.24"));
    assert.equal(claimed(b),parseEther("0.36"));
    assert.equal(await f.provider.getBalance(partial.target),parseEther("0.4"));
    await f.tx(partial.withdrawPayout());
    assert.equal(await f.provider.getBalance(partial.target),0n);
    await f.caughtUp();
    const refundable=(await f.api("/api/campaigns?state=2")).campaigns;
    for (const campaign of [failed,tied,partial]) {
      assert.ok(refundable.some(row=>row.address === campaign.target.toLowerCase()));
      assert.ok((await f.api(`/api/campaigns/${campaign.target}/events`)).events.some(row=>row.event_name === "RefundClaimed"));
    }
  });

  await t.test("incomplete voting respects the deadline and quorum before the result reaches discovery", async () => {
    const campaign=await f.create("Timed quorum integration");
    await f.fund(campaign,parseEther("0.1"),parseEther("0.9"));
    await f.submit(campaign);
    await f.tx(campaign.connect(f.signers[1]).vote(true));
    await assert.rejects(f.tx(campaign.finalizeMilestone()));
    const milestone=await campaign.getMilestone(0);
    await f.provider.send("evm_setNextBlockTimestamp",[Number(milestone.votingEndsAt)]);
    await f.tx(campaign.finalizeMilestone());
    await f.caughtUp();
    const events=(await f.api(`/api/campaigns/${campaign.target}/events`)).events;
    const finalized=events.find(row=>row.event_name === "MilestoneFinalized");
    assert.equal(finalized.payload.quorumReached,"false");
    assert.equal(finalized.payload.approved,"false");
    assert.equal((await f.api("/api/campaigns?q=Timed&state=2")).campaigns[0].address,campaign.target.toLowerCase());
  });

  await t.test("evidence signatures bind signer, deployment, milestone, bytes and time; files survive API restart", async () => {
    const campaign=await f.create("Upload authorization integration",{allocations:[5000,5000]});
    const bytes=Buffer.from("Signed immutable report.");
    assert.equal((await f.upload(campaign,bytes)).status,403,"unfunded campaign");
    await f.fund(campaign);
    for (const options of [
      {wallet:f.wallets[1]}, {fields:{chainId:"1"}}, {fields:{factory:f.wallets[3].address}},
      {fields:{campaign:f.wallets[3].address}}, {fields:{milestone:1}},
    ]) assert.equal((await f.upload(campaign,bytes,options)).status,403);
    assert.equal((await f.upload(campaign,bytes,{signature:"0x1234"})).status,401);
    assert.equal((await f.upload(campaign,bytes,{fields:{issued:Date.now()-600_000}})).status,400);
    assert.equal((await f.upload(campaign,bytes,{fields:{size:10*1024*1024+1}})).status,400);
    assert.equal((await f.upload(campaign,bytes,{fields:{hash:"0x"+"1".repeat(64)}})).status,422);
    const response=await f.upload(campaign,bytes);
    assert.equal(response.status,201);
    const evidence=await response.json();
    await f.tx(campaign.submitMilestoneFile(evidence.uri,evidence.hash));
    assert.equal((await f.upload(campaign,bytes)).status,403,"evidence frozen during voting");
    await f.stopApi();
    await f.startApi();
    const file=await fetch(f.apiUrl+evidence.uri);
    assert.equal(file.headers.get("x-content-type-options"),"nosniff");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
    const page=await f.openBrowser();
    const card=page.locator(".chain-card").filter({hasText:"Upload authorization integration"});
    await card.getByRole("button",{name:"Verify file integrity"}).click();
    await card.getByText("Verified: file bytes match the on-chain SHA-256 hash.",{exact:true}).waitFor();
    await page.route(`**${evidence.uri}`,route=>route.fulfill({status:200,contentType:"application/octet-stream",body:"dishonest response"}));
    await card.getByRole("button",{name:"Verify file integrity"}).click();
    await card.getByText(/does not match the on-chain content hash/).waitFor();
    await page.unroute(`**${evidence.uri}`);
    await fs.writeFile(path.join(f.evidenceDir,evidence.hash.slice(2)),"disk corruption");
    assert.equal((await fetch(f.apiUrl+evidence.uri)).status,409);
    await fs.rm(path.join(f.evidenceDir,evidence.hash.slice(2)));
    assert.equal((await fetch(f.apiUrl+evidence.uri)).status,404);
    await page.close();
  });

  await t.test("stopped indexer and unavailable API fall back to canonical UI; restart catches up without duplicate events", async () => {
    await f.caughtUp();
    const before=(await f.db.query("SELECT count(*)::int AS n FROM chain_events")).rows[0].n;
    await f.stopIndexer();
    const campaign=await f.create("Indexer recovery integration");
    const page=await f.openBrowser();
    const card=page.locator(".chain-card").filter({hasText:"Indexer recovery integration"});
    await card.waitFor();
    await page.locator("#index-status").filter({hasText:"behind"}).waitFor();
    assert.equal((await f.api("/api/campaigns?q=Indexer")).campaigns.length,0);
    await f.stopApi();
    await f.refresh(page);
    await page.locator("#index-status").filter({hasText:"unavailable"}).waitFor();
    // A real write remains possible without the discovery service.
    await f.account(page,1);
    await card.locator("[data-contribution]").fill("0.1");
    await card.getByRole("button",{name:"Contribute",exact:true}).click();
    await f.confirmed(page,"Contribute");
    await f.startApi();
    f.startIndexer();
    await f.caughtUp();
    await f.refresh(page);
    await page.locator("#index-status").filter({hasText:"Search index is current"}).waitFor();
    assert.equal((await f.api("/api/campaigns?q=Indexer")).campaigns[0].total_raised,parseEther("0.1").toString());
    const after=(await f.db.query("SELECT count(*)::int AS n FROM chain_events")).rows[0].n;
    assert.equal(after,before+2,"one creation and one contribution");
    await f.stopIndexer(); f.startIndexer(); await f.caughtUp();
    assert.equal((await f.db.query("SELECT count(*)::int AS n FROM chain_events")).rows[0].n,after);
    assert.equal(await campaign.totalRaised(),parseEther("0.1"));
    await page.close();
  });

  await t.test("forked blocks invalidate UI index results; replay removes orphan campaigns and replaces their events", async () => {
    await f.caughtUp();
    const snapshot=await f.provider.send("evm_snapshot",[]);
    const orphan=await f.create("Orphan branch integration");
    await f.tx(orphan.connect(f.signers[1]).contribute({value:parseEther("0.2")}));
    await f.caughtUp();
    const old=(await f.api("/api/campaigns?q=Orphan")).indexedHash;
    await f.stopIndexer();
    assert.equal(await f.provider.send("evm_revert",[snapshot]),true);
    const replacement=await f.create("Replacement branch integration");
    await f.tx(replacement.connect(f.signers[2]).contribute({value:parseEther("0.3")}));
    const page=await f.openBrowser();
    await page.locator(".chain-card").filter({hasText:"Replacement branch integration"}).waitFor();
    await page.locator("#index-status").filter({hasText:"behind"}).waitFor();
    f.startIndexer();
    await f.caughtUp();
    assert.equal((await f.api("/api/campaigns?q=Orphan")).campaigns.length,0);
    const current=await f.api("/api/campaigns?q=Replacement");
    assert.notEqual(current.indexedHash,old);
    assert.equal(current.campaigns[0].total_raised,parseEther("0.3").toString());
    const events=(await f.api(`/api/campaigns/${replacement.target}/events`)).events;
    assert.equal(events.filter(row=>row.event_name === "ContributionReceived").length,1);
    assert.equal(events.find(row=>row.event_name === "ContributionReceived").payload.amount,parseEther("0.3").toString());
    await f.refresh(page);
    await page.locator("#index-status").filter({hasText:"Search index is current"}).waitFor();
    await page.close();
  });

  await t.test("a mid-block database failure rolls back campaign projection, events and cursor together; restart retries safely", async () => {
    const campaign=await f.create("Atomic rollback integration");
    await f.caughtUp();
    await f.stopIndexer();
    const cursor=(await f.db.query("SELECT block_number,block_hash FROM indexer_cursor")).rows[0];
    await f.db.query(`CREATE FUNCTION reject_contribution() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.event_name='ContributionReceived' THEN RAISE EXCEPTION 'integration injected persistence failure'; END IF;
      RETURN NEW; END $$`);
    await f.db.query("CREATE TRIGGER reject_contribution BEFORE INSERT ON chain_events FOR EACH ROW EXECUTE FUNCTION reject_contribution()");
    await f.tx(campaign.connect(f.signers[1]).contribute({value:parseEther("0.25")}));
    f.startIndexer();
    try {
      await until("indexer reports the injected transaction failure",()=>f.services.get("indexer").exitCode !== null);
      assert.notEqual(f.services.get("indexer").exitCode,0);
      assert.deepEqual((await f.db.query("SELECT block_number,block_hash FROM indexer_cursor")).rows[0],cursor);
      assert.equal((await f.db.query("SELECT count(*)::int AS n FROM indexed_blocks WHERE chain_id=31337 AND block_number > $1",[cursor.block_number])).rows[0].n,0);
      const row=(await f.api("/api/campaigns?q=Atomic")).campaigns[0];
      assert.equal(row.total_raised,"0","projection must not escape a failed block transaction");
      const events=await f.api(`/api/campaigns/${campaign.target}/events`);
      assert.equal(events.events.filter(row=>row.event_name === "ContributionReceived").length,0);
    } finally {
      await f.db.query("DROP TRIGGER reject_contribution ON chain_events");
      await f.db.query("DROP FUNCTION reject_contribution()");
      f.startIndexer();
      await f.caughtUp();
    }
    assert.equal((await f.api("/api/campaigns?q=Atomic")).campaigns[0].total_raised,parseEther("0.25").toString());
    assert.equal((await f.api(`/api/campaigns/${campaign.target}/events`)).events.filter(row=>row.event_name === "ContributionReceived").length,1);
  });
});
