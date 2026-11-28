"use strict";

// Find similar: scan Flevoland for places like a solar park, a lake, a town or a field. Every 80 m
// cell of the AlphaEarth 2024 embedding grid (64 values per cell, GeoKernel.SampleData) is ranked
// by cosine similarity to the query (one cell, or the mean of a box); the viewer shows a heat map
// of the most similar cells and outlines the best separated matches (geokernel-electron
// SimilaritySearch, C ABI GeoKernelSimilarity_*). Electron port of the Qt example.

const fs = require("fs");
const path = require("path");
const { Worker } = require("worker_threads");
const { app, BrowserWindow } = require("electron");

// The find-similar API ships after geokernel-electron 1.5.40. Until then, point
// GEOKERNEL_ELECTRON_MODULE at a GeoKernel.Electron checkout that has it.
const GEOKERNEL_MODULE = process.env.GEOKERNEL_ELECTRON_MODULE || "geokernel-electron";
const { SimilaritySearch, ViewerTool, ViewerWindow, findBinDir } = require(GEOKERNEL_MODULE);

const TITLE = "Find similar";
const DATA = { url: "https://github.com/geokernel-io/GeoKernel.SampleData/releases/download/v1/flevoland_alphaearth_2024_80m_v1.zip",
  sha: "c0a9f05f8680be32f46b9db4f43fa22345f0753a9bfdd9e9ff7fad83bffc4d88", required: "flevoland_alphaearth_2024_80m.tif" };
// Example places in EPSG:32631 (the CRS of the grid and of the map): a box or a point.
const PRESETS = [
  ["Solar park", "Zonnepark Zuyderzon, Almere (OpenStreetMap outline)", [652172, 5809772, 652868, 5810511]],
  ["Open water", "Markermeer", [652727, 5819032]],
  ["Town centre", "Almere Stad", [650788, 5804723]],
  ["Farmland", "Oostelijk Flevoland", [683392, 5816743]],
];
const ATTRIBUTION = "The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind (CC BY 4.0) · "
  + "2024 layer, 80 m, Source Cooperative mirror, resampled by GeoKernel";
const CONTROL = Object.freeze({ SOLAR: 1, WATER: 2, TOWN: 3, FARM: 4, INTERACTIVE: 5, THRESHOLD: 6, MATCHES: 7, PROGRESS: 8 });

const smoke = process.argv.includes("--smoke");  // search the solar park, print the result, quit
let viewer = null, keeperWindow = null, eventPump = null, search = null, controlsReady = false, closing = false, revision = 0;
let interactive = false;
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

function summary(result) {
  const best = result.matches.length ? result.matches[0].similarity.toFixed(3) : "—";
  return `${result.matches.length} matches among ${result.validCells} cells in ${Math.round(result.elapsedMs)} ms (best similarity ${best}).`;
}

function show(result) {
  revision = search.revision;
  viewer.setControlOptions(CONTROL.MATCHES, result.matches.length
    ? result.matches.map((m, i) => `${i + 1}. ${m.similarity.toFixed(3)} (${m.column}, ${m.row})`) : ["(no match)"]);
  report(100, summary(result));
}

function searchPreset(index) {
  const [name, , place] = PRESETS[index];
  let result;
  try {
    result = place.length === 4 ? search.searchExtent(...place) : search.searchPoint(...place);
  } catch (error) { report(0, error.message); return; }
  show(result);
  // The query place and the ten best matches.
  const boxes = [place.length === 4 ? place : [place[0], place[1], place[0], place[1]], ...result.matches.slice(0, 10).map(m => m.extent)];
  const x0 = Math.min(...boxes.map(b => b[0])), y0 = Math.min(...boxes.map(b => b[1]));
  const x1 = Math.max(...boxes.map(b => b[2])), y1 = Math.max(...boxes.map(b => b[3]));
  const margin = Math.max(x1 - x0, y1 - y0) * 0.15 + 500;
  viewer.setViewExtent([x0 - margin, y0 - margin, x1 + margin, y1 + margin]);
  if (smoke) {
    console.log(`smoke | ${name}: ${summary(result)}`);
    setTimeout(finishAndExit, 1000);
  }
}

