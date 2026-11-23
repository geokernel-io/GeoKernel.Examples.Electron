"use strict";

// Text-prompt change detection: what changed between dates, for any concept SAM 3 can segment
// from text. Each date of the Almere / Oosterwold series is segmented once and the objects are
// tracked from date to date (geokernel-electron ChangeTasks, C ABI GeoKernelChange_*). The
// timeline shows the objects present on each date, the new ones and the ones gone since the
// previous date; each interval's changes go through a QA review queue and the accepted ones can
// be saved. Electron port of the Qt example.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");
const { app, BrowserWindow, dialog } = require("electron");

// The change task API ships after geokernel-electron 1.5.40. Until then, point
// GEOKERNEL_ELECTRON_MODULE at a GeoKernel.Electron checkout that has it.
const GEOKERNEL_MODULE = process.env.GEOKERNEL_ELECTRON_MODULE || "geokernel-electron";
const { ChangeTasks, presentOn, ViewerTool, ViewerWindow, findBinDir } = require(GEOKERNEL_MODULE);

const TITLE = "Text-prompt change detection";
const SERIES = { url: "https://github.com/geokernel-io/GeoKernel.SampleData/releases/download/v1/almere_oosterwold_series_2016_2025_v1.zip",
  sha: "080742d758d9c471ee23cebd379821f61c2e5b28a28947f20ac6e20f5cc44f4d", required: "oosterwold_2016-epsg25831-50cm.tif" };
const SAM3 = { url: "https://pub-00d214f25f754884b22349c19ac37bbf.r2.dev/geokernel-models/meta-sam3-text-fp32-geokernel-onnx-v1.zip",
  sha: "95d9bc3ebdec6a6147a9bfa97325712bfbb77fccbd6bb3f20be453c381820931", required: "sam3-package.json", streaming: true };
// Beeldmateriaal Nederland / PDOK annual orthophotos, 0.5 m, EPSG:25831; no 2021 layer.
const YEARS = [2016, 2017, 2018, 2019, 2020, 2022, 2023, 2024, 2025];
const DEMO_AREA = [657885, 5800734, 658205, 5801054];          // EPSG:25831, 320 m
const DEMO_VIEW = [5.317289, 52.334073, 5.322132, 52.337039];  // the same in WGS84
const STYLES = [
  ["Present", { fillColor: "#FFD000", fillOpacity: 40, lineColor: "#D4A000", lineWidth: 1.6 }],
  ["New on this date", { fillColor: "#FF2020", fillOpacity: 120, lineColor: "#FF6060", lineWidth: 1.6 }],
  ["Gone since the previous date", { fillColor: "#2070FF", fillOpacity: 0, lineColor: "#2070FF", lineWidth: 1.6 }],
];
const CONTROL = Object.freeze({
  PROMPT: 1, SCORE: 2, DATES: 3, AREA: 4, PROVIDER: 5, RUN: 6, CANCEL: 7, PROGRESS: 8, TIMELINE: 9, PLAY: 10,
  CHANGES: 11, REVIEWER: 12, APPROVE: 13, REJECT: 14, APPROVE_PENDING: 15, SAVE_ACCEPTED: 16, SAVE_SERIES: 17,
});
const DATE_OPTIONS = ["Series: 9 dates 2016 – 2025", "Two dates: 2016 → 2025"];
const AREA_OPTIONS = ["Demo area (320 m)", "Full dataset (1 km)"];

const smoke = process.argv.includes("--smoke");  // run the demo area, print the result, quit
const state = { prompt: "building", score: 0.5, dates: DATE_OPTIONS[0], area: AREA_OPTIONS[0], provider: "CPU", reviewer: "", selected: 0 };
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "geokernel-change-"));
let viewer = null, keeperWindow = null, eventPump = null, poller = null, player = null, tasks = null, task = null;
let seriesDir = null, result = null, shown = -1, rows = [], busy = false, controlsReady = false, closing = false, revision = 0;
let cancellation = new SharedArrayBuffer(4);

const rasterName = year => `oosterwold_${year}-epsg25831-50cm.tif`;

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

function say(text) {
  if (viewer) viewer.appendLog(text);
}

