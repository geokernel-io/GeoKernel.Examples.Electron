"use strict";

// Agent Planner Basics: how a natural-language request becomes a safe, recorded map operation.
// Every request goes through the planner's stages, one at a time:
//   1 request -> 2 proposal (workflow DSL v2) -> 3 validation -> 4 deterministic execution -> 5 provenance
// Five lessons show what each stage guarantees: a plan that runs, the same plan giving the same
// result, proposals that never run, confirmation bound to one exact plan, and a provenance record
// that shows any change made to it. The lessons run offline with prepared proposals; your own
// requests need an LLM (GEOKERNEL_LLM_PROVIDER). Electron port of the Qt example.

const fs = require("fs");
const path = require("path");
const { Worker } = require("worker_threads");
const { app, BrowserWindow } = require("electron");

// The agent API ships after geokernel-electron 1.5.40. Until then, point
// GEOKERNEL_ELECTRON_MODULE at a GeoKernel.Electron checkout that has it.
const GEOKERNEL_MODULE = process.env.GEOKERNEL_ELECTRON_MODULE || "geokernel-electron";
const { GisAgent, ViewerTool, ViewerWindow, findBinDir } = require(GEOKERNEL_MODULE);

const TITLE = "Agent Planner Basics";
const DATA_DIR = path.join(__dirname, "data");
const LESSON_TITLES = [
  "1. A plan that reads data and changes the view",
  "2. Same plan, same result",
  "3. Proposals that never run",
  "4. Changing data needs confirmation",
  "5. A record that shows any change",
];
const CONTROL = Object.freeze({ LESSON: 1, TYPED: 10, PLAN: 11, RUN: 12, UNDO: 13, PLANNER: 14 });
// Bottom to top; each new layer becomes index 0.
const LAYERS = [
  ["parks.geojson", { fillColor: "#A1D99B", fillOpacity: 255, lineColor: "#41AB5D", lineWidth: 1.0 }],
  ["streets.geojson", { lineColor: "#9E9E9E", lineWidth: 3.0 }],
  ["buildings.geojson", { fillColor: "#E7D8C3", fillOpacity: 255, lineColor: "#A08B70", lineWidth: 0.8 }],
  ["schools.geojson", { pointColor: "#2171B5", fillColor: "#2171B5", lineColor: "#08306B", pointSize: 12.0, lineWidth: 1.2 }],
];

const lessons = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "planner-lessons.json"), "utf8"));
const provider = (process.env.GEOKERNEL_LLM_PROVIDER || "").trim().toLowerCase();
const model = (process.env.GEOKERNEL_LLM_MODEL || "").trim() || (provider === "anthropic" ? "claude-opus-5-5" : "model not set");
const smoke = process.argv.includes("--smoke");  // run the five lessons, print them, quit

let viewer = null, agent = null, keeperWindow = null, eventPump = null, closing = false, controlsReady = false;
let viewerWasVisible = false, viewerHiddenSince = 0, busy = false, pending = null;
let typed = provider ? "Show the parks with more than 50 trees in dark green" : "";
const runs = [];  // completed steps per executed workflow, for undo

// ------------------------------------------------------------------ output

const proposalText = (value) => (typeof value === "string" ? value : JSON.stringify(value));
const short = (value) => (value ? `${value.slice(0, 12)}…` : "(none)");
const status = (result) => (result.status === "confirmation-required" ? "confirmation required" : result.status);
const stepsOf = (result) => result.completedSteps || 0;

function log(text) {
  viewer.appendLog(text);
  if (smoke) console.log(text);
}
const heading = (lesson, title) => { log(""); log(`━━ ${lesson ? `Lesson ${lesson} · ` : ""}${title}`); };
const line = (stage, text) => log(`${stage}  ${text}`);
const detail = (text) => log(`      ${text}`);
const note = (text) => log(text);

// ------------------------------------------------------------------ stages

function execute(proposal, confirmedPlanId = null) {
  const result = agent.run(proposal, confirmedPlanId);
  if (stepsOf(result) > 0) runs.push(stepsOf(result));
  return result;
}

function reset() {
  while (runs.length) agent.undo(runs.pop());
}

const records = () => agent.provenance().records || [];

function stageRequest(request) { line("① Request", `“${request}”`); }

function stageProposal(source, proposal) {
  line("② Proposal", source);
  let plan = null;
  try { plan = JSON.parse(proposal); } catch { /* prose, not a plan */ }
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    detail(proposal.slice(0, 160));
    return;
  }
  const { steps = [], ...rest } = plan;
  detail(`${JSON.stringify(rest).slice(0, -1)},"steps":[`);
  for (const step of steps) detail(`  ${JSON.stringify(step)}`);
  detail("]}");
}