function onControlChanged(controlId, numericValue, textValue) {
  if (!viewer || !controlsReady || !search) return;
  switch (controlId) {
    case CONTROL.SOLAR: searchPreset(0); break;
    case CONTROL.WATER: searchPreset(1); break;
    case CONTROL.TOWN: searchPreset(2); break;
    case CONTROL.FARM: searchPreset(3); break;
    case CONTROL.INTERACTIVE:
      interactive = !interactive;
      search.setInteractive(interactive);
      viewer.setStatusText(interactive ? "Click a place (its cell) or drag a box (the mean of its cells) on the map." : "Map search off.");
      break;
    case CONTROL.THRESHOLD: search.setHeatmapThreshold(numericValue); break;
    case CONTROL.MATCHES: {
      const index = Number.parseInt(textValue, 10) - 1;
      if (Number.isInteger(index) && index >= 0) search.zoomToMatch(index);
      break;
    }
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
  if (typeof SimilaritySearch !== "function") {
    throw new Error("This geokernel-electron package has no find-similar API. SimilaritySearch needs a release newer than 1.5.40 "
      + "(or GEOKERNEL_ELECTRON_MODULE pointing at a GeoKernel.Electron checkout with it).");
  }
  closing = false;
  verifyQtPlatformPlugin();
  keeperWindow = new BrowserWindow({ width: 1, height: 1, show: false, skipTaskbar: true, webPreferences: { sandbox: true } });
  viewer = new ViewerWindow({ title: TITLE, width: 1400, height: 900, navigationToolbar: true });
  viewer.addControlPanel({
    title: "Find similar",
    width: 380,
    controls: [
      { id: CONTROL.SOLAR, type: "button", text: "Solar park (Zonnepark Zuyderzon)" },
      { id: CONTROL.WATER, type: "button", text: "Open water (Markermeer)" },
      { id: CONTROL.TOWN, type: "button", text: "Town centre (Almere Stad)" },
      { id: CONTROL.FARM, type: "button", text: "Farmland (Oostelijk Flevoland)" },
      { id: CONTROL.INTERACTIVE, type: "button", text: "Find similar on the map: on / off" },
      { id: CONTROL.THRESHOLD, type: "number", label: "Heat map ≥", minimum: 0.5, maximum: 0.99, step: 0.01, decimals: 2, value: 0.9 },
      { id: CONTROL.MATCHES, type: "combo", label: "Matches", options: ["(search first)"], value: "" },
      { id: CONTROL.PROGRESS, type: "progress", label: "Progress", value: 0 },
    ],
  }, onControlChanged);
  viewer.setAttributionText(ATTRIBUTION);
  viewer.setTool(ViewerTool.PAN);
  viewer.show();
  viewer.processEvents();
  eventPump = setInterval(() => {
    if (!viewer) return;
    viewer.processEvents();
    // Interactive clicks search inside the viewer; pick up their results.
    if (search && search.revision !== revision) show(search.result());
    if (!viewer.isVisible() && controlsReady) finishAndExit();
  }, 16);
  controlsReady = true;
  try {
    report(0, "Preparing the Flevoland AlphaEarth embeddings (31 MB on the first run)…");
    const grid = await prepareAsset(DATA, report);
    // The embedding grid itself is the background: its first three dimensions as muted false colour.
    viewer.addLayerFile(grid);
    viewer.setLayerOpacity(0, 0.45);
    search = new SimilaritySearch(viewer, grid, { maximumResults: 20, threshold: 0.9 });
    const info = search.info();
    viewer.setViewExtent(info.extent);
    report(100, `Ready: ${info.width} × ${info.height} cells of 80 m, ${info.dimensions} dimensions. Pick an example or search on the map.`);
  } catch (error) { report(0, error.message); }
  if (smoke && search) searchPreset(0);
}

function stop() {
  if (eventPump) clearInterval(eventPump);
  eventPump = null;
  controlsReady = false;
  if (search) { try { search.close(); } catch { /* viewer already gone */ } search = null; }
  if (viewer) { try { viewer.close(); } catch { /* Native window may already be gone. */ } }
  viewer = null;
  if (keeperWindow) keeperWindow.destroy();
  keeperWindow = null;
}

module.exports = { start, stop };
