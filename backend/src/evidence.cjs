const path = require("node:path");
const fs = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { verifyMessage } = require("ethers");
const MAX_BYTES = 10 * 1024 * 1024;
const digest = bytes => `0x${createHash("sha256").update(bytes).digest("hex")}`;
const uploadMessage = ({ chainId, factory, campaign, milestone, hash, size, issued }) =>
  `FUNDX evidence upload\nChain: ${chainId}\nFactory: ${factory.toLowerCase()}\nCampaign: ${campaign.toLowerCase()}\nMilestone: ${milestone}\nSHA-256: ${hash.toLowerCase()}\nBytes: ${size}\nIssued: ${issued}`;

function createEvidenceHandler({ directory, authorize }) {
  return async function handleEvidence(req, res) {
    const url = new URL(req.url, "http://localhost");
    if (!/^\/api\/evidence(?:\/|$)/.test(url.pathname)) return false;
    const reply = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    try {
      const download = url.pathname.match(/^\/api\/evidence\/([0-9a-f]{64})$/);
      if (req.method === "GET" && download) {
        const bytes = await fs.readFile(path.join(directory, download[1]));
        if (digest(bytes) !== `0x${download[1]}`) { reply(409, { error: "Stored evidence failed its integrity check." }); return true; }
        res.writeHead(200, {
          "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff",
          "Content-Disposition": `attachment; filename="evidence-${download[1].slice(0, 12)}.bin"`,
          "Content-Length": bytes.length, "Cache-Control": "no-store",
        });
        res.end(bytes);
        return true;
      }
      if (req.method !== "POST" || url.pathname !== "/api/evidence") { reply(405, { error: "Unsupported evidence request." }); return true; }
      const header = name => String(req.headers[`x-fundx-${name}`] || "");
      const info = {
        chainId: header("chain"), factory: header("factory"), campaign: header("campaign"),
        milestone: Number(header("milestone")), hash: header("hash"), size: Number(header("size")), issued: Number(header("issued")),
      };
      if (!/^\d+$/.test(info.chainId) || !/^0x[0-9a-f]{40}$/i.test(info.factory) || !/^0x[0-9a-f]{40}$/i.test(info.campaign)
        || !Number.isInteger(info.milestone) || info.milestone < 0 || info.milestone > 7 || !/^0x[0-9a-f]{64}$/.test(info.hash)
        || !Number.isInteger(info.issued) || Math.abs(Date.now() - info.issued) > 5 * 60_000
        || !Number.isInteger(info.size) || info.size < 1 || info.size > MAX_BYTES) {
        reply(400, { error: "Invalid or expired upload authorization; files must be 1 byte–10 MiB." }); return true;
      }
      let account;
      try { account = verifyMessage(uploadMessage(info), header("signature")); }
      catch { reply(401, { error: "Invalid wallet signature." }); return true; }
      if (!await authorize(info, account)) { reply(403, { error: "Only the current milestone's creator may upload evidence on this deployment." }); return true; }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BYTES || size > info.size) { reply(413, { error: "Evidence exceeds the authorized size." }); return true; }
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (size !== info.size || digest(bytes) !== info.hash) { reply(422, { error: "Evidence bytes do not match the signed hash and size." }); return true; }
      await fs.mkdir(directory, { recursive: true });
      const target = path.join(directory, info.hash.slice(2));
      // Atomic rename prevents readers seeing a partial upload. The name is the content hash.
      const temp = `${target}.${require("node:crypto").randomUUID()}.tmp`;
      try { await fs.writeFile(temp, bytes, { flag: "wx" }); await fs.rename(temp, target); }
      finally { await fs.rm(temp, { force: true }); }
      reply(201, { uri: `/api/evidence/${info.hash.slice(2)}`, hash: info.hash, size });
    } catch (error) {
      if (error.code === "ENOENT") reply(404, { error: "Evidence file not found." });
      else { console.error("Evidence service:", error.message); reply(503, { error: "Evidence service unavailable." }); }
    }
    return true;
  };
}
module.exports = { MAX_BYTES, digest, uploadMessage, createEvidenceHandler };