function stageValidation(proposal) {
  const evaluation = agent.evaluate(proposal);
  line("③ Validation", `${status(evaluation)} · ${evaluation.code} — ${evaluation.message}`);
  for (const summaryLine of (evaluation.summary || "").split("\n").filter(Boolean)) {
    detail(evaluation.planId ? summaryLine.replace(evaluation.planId, short(evaluation.planId)) : summaryLine);
  }
  return evaluation;
}

function stageExecution(run) {
  line("④ Execution", `${status(run)} · ${stepsOf(run)} steps · ${run.message}`);
  for (const reportLine of (run.report || "").split("\n").filter(Boolean)) detail(reportLine);
}

function stageProvenance(run) {
  const list = records();
  if (!run.provenanceHash || !list.length) {
    line("⑤ Provenance", "nothing ran, nothing recorded");
    return;
  }
  const record = list[list.length - 1];
  line("⑤ Provenance", `record #${record.sequence} · hash ${short(record.hash)} ← previous ${short(record.previousHash)}`);
  detail(`plan    ${short(record.validationAudit?.planId)}`);
  for (const [name, value] of Object.entries(record.inputSha256 || {})) detail(`input   ${name.padEnd(18)} ${short(value)}`);
  detail(`output  ${short(record.outputSha256)} (${(record.stepOutputs || []).length} step outputs)`);
}

// ------------------------------------------------------------------ lessons

function lessonBasic() {
  const lesson = lessons.basic;
  heading(1, lesson.title);
  reset();
  const proposal = proposalText(lesson.proposal);
  stageRequest(lesson.request);
  stageProposal("prepared, exactly as a model returns it", proposal);
  const evaluation = stageValidation(proposal);
  const run = execute(proposal);
  stageExecution(run);
  stageProvenance(run);
  return evaluation.status === "validated" && run.status === "executed";
}

function lessonDeterminism() {
  const proposal = proposalText(lessons.basic.proposal);
  heading(2, "Same plan, same result");
  note("The plan from lesson 1 runs, is undone, and runs again on the same data.");
  reset();
  const first = execute(proposal);
  const firstRecord = records().at(-1);
  line("④ First run", `${status(first)} · ${stepsOf(first)} steps · record #${firstRecord.sequence}`);
  reset();
  const second = execute(proposal);
  const secondRecord = records().at(-1);
  line("④ Second run", `${status(second)} · ${stepsOf(second)} steps · record #${secondRecord.sequence}`);
  const sameInputs = JSON.stringify(firstRecord.inputSha256) === JSON.stringify(secondRecord.inputSha256);
  const sameSteps = JSON.stringify(firstRecord.stepOutputs) === JSON.stringify(secondRecord.stepOutputs);
  const sameOutput = Boolean(firstRecord.outputSha256) && firstRecord.outputSha256 === secondRecord.outputSha256;
  line("⑤ Compare", `input hashes ${sameInputs ? "identical" : "DIFFERENT"} · output ${short(firstRecord.outputSha256)} = `
    + `${short(secondRecord.outputSha256)} ${sameOutput && sameSteps ? "✓ identical, step by step" : "✗ different"}`);
  for (const step of secondRecord.stepOutputs || []) detail(`${step.stepId.padEnd(14)} ${short(step.outputSha256)}`);
  note(`Records #${firstRecord.sequence} and #${secondRecord.sequence} differ only in their execution id, time and chain `
    + "position; anyone can replay a record and compare the output hash.");
  return sameInputs && sameSteps && sameOutput;
}

function lessonRejected() {
  heading(3, "Proposals that never run");
  note("A careless or manipulated model can return anything. Each proposal below goes to the same planner; none reaches the map.");
  reset();
  const before = records().length;
  let allStopped = true;
  lessons.rejected.forEach((item, index) => {
    const proposal = proposalText(item.proposal);
    log("");
    log(`${index + 1}. ${item.title}`);
    stageProposal("bad", proposal);
    const evaluation = agent.evaluate(proposal);
    const run = execute(proposal);
    const stopped = stepsOf(run) === 0 && run.status !== "executed" && evaluation.status !== "validated";
    allStopped = allStopped && stopped;
    line("③ Validation", `${status(evaluation)} · ${evaluation.code} — ${evaluation.message}`);
    line("④ Execution", stopped ? "not started: nothing ran" : "✗ it ran");
    detail(item.why);
  });
  const after = records().length;
  line("⑤ Provenance", `${before} records before, ${after} after: refused proposals leave nothing to record`);
  return allStopped && before === after;
}

