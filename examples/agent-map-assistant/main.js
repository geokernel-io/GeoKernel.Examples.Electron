"use strict";

// Agent Map Assistant: natural-language map requests as validated, previewed and recorded
// workflows. A planner (an LLM, or the offline demo with prepared plans) proposes a workflow
// DSL v2 plan; GeoKernel validates it, the plan is shown before anything runs, steps that
// change data need the user's confirmation of that exact plan, and every executed workflow
// is undoable and recorded with hash-chained provenance. Electron port of the Qt example,
// built on the SDK agent panel (addAgentPanel, roadmap AGT-05): the panel plans on a worker
// thread, previews, runs, undoes and shows provenance.
//
//   npm run agent-map-assistant [-- --smoke]
//
// --smoke drives the panel through the six prepared requests, prints one line per request and quits.

const fs = require("fs");
const path = require("path");
const { app, BrowserWindow } = require("electron");

// The agent panel ships after geokernel-electron 1.5.40. Until then, point
// GEOKERNEL_ELECTRON_MODULE at a GeoKernel.Electron checkout that has it.
const GEOKERNEL_MODULE = process.env.GEOKERNEL_ELECTRON_MODULE || "geokernel-electron";
const geokernel = require(GEOKERNEL_MODULE);
const { addAgentPanel, agentPanelCommand, ViewerTool, ViewerWindow, findBinDir } = geokernel;

const TITLE = "Agent Map Assistant";
const DATA_DIR = path.join(__dirname, "data");
const smoke = process.argv.includes("--smoke");
// Bottom to top; each new layer becomes index 0.
const LAYERS = [
  ["parks.geojson", { fillColor: "#A1D99B", fillOpacity: 255, lineColor: "#41AB5D", lineWidth: 1.0 }],
  ["streets.geojson", { lineColor: "#9E9E9E", lineWidth: 3.0 }],
  ["buildings.geojson", { fillColor: "#E7D8C3", fillOpacity: 255, lineColor: "#A08B70", lineWidth: 0.8 }],
  ["schools.geojson", { pointColor: "#2171B5", fillColor: "#2171B5", lineColor: "#08306B", pointSize: 12.0, lineWidth: 1.2 }],
];

let viewer = null;
let keeperWindow = null;
let eventPump = null;
let viewerWasVisible = false;
let viewerHiddenSince = 0;
let closing = false;

const demo = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "agent-demo.json"), "utf8"));

function verifyQtPlatformPlugin() {
  const binDir = findBinDir();
  const candidates = [
    process.env.QT_QPA_PLATFORM_PLUGIN_PATH ? path.join(process.env.QT_QPA_PLATFORM_PLUGIN_PATH, "qwindows.dll") : null,
    path.join(binDir, "platforms", "qwindows.dll"),
    path.join(binDir, "plugins", "platforms", "qwindows.dll"),
  ].filter(Boolean);
  if (!candidates.some((candidate) => fs.existsSync(candidate))) {
    throw new Error(`GeoKernel Electron runtime is missing Qt platform plugin qwindows.dll: ${binDir}`);
  }
}

function finishAndExit(code = 0) {
  if (closing) return;
  closing = true;
  stop();
  app.exit(code);
}

function startEventPump() {
  viewerWasVisible = false;
  viewerHiddenSince = 0;
  eventPump = setInterval(() => {
    if (!viewer) return;
    viewer.processEvents();
    if (viewer.isVisible()) { viewerWasVisible = true; viewerHiddenSince = 0; }
    else if (viewerWasVisible) {
      if (viewerHiddenSince === 0) viewerHiddenSince = Date.now();
      if (Date.now() - viewerHiddenSince > 750) finishAndExit();
    }
  }, 16);
}

// ------------------------------------------------------------------ smoke test

function command(action) {
  return agentPanelCommand(viewer, action);
}