function refreshControls() {
  if (!viewer) return;
  for (const id of [CONTROL.PROMPT, CONTROL.SCORE, CONTROL.DATES, CONTROL.AREA, CONTROL.PROVIDER]) viewer.setControlEnabled(id, !busy);
  viewer.setControlEnabled(CONTROL.RUN, !busy && Boolean(seriesDir));
  viewer.setControlEnabled(CONTROL.CANCEL, busy);
  const ready = !busy && Boolean(result);
  for (const id of [CONTROL.TIMELINE, CONTROL.PLAY, CONTROL.SAVE_SERIES]) viewer.setControlEnabled(id, ready);
  const reviewing = ready && shown > 0;
  for (const id of [CONTROL.APPROVE, CONTROL.REJECT, CONTROL.APPROVE_PENDING]) viewer.setControlEnabled(id, reviewing && Boolean(state.reviewer.trim()));
  viewer.setControlEnabled(CONTROL.SAVE_ACCEPTED, reviewing);
  viewer.setControlEnabled(CONTROL.CHANGES, reviewing);
}

// ------------------------------------------------------------------ change task

async function findChanges() {
  if (busy || !seriesDir || !state.prompt.trim()) return;
  stopPlay();
  busy = true;
  cancellation = new SharedArrayBuffer(4);
  refreshControls();
  try {
    let model = process.env.GEOKERNEL_SAM3_TEXT_PACKAGE;
    if (!model) model = path.dirname(await prepareAsset(SAM3, report));
    const years = state.dates === DATE_OPTIONS[0] ? YEARS : [YEARS[0], YEARS[YEARS.length - 1]];
    const request = {
      prompt: state.prompt.trim(), modelPackagePath: model, scoreThreshold: state.score, minimumArea: 20, maximumGap: 1,
      provider: state.provider.toLowerCase(), intraOpThreads: Math.max(2, Math.floor(os.cpus().length / 2)),
      dates: years.map(year => ({ date: `${year}-07-01`, rasterPath: path.join(seriesDir, rasterName(year)) })),
    };
    if (state.area === AREA_OPTIONS[0]) request.extent = DEMO_AREA;
    if (task) await task.close();
    task = tasks.start(request);
    say(`Looking for "${request.prompt}" on ${years.length} dates…`);
    poller = setInterval(poll, 250);
  } catch (error) {
    busy = false;
    report(0, error.message);
    refreshControls();
  }
}

function poll() {
  const status = task.status();
  // SAM 3 needs seconds per tile on CPU: the elapsed time shows that work goes on.
  report(status.percent, `${status.message} (${status.elapsedSeconds ?? 0} s)`);
  if (status.state === "completed") {
    clearInterval(poller);
    busy = false;
    apply(task.result());
  } else if (status.state === "failed" || status.state === "cancelled") {
    clearInterval(poller);
    busy = false;
    report(0, status.error || "Cancelled. The previous result is kept.");
    refreshControls();
  }
}

function cancel() {
  Atomics.store(new Int32Array(cancellation), 0, 1);
  try { if (task && busy) task.cancel(); } catch { /* finished meanwhile */ }
}

function apply(value) {
  result = value;
  shown = -1;
  const last = result.dates.length - 1;
  showDate(last);
  viewer.setControlValue(CONTROL.TIMELINE, last);
  const appeared = result.steps.reduce((sum, step) => sum + step.appeared, 0);
  const summary = `${result.objects.features.length} objects tracked over ${result.dates.length} dates in ${Math.round(result.seconds)} s; `
    + `${appeared} appeared after ${result.dates[0].slice(0, 4)}. Move the timeline or play it.`;
  report(100, summary);
  say(summary);
  refreshControls();
  if (!smoke) return;
  viewer.setControlValue(CONTROL.TIMELINE, Math.min(3, last));
  showDate(Math.min(3, last));
  console.log(`smoke | ${summary}`);
  setTimeout(finishAndExit, 1000);
}

// ------------------------------------------------------------------ map

function writeLayer(features) {
  const file = path.join(workspace, `layer-${++revision}.geojson`);
  fs.writeFileSync(file, JSON.stringify({ type: "FeatureCollection", features }));
  return file;
}

function showRaster(year) {
  viewer.clearLayers();
  viewer.setCoordinateSystemPreset("wgs84");
  viewer.addLayerFile(path.join(seriesDir, rasterName(year)));
  viewer.setCoordinateSystemPreset("wgs84");
  viewer.setLayerName(0, `Orthophoto ${year}`);
}

function showDate(index) {
  if (!result || index < 0 || index >= result.dates.length || index === shown) return;
  shown = index;
  const date = result.dates[index].slice(0, 10);
  showRaster(Number(date.slice(0, 4)));
  const present = presentOn(result, date);
  const fresh = present.filter(f => index > 0 && (f.properties.appeared || "").startsWith(date));
  const step = index > 0 ? result.steps[index - 1] : null;
  const gone = step ? step.features.features.filter(f => f.properties.change === "disappeared") : [];
  const groups = [present.filter(f => !fresh.includes(f)), fresh, gone];
  groups.forEach((features, i) => {
    if (!features.length) return;
    viewer.addLayerFile(writeLayer(features));
    viewer.setLayerName(0, STYLES[i][0]);
    viewer.setLayerStyle(0, STYLES[i][1]);
  });
  viewer.refreshLayers();
  say(step ? `${date.slice(0, 4)} · ${present.length} present · ${step.appeared} new · ${step.disappeared} gone since ${result.dates[index - 1].slice(0, 4)}`
    : `${date.slice(0, 4)} · ${present.length} present (first date)`);
  fillChanges();
}