function lessonConfirmation() {
  const lesson = lessons.confirm;
  heading(4, lesson.title);
  reset();
  const proposal = proposalText(lesson.proposal);
  stageRequest(lesson.request);
  stageProposal("prepared", proposal);
  const evaluation = stageValidation(proposal);
  const planId = evaluation.planId;

  const unconfirmed = execute(proposal);
  line("④ Run, not confirmed", `${status(unconfirmed)} · ${stepsOf(unconfirmed)} steps ran`);

  const changed = JSON.parse(proposal);
  for (const step of changed.steps) {
    if (step.id === lesson.changedStep) step.parameters.values = lesson.changedValues;
  }
  const changedText = JSON.stringify(changed);
  const changedId = agent.evaluate(changedText).planId;
  const swapped = execute(changedText, planId);
  line("④ Swapped plan", `${lesson.changedTitle}: plan ${short(changedId)} with the confirmation of ${short(planId)} `
    + `→ ${status(swapped)} · ${stepsOf(swapped)} steps ran`);

  const confirmed = execute(proposal, planId);
  line("④ Confirmed run", `the user confirms plan ${short(planId)}`);
  stageExecution(confirmed);
  stageProvenance(confirmed);
  return evaluation.status === "confirmation-required"
    && unconfirmed.status === "confirmation-required" && stepsOf(unconfirmed) === 0
    && changedId !== planId
    && swapped.status === "confirmation-required" && stepsOf(swapped) === 0
    && confirmed.status === "executed";
}

function lessonTamper() {
  heading(5, "A record that shows any change");
  if (!records().length) {
    note("No workflow has run yet; running lesson 1 first.");
    lessonBasic();
  }
  const exported = agent.provenance();
  line("⑤ Export", `${exported.records.length} records, ${JSON.stringify(exported).length} bytes of JSON`);
  for (const record of exported.records) {
    detail(`#${record.sequence} ${record.executionId.padEnd(12)} ${short(record.hash)} ← ${short(record.previousHash)}`);
  }
  const intact = agent.verifyProvenance(exported);
  line("⑤ Verify", intact.verified ? "✓ every record matches its hash and the chain" : `✗ ${intact.message}`);

  // Somebody edits one output hash in the saved file.
  const edited = JSON.parse(JSON.stringify(exported));
  const hash = edited.records[0].outputSha256;
  edited.records[0].outputSha256 = hash.slice(0, -1) + (hash.endsWith("0") ? "1" : "0");
  const broken = agent.verifyProvenance(edited);
  const detected = !broken.verified && broken.brokenAtSequence === 1;
  line("⑤ Edited copy", "record #1 output hash changed in one character → "
    + (detected ? "✗ record 1 no longer matches its hash: the change is detected" : "not detected"));
  note("Each record's hash covers the normalized plan, the validation decision, the input and output hashes and the previous record's hash.");
  return intact.verified && detected;
}

const LESSONS = [lessonBasic, lessonDeterminism, lessonRejected, lessonConfirmation, lessonTamper];

function runLesson(index) {
  if (!agent || busy) return false;
  pending = null;
  const ok = LESSONS[index]();
  viewer.refreshLayers();
  viewer.setStatusText(`Lesson ${index + 1} ${ok ? "done" : "did not behave as described"}`);
  refreshControls();
  return ok;
}

// ------------------------------------------------------------------ your own request

function proposeWithModel(request, grounding) {
  return new Promise((resolve) => {
    const worker = new Worker(path.join(__dirname, "planner-worker.js"), {
      workerData: { module: GEOKERNEL_MODULE, intent: request, grounding, binDir: findBinDir() },
    });
    worker.once("message", resolve);
    worker.once("error", (error) => resolve({ error: error.message }));
  });
}

async function planOwn() {
  const request = typed.trim();
  if (!request || busy || !agent || !provider) return;
  pending = null;
  heading(0, "Your request");
  reset();
  stageRequest(request);
  busy = true;
  viewer.setStatusText("Asking the model for a plan…");
  refreshControls();
  const { proposal, error } = await proposeWithModel(request, `${agent.grounding()}\n${lessons.groundingNotes}`);
  busy = false;
  if (!viewer) return;
  viewer.setStatusText("");
  if (error) {
    line("② Proposal", `the model returned no plan: ${error}`);
  } else {
    stageProposal("from the model", proposal);
    const evaluation = stageValidation(proposal);
    if (evaluation.status === "validated" || evaluation.status === "confirmation-required") {
      pending = { proposal, evaluation };
      note(evaluation.needsConfirmation.length
        ? "The plan changes data. Clicking Run (confirms this plan) confirms this exact plan."
        : "Click Run to execute the plan.");
    }
  }
  refreshControls();
}

