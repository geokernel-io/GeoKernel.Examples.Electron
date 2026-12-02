"use strict";

// PointCloudClassification: classify every point of an aerial LiDAR crop with a GeoKernel AI model
// (geokernel-electron AI.classifyPointCloud, C ABI GeoKernelAI_ClassifyPointCloud) and compare the
// result with the provider's own classes in the native 3D viewer. Electron port of the Qt example.
// The sample and model archives are downloaded once, SHA-256 verified (archive and every file) and
// cached; --sample-archive / --model-archive use local copies. --smoke classifies on the CPU, prints the
// result and quits (--screenshot <png> saves the panel first).

const path = require("path");
const koffi = require("koffi");
const { Worker } = require("worker_threads");
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const { PointCloudViewer } = require("../point-cloud-viewer/point-cloud-viewer");

// The point cloud classifier ships after geokernel-electron 1.5.40. Until then, point
// GEOKERNEL_ELECTRON_MODULE at a GeoKernel.Electron checkout that has it.
const GEOKERNEL_MODULE = process.env.GEOKERNEL_ELECTRON_MODULE || "geokernel-electron";
const PANEL = 430;
const smoke = process.argv.includes("--smoke");  // classify on the CPU, print the result, quit
const PREVIEW_POINTS = 250000;
const STYLE = { height: 1, intensity: 2, classification: 3 };
const DATA_DIR = process.env.GEOKERNEL_EXAMPLES_DATA_DIR
  ? path.resolve(process.env.GEOKERNEL_EXAMPLES_DATA_DIR)
  : path.join(__dirname, "..", "..", "outputs", "data");

class ClassificationViewer extends PointCloudViewer {
  setStyle(style) { this.check(this.api.SetPointCloudStyle(this.handle, style)); }
  resize(width, height, scale) {
    if (!this.handle) return;
    const left = Math.round(PANEL * scale);
    const w = Math.max(1, Math.round(width * scale) - left);
    const h = Math.max(1, Math.round(height * scale));
    if (!this.moveHost(this.host, left, 0, w, h, true)) throw new Error("Cannot resize the viewer host.");
    if (!this.positionHost(this.host, null, 0, 0, 0, 0, 0x0013)) throw new Error("Cannot position the viewer above the browser surface.");
    this.check(this.api.Resize(this.handle, w, h));
  }
}

function option(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? path.resolve(process.argv[index + 1]) : null;
}

let window, viewer, timer;
let input = null, output = null, packagePath = null, loaded = null, pendingStyle = STYLE.classification;
let busy = true, loading = false, classified = false, framed = false, display = 1;

function send(channel, value) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, value);
}
function status(message, percent = null) {
  send("pcc:status", { message, percent, busy, ready: input !== null, classified });
}
function resize() {
  if (!window || !viewer) return;
  const [width, height] = window.getContentSize();
  viewer.resize(width, height, screen.getDisplayMatching(window.getBounds()).scaleFactor);
}

function runWorker(data, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "worker.js"), { workerData: data });
    let settled = false;
    worker.on("message", (message) => {
      if ("result" in message) { settled = true; resolve(message.result); }
      else if ("error" in message) { settled = true; reject(new Error(message.error)); }
      else onProgress(message.percent, message.message);
    });
    worker.on("error", (error) => { settled = true; reject(error); });
    worker.on("exit", () => { if (!settled) reject(new Error("The worker stopped.")); });
  });
}

function show() {
  if (!input || loading) return;
  const file = display === 0 && classified ? output : input;
  pendingStyle = display <= 1 ? STYLE.classification : display === 2 ? STYLE.height : STYLE.intensity;
  viewer.setStyle(pendingStyle);
  if (file === loaded) return;
  viewer.loadCloud(file, PREVIEW_POINTS);
  loaded = file;
  loading = busy = true;
  status("Reading the point cloud preview…");
}

