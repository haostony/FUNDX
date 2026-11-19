const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Wallet } = require("ethers");
const { createEvidenceHandler, digest, uploadMessage } = require("../src/evidence.cjs");

test("evidence API authenticates uploads, binds bytes, survives restart and rejects corrupted downloads", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),"fundx-evidence-"));
  const owner = Wallet.createRandom(), stranger = Wallet.createRandom();
  const authorize = async (_info, account) => account === owner.address;
  let server;
  async function start() {
    const handler = createEvidenceHandler({directory, authorize});
    server = http.createServer(async (req,res) => { if (!await handler(req,res)) { res.statusCode=404; res.end(); } });
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    return `http://127.0.0.1:${server.address().port}`;
  }
  let url = await start();
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(directory,{recursive:true,force:true}); });
  const body = Buffer.from("milestone deliverable bytes");
  const info = {chainId:"31337",factory:"0x"+"1".repeat(40),campaign:"0x"+"2".repeat(40),milestone:0,hash:digest(body),size:body.length,issued:Date.now()};
  async function upload(bytes, wallet=owner, fields={}) {
    const values={...info,...fields};
    const headers=Object.fromEntries(Object.entries(values).map(([key,value])=>[`x-fundx-${key === "chainId" ? "chain" : key}`,String(value)]));
    headers["x-fundx-signature"] = await wallet.signMessage(uploadMessage(values));
    return fetch(`${url}/api/evidence`,{method:"POST",headers,body:bytes});
  }
  assert.equal((await upload(body,stranger)).status,403);
  assert.equal((await upload(body,owner,{issued:Date.now()-600_000})).status,400);
  assert.equal((await upload(Buffer.from("m".repeat(body.length)))) .status,422);
  assert.equal((await upload(Buffer.alloc(0),owner,{size:0})).status,400);
  const response=await upload(body);
  assert.equal(response.status,201);
  const result=await response.json();
  assert.equal(result.hash,info.hash);
  assert.equal((await upload(body)).status,201, "identical authenticated retries are idempotent");
  await new Promise(resolve => server.close(resolve));
  url=await start();
  const download=await fetch(url+result.uri);
  assert.equal(download.headers.get("x-content-type-options"),"nosniff");
  assert.deepEqual(Buffer.from(await download.arrayBuffer()),body);
  await fs.writeFile(path.join(directory,info.hash.slice(2)),"tampered");
  assert.equal((await fetch(url+result.uri)).status,409);
  assert.equal((await fetch(url+"/api/evidence/"+"0".repeat(64))).status,404);
});
