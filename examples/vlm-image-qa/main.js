"use strict";

// What is in this area? Pick an area of an aerial photo; Florence-2 describes it and marks objects
// named in plain language on this computer, and a remote vision model answers questions about it
// when GEOKERNEL_LLM_PROVIDER / GEOKERNEL_LLM_MODEL and the provider's key are set (the area's
// pixels are then sent to that provider). geokernel-electron VlmAssistant, C ABI
// GeoKernelVlmAssistant_*. Electron port of the Qt example.

const fs = require("fs");
const path = require("path");
const { Worker } = require("worker_threads");
const { app, BrowserWindow } = require("electron");

// The VLM assistant API ships after geokernel-electron 1.5.40. Until then, point
// GEOKERNEL_ELECTRON_MODULE at a GeoKernel.Electron checkout that has it.
const GEOKERNEL_MODULE = process.env.GEOKERNEL_ELECTRON_MODULE || "geokernel-electron";
const { VlmAssistant, ViewerTool, ViewerWindow, findBinDir } = require(GEOKERNEL_MODULE);

const TITLE = "What is in this area?";
const PHOTO = { url: "https://github.com/geokernel-io/GeoKernel.SampleData/releases/download/v1/almere_oosterwold_series_2016_2025_v1.zip",
  sha: "080742d758d9c471ee23cebd379821f61c2e5b28a28947f20ac6e20f5cc44f4d", required: "oosterwold_2025-epsg25831-50cm.tif" };
const MODEL = { url: "https://pub-00d214f25f754884b22349c19ac37bbf.r2.dev/geokernel-models/microsoft-florence-2-base-ft-fp32-geokernel-onnx-v1.zip",
  sha: "d848b2a7cbb2b1b2a68c6387abd6c5d0c79575d5b89a93f3373053d950b9e20a", required: "florence2.geokernel.json", streaming: true };
// Example areas in EPSG:25831 (the CRS of the photo and of the map), 512 x 512 pixels each.
const AREAS = [
  ["Houses", [657883, 5800850, 658139, 5801106]],
  ["Road crossing", [657683, 5800550, 657939, 5800806]],
  ["Round garden", [658233, 5800450, 658489, 5800706]],
];
const CREDIT = "Aerial photo: Beeldmateriaal Nederland / PDOK (CC BY 4.0) · Florence-2: Microsoft (MIT)";
const CONTROL = Object.freeze({ HOUSES: 1, ROAD: 2, GARDEN: 3, PICK: 4, DESCRIBE: 5, DETAIL: 6, QUESTION: 7, ASK: 8, PROMPT: 9, MARK: 10, PROGRESS: 11 });

const smoke = process.argv.includes("--smoke");  // describe the houses, mark cars (and ask), print, quit
let viewer = null, keeperWindow = null, eventPump = null, vlm = null, controlsReady = false, closing = false, revision = 0;
let picking = false, question = "How many houses are in this area?", prompt = "car";
const cancellation = new SharedArrayBuffer(4);

function prepareAsset(asset, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "..", "common", "geoai-assets-worker.js"), { workerData: { asset, cancellation } });
    let value, error;
    worker.on("message", message => {
      if (message.result) value = message.result;
      else if (message.error) error = new Error(message.error);
      else onProgress(message.percent, message.message);
    });
    worker.on("error", e => { error = e; });
    worker.on("exit", code => (error ? reject(error) : code || !value ? reject(new Error(`Asset worker exited (${code}).`)) : resolve(value)));
  });
}

function report(percent, message) {
  if (!viewer) return;
  viewer.setControlValue(CONTROL.PROGRESS, Math.max(0, Math.min(100, Math.round(percent))));
  viewer.setStatusText(message);
}

function start_(run) {
  try { run(); report(100, "Working… (Florence-2 on this computer, or the remote model for questions)"); }
  catch (error) { report(100, error.message); }
}

function pick(index) {
  try { vlm.setArea(...AREAS[index][1]); vlm.zoomToArea(); } catch (error) { report(100, error.message); }
}

// Results of runs started here, in the docked panel or on the map.
function show(result) {
  revision = vlm.revision;
  if (result.error) { report(100, result.error); return; }
  const where = result.remote ? "remote" : "local";
  const text = result.kind === "find" ? `${result.objects.length} objects marked as "${result.prompt}" (red boxes)` : result.text;
  report(100, `${result.question ? result.question + " → " : ""}${text}  [${result.model}, ${where}, ${(result.elapsedMs / 1000).toFixed(1)} s]`);
  if (!smoke) return;
  if (result.kind === "describe") {
    console.log(`smoke | describe: ${result.text} (${result.elapsedMs} ms)`);
    start_(() => vlm.find("car", { wait: false }));
  } else if (result.kind === "find") {
    console.log(`smoke | find car: ${result.objects.length} objects (${result.elapsedMs} ms)`);
    if (vlm.info().remote) start_(() => vlm.ask(question, { wait: false }));
    else setTimeout(finishAndExit, 500);
  } else {
    console.log(`smoke | ask: ${result.text} (${result.elapsedMs} ms)`);
    setTimeout(finishAndExit, 500);
  }
}

