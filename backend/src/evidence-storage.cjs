const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function fileStorage(directory) {
  return {
    read: hash => fs.readFile(path.join(directory, hash)),
    async write(hash, bytes) {
      await fs.mkdir(directory, { recursive: true });
      const target = path.join(directory, hash);
      const temp = target + "." + randomUUID() + ".tmp";
      try {
        await fs.writeFile(temp, bytes, { flag: "wx" });
        await fs.rename(temp, target);
      } finally {
        await fs.rm(temp, { force: true });
      }
    },
  };
}

function supabaseStorage({ url, key, bucket }) {
  const endpoint = new URL("/storage/v1/object/" + encodeURIComponent(bucket) + "/", url);
  if (endpoint.protocol !== "https:") throw new Error("Supabase Storage requires HTTPS.");
  const headers = { apikey: key };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  return {
    async read(hash) {
      const download = new URL(endpoint.href);
      download.pathname = download.pathname.replace("/object/", "/object/authenticated/") + hash;
      const response = await fetch(download, { headers, signal: AbortSignal.timeout(20000) });
      if (response.status === 404) throw Object.assign(new Error("Storage object missing."), { code: "ENOENT" });
      if (!response.ok) throw new Error("Supabase evidence download failed (" + response.status + ").");
      return Buffer.from(await response.arrayBuffer());
    },
    async write(hash, bytes) {
      const response = await fetch(new URL(hash, endpoint), {
        method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream" },
        body: bytes, signal: AbortSignal.timeout(20000),
      });
      if (!response.ok && response.status !== 409) {
        throw new Error("Supabase evidence upload failed (" + response.status + ").");
      }
    },
  };
}

module.exports = { fileStorage, supabaseStorage };