function togglePlay() {
  if (player) { stopPlay(); return; }
  let index = 0;
  viewer.setControlValue(CONTROL.TIMELINE, 0);
  player = setInterval(() => {
    if (++index >= result.dates.length) { stopPlay(); return; }
    viewer.setControlValue(CONTROL.TIMELINE, index);
  }, 1100);
}

function stopPlay() {
  if (player) clearInterval(player);
  player = null;
}

// ------------------------------------------------------------------ review

function fillChanges() {
  const step = shown > 0 ? result.steps[shown - 1] : null;
  rows = step ? step.features.features : [];
  const states = step ? step.review.states : {};
  const label = feature => {
    const p = feature.properties, s = states[p.qa_id] || {};
    return `${p.change} · score ${p.score.toFixed(3)} · ${Math.round(p.area_m2)} m² · ${s.state || p.qa_state}${s.reviewer ? ` (${s.reviewer})` : ""}`;
  };
  viewer.setControlOptions(CONTROL.CHANGES, rows.length ? rows.map((f, i) => `${i + 1}. ${label(f)}`) : ["(no changes on the first date)"]);
  state.selected = 0;
  refreshControls();
}

function locate(index) {
  const feature = rows[index];
  if (!feature) return;
  const points = [];
  const walk = node => (typeof node[0] === "number" ? points.push(node) : node.forEach(walk));
  walk(feature.geometry.coordinates);
  const pad = 0.0006;
  viewer.setViewExtent([Math.min(...points.map(p => p[0])) - pad, Math.min(...points.map(p => p[1])) - pad,
    Math.max(...points.map(p => p[0])) + pad, Math.max(...points.map(p => p[1])) + pad]);
}

function decide(action) {
  const feature = rows[state.selected];
  if (action !== "approvePending" && !feature) return;
  try {
    result.steps[shown - 1].review = task.review(shown - 1, action, state.reviewer.trim(), feature?.properties.qa_id);
  } catch (error) { report(0, error.message); return; }
  fillChanges();
}

async function save(accepted) {
  const year = result.dates[shown].slice(0, 4);
  const target = dialog.showSaveDialogSync({
    defaultPath: accepted ? `accepted-changes-${year}.gpkg` : "change-series.gpkg",
    filters: accepted ? [{ name: "GeoPackage", extensions: ["gpkg"] }, { name: "GeoJSON", extensions: ["geojson"] }] : [{ name: "GeoPackage", extensions: ["gpkg"] }],
  });
  if (!target) return;
  try {
    fs.rmSync(target, { force: true });  // the dialog already confirmed overwriting
    if (accepted) {
      const exported = await task.export(target, "accepted", shown - 1);
      say(`${exported.written} accepted changes written to ${target} (EPSG:25831, with QA state and reviewer).`);
    } else {
      await task.export(target);
      say(`Series written to ${target}: layer 'objects' (lifespans) and 'changes' (every interval).`);
    }
  } catch (error) { report(0, error.message); }
}

// ------------------------------------------------------------------ window