function runOwn() {
  if (!pending || busy) return;
  const { proposal, evaluation } = pending;
  pending = null;
  // Clicking Run is the user's confirmation of this exact plan.
  const run = execute(proposal, evaluation.needsConfirmation.length ? evaluation.planId : null);
  stageExecution(run);
  stageProvenance(run);
  viewer.refreshLayers();
  refreshControls();
}

// ------------------------------------------------------------------ window

function refreshControls() {
  const ready = Boolean(agent) && !busy;
  LESSON_TITLES.forEach((_, index) => viewer.setControlEnabled(CONTROL.LESSON + index, ready));
  viewer.setControlEnabled(CONTROL.PLAN, ready && Boolean(provider));
  viewer.setControlEnabled(CONTROL.RUN, ready && Boolean(pending));
  viewer.setControlEnabled(CONTROL.UNDO, ready);
}

function onControlChanged(controlId, numericValue, textValue) {
  if (!viewer || !controlsReady) return;
  if (controlId >= CONTROL.LESSON && controlId < CONTROL.LESSON + LESSON_TITLES.length) {
    runLesson(controlId - CONTROL.LESSON);
    return;
  }
  switch (controlId) {
    case CONTROL.TYPED: typed = textValue; break;
    case CONTROL.PLAN: planOwn(); break;
    case CONTROL.RUN: runOwn(); break;
    case CONTROL.UNDO: reset(); viewer.refreshLayers(); viewer.setStatusText("Every lesson result was undone"); break;
    default: break;
  }
}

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

async function start() {
  if (typeof GisAgent !== "function" || typeof GisAgent.prototype.verifyProvenance !== "function") {
    throw new Error("This geokernel-electron package has no agent API with provenance verification. AgentPlannerBasics needs a "
      + "release newer than 1.5.40 (or GEOKERNEL_ELECTRON_MODULE pointing at a GeoKernel.Electron checkout with it).");
  }
  closing = false;
  verifyQtPlatformPlugin();
  keeperWindow = new BrowserWindow({ width: 1, height: 1, show: false, skipTaskbar: true, webPreferences: { sandbox: true } });
  viewer = new ViewerWindow({ title: TITLE, width: 1440, height: 900, navigationToolbar: false });
  viewer.addControlPanel({
    title: "Planner, stage by stage",
    width: 360,
    controls: [
      ...LESSON_TITLES.map((text, index) => ({ id: CONTROL.LESSON + index, type: "button", text })),
      { id: CONTROL.TYPED, type: "text", label: "Your own request", value: typed,
        placeholder: provider ? "" : "Set GEOKERNEL_LLM_PROVIDER to plan your own requests" },
      { id: CONTROL.PLAN, type: "button", text: "Plan" },
      { id: CONTROL.RUN, type: "button", text: "Run (confirms this plan)" },
      { id: CONTROL.UNDO, type: "button", text: "Undo all" },
      { id: CONTROL.PLANNER, type: "text", label: "Your requests",
        value: provider ? `${provider} (${model})` : "lessons run offline", readOnly: true },
    ],
  }, onControlChanged);
  viewer.addLogPanel("Planner stages");
  viewer.setTool(ViewerTool.PAN);
  viewer.show();
  viewer.processEvents();
  for (const [file, style] of LAYERS) {
    viewer.addLayerFile(path.join(DATA_DIR, file));
    viewer.setLayerStyle(0, style);
  }
  viewer.refreshLayers();
  viewer.fullExtent();
  agent = new GisAgent(viewer);
  startEventPump();
  controlsReady = true;
  note("Each lesson sends a request through the planner's five stages: ① request → ② proposal → ③ validation → "
    + "④ execution → ⑤ provenance. A lesson starts from the original map; its result stays on the map.");
  refreshControls();
  if (smoke) {
    const results = LESSONS.map((_, index) => runLesson(index));
    results.forEach((ok, index) => console.log(`smoke | lesson ${index + 1}: ${ok ? "ok" : "FAILED"}`));
    setTimeout(() => finishAndExit(results.every(Boolean) ? 0 : 2), 500);
  }
}

function stop() {
  if (eventPump) clearInterval(eventPump);
  eventPump = null;
  controlsReady = false;
  if (agent) { try { agent.close(); } catch { /* already closed */ } }
  agent = null;
  if (viewer) { try { viewer.close(); } catch { /* Native window may already be gone. */ } }
  viewer = null;
  if (keeperWindow) keeperWindow.destroy();
  keeperWindow = null;
}

module.exports = { start, stop };