function onControlChanged(controlId, numericValue, textValue) {
  if (!viewer || !controlsReady || !vlm) return;
  switch (controlId) {
    case CONTROL.HOUSES: pick(0); break;
    case CONTROL.ROAD: pick(1); break;
    case CONTROL.GARDEN: pick(2); break;
    case CONTROL.PICK:
      picking = !picking;
      vlm.setInteractive(picking);
      viewer.setStatusText(picking ? "Drag a box (or click) on the map to pick the area." : "Map picking off.");
      break;
    case CONTROL.DESCRIBE: start_(() => vlm.describe("caption", { wait: false })); break;
    case CONTROL.DETAIL: start_(() => vlm.describe("paragraph", { wait: false })); break;
    case CONTROL.QUESTION: question = textValue || question; break;
    case CONTROL.ASK: start_(() => vlm.ask(question, { wait: false })); break;
    case CONTROL.PROMPT: prompt = textValue || prompt; break;
    case CONTROL.MARK: start_(() => vlm.find(prompt, { wait: false })); break;
    default: break;
  }
}

function finishAndExit() {
  if (closing) return;
  closing = true;
  stop();
  app.exit(0);
}

function verifyQtPlatformPlugin() {
  const binDir = findBinDir();
  const candidates = [
    process.env.QT_QPA_PLATFORM_PLUGIN_PATH ? path.join(process.env.QT_QPA_PLATFORM_PLUGIN_PATH, "qwindows.dll") : null,
    path.join(binDir, "platforms", "qwindows.dll"),
    path.join(binDir, "plugins", "platforms", "qwindows.dll"),
  ].filter(Boolean);
  if (!candidates.some(candidate => fs.existsSync(candidate))) {
    throw new Error(`GeoKernel Electron runtime is missing Qt platform plugin qwindows.dll: ${binDir}`);
  }
}

async function start() {
  if (typeof VlmAssistant !== "function") {
    throw new Error("This geokernel-electron package has no VLM assistant API. VlmImageQA needs a release newer than 1.5.40 "
      + "(or GEOKERNEL_ELECTRON_MODULE pointing at a GeoKernel.Electron checkout with it).");
  }
  closing = false;
  verifyQtPlatformPlugin();
  keeperWindow = new BrowserWindow({ width: 1, height: 1, show: false, skipTaskbar: true, webPreferences: { sandbox: true } });
  viewer = new ViewerWindow({ title: TITLE, width: 1400, height: 900, navigationToolbar: true });
  const remote = Boolean(process.env.GEOKERNEL_LLM_PROVIDER);
  viewer.addControlPanel({
    title: TITLE,
    width: 400,
    controls: [
      { id: CONTROL.HOUSES, type: "button", text: "Example: houses" },
      { id: CONTROL.ROAD, type: "button", text: "Example: road crossing" },
      { id: CONTROL.GARDEN, type: "button", text: "Example: round garden" },
      { id: CONTROL.PICK, type: "button", text: "Pick an area on the map: on / off" },
      { id: CONTROL.DESCRIBE, type: "button", text: "Describe (Florence-2, local)" },
      { id: CONTROL.DETAIL, type: "button", text: "Describe in detail" },
      { id: CONTROL.QUESTION, type: "text", label: "Question", value: remote ? question : "", placeholder: remote ? "" : "Set GEOKERNEL_LLM_PROVIDER to ask" },
      { id: CONTROL.ASK, type: "button", text: remote ? "Ask (remote model)" : "Ask (needs GEOKERNEL_LLM_PROVIDER)" },
      { id: CONTROL.PROMPT, type: "text", label: "Mark", value: prompt },
      { id: CONTROL.MARK, type: "button", text: "Mark objects (Florence-2, local)" },
      { id: CONTROL.PROGRESS, type: "progress", label: "Progress", value: 0 },
    ],
  }, onControlChanged);
  viewer.setAttributionText(CREDIT);
  viewer.setTool(ViewerTool.PAN);
  viewer.show();
  viewer.processEvents();
  eventPump = setInterval(() => {
    if (!viewer) return;
    viewer.processEvents();
    if (vlm && vlm.revision !== revision) show(vlm.result());
    if (!viewer.isVisible() && controlsReady) finishAndExit();
  }, 16);
  controlsReady = true;
  try {
    report(0, "Preparing the aerial photo (56 MB) and the Florence-2 model (630 MB) on the first run…");
    const photo = await prepareAsset(PHOTO, report);
    // GEOKERNEL_FLORENCE2_PACKAGE: an extracted package (florence2.geokernel.json) instead of the download.
    const model = process.env.GEOKERNEL_FLORENCE2_PACKAGE || await prepareAsset(MODEL, report);
    viewer.addLayerFile(photo);
    report(100, "Loading Florence-2…");
    viewer.processEvents();
    vlm = new VlmAssistant(viewer, photo, remote ? { localModel: model, remote: true } : { localModel: model });
    // The native panel shows the answers in full, next to the controls.
    vlm.addPanel(viewer.windowHandle, { title: "Answer", area: "right" });
    viewer.setViewExtent([657533, 5800382, 658557, 5801406]);
    report(100, remote ? "Ready: Florence-2 on this computer, questions go to the remote model."
      : "Ready: Florence-2 on this computer. Set GEOKERNEL_LLM_PROVIDER to ask questions.");
  } catch (error) {
    report(0, error.message);
    if (smoke) { console.log(`smoke | error: ${error.message}`); setTimeout(finishAndExit, 500); }
  }
  if (smoke && vlm) { pick(0); start_(() => vlm.describe("caption", { wait: false })); }
}

function stop() {
  if (eventPump) clearInterval(eventPump);
  eventPump = null;
  controlsReady = false;
  if (vlm) { try { vlm.wait(600000); vlm.close(); } catch { /* viewer already gone */ } vlm = null; }
  if (viewer) { try { viewer.close(); } catch { /* Native window may already be gone. */ } }
  viewer = null;
  if (keeperWindow) keeperWindow.destroy();
  keeperWindow = null;
}

module.exports = { start, stop };
