"use strict";

// Worker thread of the PointCloudClassification example: prepares the checksum-verified sample and
// model archives, or classifies the point cloud through geokernel-electron's AI binding, so the
// main process keeps pumping the native viewer.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { parentPort, workerData } = require("worker_threads");
const AdmZip = require("adm-zip");

const progress = (percent, message) => parentPort.postMessage({ percent, message });

async function hash(file) {
  if (!fs.existsSync(file)) return "";
  const digest = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function verified(assets, folder) {
  const files = Object.entries(assets.files || {});
  for (const [name, sha] of files) if (await hash(path.join(folder, name)) !== sha) return false;
  return files.length > 0;
}

async function download(url, target) {
  const partial = target + ".part";
  try {
    const response = await fetch(url, { headers: { "User-Agent": "GeoKernel-PointCloudClassification-Electron" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const total = Number(response.headers.get("content-length") || 0);
    const file = await fs.promises.open(partial, "w");
    let received = 0;
    try {
      for await (const chunk of response.body) {
        await file.writeFile(chunk);
        received += chunk.length;
        progress(total ? Math.floor(received * 100 / total) : 0, `Downloading ${path.basename(target)}…`);
      }
    } finally { await file.close(); }
    await fs.promises.rename(partial, target);
  } catch (error) {
    throw new Error(`Download of ${url} failed: ${error.message}`);
  } finally { await fs.promises.rm(partial, { force: true }); }
}

// {"url", "archive", "cache", "bytes", "sha256", "files": {"relative/path": "sha256"}} -> verified data/<cache>
async function prepare(assets, localArchive, dataDir) {
  const folder = path.join(dataDir, assets.cache);
  progress(0, "Checking cached files…");
  if (await verified(assets, folder)) return folder;
  await fs.promises.mkdir(dataDir, { recursive: true });
  const archive = localArchive || path.join(dataDir, assets.archive);
  if (!localArchive && await hash(archive) !== assets.sha256) await download(assets.url, archive);
  if (await hash(archive) !== assets.sha256) throw new Error(`${path.basename(archive)} does not match its published checksum.`);
  const staging = path.join(dataDir, "extract-" + crypto.randomUUID());
  try {
    progress(0, `Extracting ${path.basename(archive)}…`);
    const root = path.resolve(staging) + path.sep;
    for (const entry of new AdmZip(archive).getEntries()) {
      const target = path.resolve(staging, entry.entryName);
      if (!target.startsWith(root)) throw new Error("Unsafe archive entry.");
      if (entry.isDirectory) continue;
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await fs.promises.writeFile(target, entry.getData());
    }
    if (!await verified(assets, staging)) throw new Error(`The files of ${path.basename(archive)} do not match their checksums.`);
    await fs.promises.rm(folder, { recursive: true, force: true });
    await fs.promises.rename(staging, folder);
  } finally { await fs.promises.rm(staging, { recursive: true, force: true }); }
  if (!localArchive) await fs.promises.rm(archive, { force: true });
  return folder;
}

async function run() {
  if (workerData.task === "prepare") {
    const { sample, model, sampleArchive, modelArchive, dataDir } = workerData;
    return { sample: await prepare(sample, sampleArchive, dataDir), model: await prepare(model, modelArchive, dataDir) };
  }
  const { AI } = require(workerData.module);
  return new AI().classifyPointCloud(workerData.request, (state) => {
    if (state.totalTiles > 0) progress(Math.floor(state.completedTiles * 100 / state.totalTiles), "Classifying every point…");
  });
}

run().then((result) => parentPort.postMessage({ result }), (error) => parentPort.postMessage({ error: error.message }));