function onControlChanged(controlId, numericValue, textValue) {
  if (!viewer || !controlsReady) return;
  switch (controlId) {
    case CONTROL.PROMPT: state.prompt = textValue; break;
    case CONTROL.SCORE: state.score = numericValue; break;
    case CONTROL.DATES: state.dates = textValue; break;
    case CONTROL.AREA: state.area = textValue; break;
    case CONTROL.PROVIDER: state.provider = textValue; break;
    case CONTROL.REVIEWER: state.reviewer = textValue; refreshControls(); break;
    case CONTROL.RUN: findChanges(); break;
    case CONTROL.CANCEL: cancel(); break;
    case CONTROL.TIMELINE: showDate(Math.min(Math.round(numericValue), (result?.dates.length ?? 1) - 1)); break;
    case CONTROL.PLAY: if (result) togglePlay(); break;
    case CONTROL.CHANGES: {
      const index = Number.parseInt(textValue, 10) - 1;
      if (Number.isInteger(index) && index >= 0) { state.selected = index; locate(index); }
      break;
    }
    case CONTROL.APPROVE: decide("approve"); break;
    case CONTROL.REJECT: decide("reject"); break;
    case CONTROL.APPROVE_PENDING: decide("approvePending"); break;
    case CONTROL.SAVE_ACCEPTED: save(true); break;
    case CONTROL.SAVE_SERIES: save(false); break;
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
  if (typeof ChangeTasks !== "function") {
    throw new Error("This geokernel-electron package has no change task API. TextPromptChangeDetection needs a release newer than 1.5.40 "
      + "(or GEOKERNEL_ELECTRON_MODULE pointing at a GeoKernel.Electron checkout with it).");
  }
  closing = false;
  verifyQtPlatformPlugin();
  tasks = new ChangeTasks();
  keeperWindow = new BrowserWindow({ width: 1, height: 1, show: false, skipTaskbar: true, webPreferences: { sandbox: true } });
  viewer = new ViewerWindow({ title: TITLE, width: 1440, height: 900, navigationToolbar: true });
  viewer.addControlPanel({
    title: "Change detection",
    width: 420,
    controls: [
      { id: CONTROL.PROMPT, type: "text", label: "What to look for", value: state.prompt },
      { id: CONTROL.SCORE, type: "number", label: "Score threshold", minimum: 0.05, maximum: 0.95, step: 0.05, decimals: 2, value: state.score },
      { id: CONTROL.DATES, type: "combo", label: "Dates", options: DATE_OPTIONS, value: state.dates },
      { id: CONTROL.AREA, type: "combo", label: "Area", options: AREA_OPTIONS, value: state.area },
      { id: CONTROL.PROVIDER, type: "combo", label: "Provider", options: ["CPU", "CUDA", "Auto"], value: state.provider },
      { id: CONTROL.RUN, type: "button", text: "Find changes" },
      { id: CONTROL.CANCEL, type: "button", text: "Cancel" },
      { id: CONTROL.PROGRESS, type: "progress", label: "Progress", value: 0 },
      { id: CONTROL.TIMELINE, type: "slider", label: "Timeline", minimum: 0, maximum: YEARS.length - 1, value: 0 },
      { id: CONTROL.PLAY, type: "button", text: "▶ Play / ■ Stop" },
      { id: CONTROL.CHANGES, type: "combo", label: "Changes", options: ["(run first)"], value: "" },
      { id: CONTROL.REVIEWER, type: "text", label: "Reviewer", value: "", placeholder: "Your name (recorded in the audit trail)" },
      { id: CONTROL.APPROVE, type: "button", text: "Approve" },
      { id: CONTROL.REJECT, type: "button", text: "Reject" },
      { id: CONTROL.APPROVE_PENDING, type: "button", text: "Approve all pending" },
      { id: CONTROL.SAVE_ACCEPTED, type: "button", text: "Save accepted changes…" },
      { id: CONTROL.SAVE_SERIES, type: "button", text: "Save series GeoPackage…" },
    ],
  }, onControlChanged);
  viewer.addLogPanel("Timeline and review");
  viewer.setAttributionText("Imagery: Beeldmateriaal Nederland / PDOK, CC BY 4.0 · Model: Meta SAM 3 (SAM License)");
  viewer.setTool(ViewerTool.PAN);
  viewer.show();
  viewer.processEvents();
  eventPump = setInterval(() => {
    if (!viewer) return;
    viewer.processEvents();
    if (!viewer.isVisible() && controlsReady) finishAndExit();
  }, 16);
  controlsReady = true;
  refreshControls();
  say("Yellow: present · red: new on this date · blue outline: gone since the previous date. Changes scoring 0.75 or more "
    + "are accepted automatically, 0.5–0.75 wait for review. The SAM 3 text package (3.1 GB) is downloaded on the first run.");
  try {
    report(0, "Preparing the 9-date Oosterwold series…");
    seriesDir = path.dirname(await prepareAsset(SERIES, report));
    showRaster(YEARS[0]);
    viewer.setViewExtent(DEMO_VIEW);
    report(100, "Series ready (2016 shown). Enter what to look for and click Find changes.");
  } catch (error) { report(0, error.message); }
  refreshControls();
  if (smoke && seriesDir) findChanges();
}

function stop() {
  for (const timer of [eventPump, poller, player]) if (timer) clearInterval(timer);
  eventPump = poller = player = null;
  controlsReady = false;
  if (task) { task.close().catch(() => {}); task = null; }
  if (viewer) { try { viewer.close(); } catch { /* Native window may already be gone. */ } }
  viewer = null;
  if (keeperWindow) keeperWindow.destroy();
  keeperWindow = null;
  fs.rmSync(workspace, { recursive: true, force: true });
}

module.exports = { start, stop };