function waitIdle() {
  let state = command({ action: "state" });
  for (let i = 0; i < 1000 && state.busy; i += 1) {
    viewer.processEvents();
    state = command({ action: "state" });
  }
  return state;
}

function lastReportLine(conversation, request) {
  // The "Result:" lines after this request; the last non-empty one carries the answer.
  const lines = conversation.split("\n");
  const start = lines.lastIndexOf(`You: ${request}`);
  const after = lines.slice(start + 1);
  const end = after.findIndex((line) => line.startsWith("Map: "));
  return after.slice(0, end < 0 ? after.length : end).map((line) => line.replace(/^Result: /, "").trim()).filter(Boolean).pop() || "";
}

function runSmoke() {
  for (const item of demo.requests) {
    command({ action: "submit", request: item.request });
    const state = waitIdle();
    if (!state.hasPlan) throw new Error(`No plan for '${item.request}': ${state.conversation.split("\n").pop()}`);
    const confirmed = state.needsConfirmation;
    const ran = command({ action: "run" });
    if (!ran.ran || !/Map: Done:/.test(ran.conversation.split("\n").pop())) {
      throw new Error(`'${item.request}' did not run: ${ran.conversation.split("\n").pop()}`);
    }
    console.log(`${item.request}${confirmed ? " [confirmed]" : ""}: ${lastReportLine(ran.conversation, item.request)}`);
  }
  const before = command({ action: "state" }).undoableWorkflows;
  const undone = command({ action: "undo" });
  const records = command({ action: "provenance" }).provenance.records.length;
  const ok = undone.undone && undone.undoableWorkflows === before - 1 && records === demo.requests.length;
  console.log(`undo: ${ok ? "ok" : "failed"}; provenance: ${records} executed workflow(s)`);
  console.log(ok ? "smoke: passed" : "smoke: failed");
  return ok;
}

// ------------------------------------------------------------------ window

async function start() {
  if (typeof addAgentPanel !== "function" || typeof agentPanelCommand !== "function") {
    throw new Error("This geokernel-electron package has no agent panel. AgentMapAssistant needs a release newer than 1.5.40 "
      + "(or GEOKERNEL_ELECTRON_MODULE pointing at a GeoKernel.Electron checkout with it).");
  }
  closing = false;
  verifyQtPlatformPlugin();
  keeperWindow = new BrowserWindow({ width: 1, height: 1, show: false, skipTaskbar: true, webPreferences: { sandbox: true } });
  viewer = new ViewerWindow({ title: TITLE, width: 1360, height: 820 });
  viewer.setTool(ViewerTool.PAN);
  viewer.show();
  viewer.processEvents();
  for (const [file, style] of LAYERS) {
    viewer.addLayerFile(path.join(DATA_DIR, file));
    viewer.setLayerStyle(0, style);
  }
  viewer.refreshLayers();
  viewer.fullExtent();
  // The panel plans with the LLM when GEOKERNEL_LLM_PROVIDER is set, otherwise with the prepared
  // plans; the smoke test always uses the prepared plans.
  addAgentPanel(viewer, {
    title: "Map assistant",
    width: 440,
    groundingNotes: demo.groundingNotes,
    preparedPlans: demo.requests.map((item) => ({ request: item.request, proposal: item.proposal })),
    ...(smoke ? { llm: false } : {}),
  });
  if (smoke) {
    let ok = false;
    try {
      ok = runSmoke();
    } catch (error) {
      console.error(`smoke: failed: ${error.message}`);
    }
    setTimeout(() => finishAndExit(ok ? 0 : 2), 200);
    return;
  }
  startEventPump();
}

function stop() {
  if (eventPump) clearInterval(eventPump);
  eventPump = null;
  if (viewer) { try { viewer.close(); } catch { /* Native window may already be gone. */ } }
  viewer = null;
  if (keeperWindow) keeperWindow.destroy();
  keeperWindow = null;
}

module.exports = { start, stop };