async function prepare() {
  try {
    const assets = (name) => require(path.join(__dirname, name));
    const folders = await runWorker({ task: "prepare", sample: assets("sample-assets.json"), model: assets("model-assets.json"),
      sampleArchive: option("--sample-archive"), modelArchive: option("--model-archive"), dataDir: DATA_DIR },
    (percent, message) => status(message, percent));
    input = path.join(folders.sample, "zurich_2677_1251_crop.laz");
    output = path.join(folders.sample, "classified", "zurich_2677_1251_crop_ai.las");
    packagePath = folders.model;
    require("fs").mkdirSync(path.dirname(output), { recursive: true });
    show();
  } catch (error) {
    busy = false;
    status("Sample or model unavailable. Restart to retry.");
    send("pcc:error", error.message);
    if (smoke) { console.log("smoke | error " + error.message); app.exit(1); }
  }
}

async function classify(provider) {
  if (busy || !input) return;
  busy = true;
  status("Classifying every point…", 0);
  try {
    const request = { packagePath, inputPath: input, outputPath: output, provider, fallbackToCpu: true };
    const result = await runWorker({ task: "classify", module: GEOKERNEL_MODULE, request }, (percent) => status("Classifying every point…", percent));
    classified = true;
    loaded = null;
    busy = false;
    display = 0;
    send("pcc:result", result);
    if (smoke) {
      const scores = new Map((result.evaluation?.classes ?? []).map((score) => [score.name, score]));
      for (const item of result.classes) console.log(`smoke | ${item.name} (${item.code}) ${item.points} iou ${scores.get(item.name)?.referencePoints ? scores.get(item.name).iou.toFixed(3) : "-"}`);
      console.log(`smoke | ${result.points} points, ${result.windows} windows, ${result.provider}, ${result.elapsedMilliseconds} ms; ` +
        `accuracy ${result.evaluation?.overallAccuracy.toFixed(3)}, mean IoU ${result.evaluation?.meanIou.toFixed(3)}`);
    }
    show();
  } catch (error) {
    busy = false;
    status("Classification failed.", 0);
    send("pcc:error", error.message);
    if (smoke) { console.log("smoke | error " + error.message); app.exit(1); }
  }
}

async function start() {
  window = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 600,
    title: "PointCloudClassification — GeoKernel", backgroundColor: "#090f16",
    icon: path.join(__dirname, "..", "..", "images", "GeoKernelAppIcon.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.setMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  ipcMain.handle("pcc:action", async (event, action, value) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !viewer) return;
    try {
      if (action === "classify" && ["cpu", "cuda"].includes(value)) await classify(value);
      else if (action === "display" && [0, 1, 2, 3].includes(value) && !busy) { display = value; show(); }
      else if (action === "reset") viewer.reset();
    } catch (error) { send("pcc:error", error.message); }
  });
  window.on("resize", resize);
  window.on("move", resize);
  window.on("close", stop);
  window.on("closed", () => { window = null; app.quit(); });
  await window.loadFile(path.join(__dirname, "index.html"));
  if (!window || window.isDestroyed()) return;
  viewer = new ClassificationViewer(koffi.decode(window.getNativeWindowHandle(), "void *"));
  resize();
  timer = setInterval(() => {
    if (!viewer) return;
    try {
      viewer.pump();
      if (!viewer || !loading) return;
      const result = viewer.poll();
      if (result === 0) return;
      loading = busy = false;
      if (result !== 1) { loaded = null; throw new Error("Load ended without a point cloud."); }
      viewer.setStyle(pendingStyle);
      if (!framed) { framed = true; viewer.reset(); }
      const state = viewer.state();
      status(`${loaded === output ? "AI classes" : "Source"}: ${BigInt(state.total).toLocaleString("en-US")} points, ` +
        `preview ${BigInt(state.sample).toLocaleString("en-US")}.${classified && loaded === output ? " Classified file: " + output : ""}`);
      send("pcc:display", display);
      if (smoke && !classified) classify("cpu");
      else if (smoke) {
        console.log("smoke | " + `AI preview ${state.sample} points`);
        setTimeout(async () => {
          const shot = option("--screenshot");  // the HTML panel; the 3D view is a native window
          if (shot && window) require("fs").writeFileSync(shot, (await window.webContents.capturePage()).toPNG());
          window?.close();
        }, 2000);
      }
    } catch (error) {
      loading = busy = false;
      status(error.message);
    }
  }, 16);
  status("Preparing the point cloud and the model…");
  await prepare();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  viewer?.close();
  viewer = null;
  ipcMain.removeHandler("pcc:action");
}

module.exports = { start, stop };
