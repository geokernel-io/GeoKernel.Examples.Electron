"use strict";

// Spatial embedding search: places that look alike, but only in one CRS, one area and one time span.
// The AlphaEarth embeddings of the Netherlands (2018 / 2021 / 2024, 1 km cells in UTM zones 31N and
// 32N, GeoKernel.SampleData) become 227 424 records of a geokernel-electron SpatialEmbeddingIndex,
// each with its extent, CRS and year. A query takes a seed cell's embedding with a CRS, an extent and
// years; the index returns the most similar records that pass all three filters and counts what each
// filter rejected. Electron port of the Qt example.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");
const { app, BrowserWindow } = require("electron");

// The embedding index binding ships after geokernel-electron 1.5.40. Until then, point
// GEOKERNEL_ELECTRON_MODULE at a GeoKernel.Electron checkout that has it.
const GEOKERNEL_MODULE = process.env.GEOKERNEL_ELECTRON_MODULE || "geokernel-electron";
const { SpatialEmbeddingIndex, ViewerTool, ViewerWindow, findBinDir } = require(GEOKERNEL_MODULE);

const TITLE = "Spatial embedding search";
const DATA = { url: "https://github.com/geokernel-io/GeoKernel.SampleData/releases/download/v1/netherlands_alphaearth_2018_2024_1km_v1.zip",
  sha: "6d28e052793bd19c44e6c6e0ce22b52d12e392cbf83b5df931aa90652579762b", required: "embeddings.json" };
const YEARS = [2018, 2021, 2024];
const ATTRIBUTION = "The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind (CC BY 4.0) · "
  + "2018, 2021 and 2024 layers, Source Cooperative mirror, resampled to 1 km by GeoKernel";
const CONTROL = Object.freeze({ PLACE: 1, SEED_YEAR: 2, EXTENT: 3, FROM: 4, TO: 5, SEARCH: 6, MATCHES: 7, PROGRESS: 8 });
const RESULT_LAYERS = ["query-extent", "matches", "seed"];
const STYLES = {
  "query-extent": { lineColor: "#FFD400", lineWidth: 2.0, fillOpacity: 0 },
  matches: { pointColor: "#E31A1C", fillColor: "#E31A1C", lineColor: "#7F0000", pointSize: 9.0, lineWidth: 1.0 },
  seed: { pointColor: "#1F78B4", fillColor: "#1F78B4", lineColor: "#FFFFFF", pointSize: 12.0, lineWidth: 1.5 },
};

const smoke = process.argv.includes("--smoke");  // three searches that each show one filter, print, quit
let viewer = null, keeperWindow = null, eventPump = null, controlsReady = false, closing = false;
let data = null, index = null, last = null;
const choice = { place: 0, seedYear: 2024, extent: 0, from: 2024, to: 2024 };
const output = fs.mkdtempSync(path.join(os.tmpdir(), "geokernel-embedding-search-"));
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

// ------------------------------------------------------------------ data and index

function loadData(directory) {
  const meta = JSON.parse(fs.readFileSync(path.join(directory, "embeddings.json"), "utf8"));
  const raw = fs.readFileSync(path.join(directory, "embeddings.bin"));
  const centers = fs.readFileSync(path.join(directory, "centers.bin"));
  return {
    directory, meta,
    grid: (year, crs) => meta.grids.find(g => g.year === year && g.crs === crs),
    embedding(grid, column, row) {
      const start = grid.offset + (row * grid.width + column) * 64;
      const values = new Array(64);
      let any = false;
      for (let i = 0; i < 64; i += 1) {
        const v = raw.readInt8(start + i);
        any = any || v !== -128;
        values[i] = v / meta.scale;
      }
      return any ? values : null;
    },
    cellExtent(grid, column, row) {
      const s = grid.cellSize, x0 = grid.originX + column * s, y1 = grid.originY - row * s;
      return [x0, y1 - s, x0 + s, y1];
    },
    center(crs, column, row) {
      const entry = meta.centers.find(c => c.crs === crs);
      const offset = entry.offset + (row * entry.width + column) * 8;
      return [centers.readFloatLE(offset), centers.readFloatLE(offset + 4)];
    },
  };
}

const yearsRange = (first, lastYear) => ({ startUtc: `${first}-01-01T00:00:00Z`, endUtc: `${lastYear + 1}-01-01T00:00:00Z` });

// One record per cell with data: its 1 km extent in the zone's CRS and the year as time range. Built a
// few rows at a time, so the native window keeps pumping events.
async function buildIndex() {
  const built = new SpatialEmbeddingIndex(64, { method: "hnsw", efConstruction: 64 });
  const total = data.meta.records;
  const started = Date.now();
  let added = 0;
  for (const grid of data.meta.grids) {
    const zone = grid.crs.slice(-2), time = yearsRange(grid.year, grid.year);
    for (let row = 0; row < grid.height; row += 1) {
      if (closing) { built.close(); throw new Error("Cancelled."); }
      for (let column = 0; column < grid.width; column += 1) {
        const embedding = data.embedding(grid, column, row);
        if (!embedding) continue;
        built.add({ id: `${grid.year}-${zone}-${column}-${row}`, embedding, crs: grid.crs, time,
          extent: data.cellExtent(grid, column, row), metadata: { year: grid.year, column, row } });
        added += 1;
      }
      if (row % 16 === 0) {
        report(100 * added / total, `Building the index: ${added.toLocaleString("en")} of ${total.toLocaleString("en")} records…`);
        await new Promise(resolve => setImmediate(resolve));
      }
    }
  }
  report(100, `Index built: ${added.toLocaleString("en")} records in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
  return built;
}

// ------------------------------------------------------------------ searching

function showBackground(year) {
  // The previews are the bottom three layers: 2018 at the very bottom, then 2021, then 2024.
  const count = viewer.layerCount();
  YEARS.forEach((previewYear, offset) => viewer.setLayerVisible(count - 1 - offset, previewYear === year));
}

// GeoJSON layers in WGS84 (cell centres from centers.bin); the viewer projects them onto the map.
function showResults(place, extent, matches) {
  const point = (lon, lat, properties) => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [lon, lat] } });
  const layers = {
    "query-extent": [{ type: "Feature", properties: { name: extent.name }, geometry: { type: "Polygon", coordinates: [extent.outline] } }],
    matches: matches.map((m, i) => point(...data.center(m.crs, m.metadata.column, m.metadata.row), { rank: i + 1, similarity: m.similarity, year: m.metadata.year })),
    seed: [point(place.lon, place.lat, { name: place.name })],
  };
  for (const name of RESULT_LAYERS) {
    viewer.removeLayerByName(name);
    const file = path.join(output, `${name}.geojson`);
    fs.writeFileSync(file, JSON.stringify({ type: "FeatureCollection", features: layers[name] }));
    viewer.addLayerFile(file);
    viewer.setLayerStyle(0, STYLES[name]);
  }
  viewer.refreshLayers();
}

// The query: the seed cell's embedding with the CRS, extent and time filters. True when every match passes them.
function run(place, seedYear, extent, first, lastYear, maximum = 20) {
  const crs = extent.crs;
  const request = { embedding: data.embedding(data.grid(seedYear, place.crs), place.column, place.row), extent: extent.extent, crs,
    time: yearsRange(first, lastYear), maximumResults: maximum };
  const started = process.hrtime.bigint();
  const result = index.query(request);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  last = result;
  const matches = result.matches;
  viewer.appendLog("");
  viewer.appendLog(`━━ ${place.name}, ${seedYear} → ${crs}, ${extent.name}, ${first}–${lastYear}`);
  viewer.appendLog(`${matches.length} matches in ${ms.toFixed(1)} ms among ${index.size.toLocaleString("en")} records.`);
  viewer.appendLog(`Similarity evaluated: ${result.candidatesExamined.toLocaleString("en")}${result.candidateBudgetReached ? " (evaluation budget reached)" : ""}`);
  viewer.appendLog(`Rejected by the CRS filter (not ${crs}): ${result.crsRejected.toLocaleString("en")}`);
  viewer.appendLog(`Rejected by the extent filter (outside ${extent.name}): ${result.spatialRejected.toLocaleString("en")}`);
  viewer.appendLog(`Rejected by the time filter (not ${first}–${lastYear}): ${result.temporalRejected.toLocaleString("en")}`);
  viewer.appendLog(place.crs !== crs
    ? `The seed is a cell in ${place.crs}; its embedding is compared with records in ${crs}, never its extent.`
    : "Every match shares the query's CRS, intersects its extent and lies in its years.");
  viewer.setControlOptions(CONTROL.MATCHES, matches.length
    ? matches.map((m, i) => `${i + 1}. ${m.metadata.year} · ${m.similarity.toFixed(3)} (${m.id})`) : ["(no match)"]);
  showResults(place, extent, matches);
  showBackground(lastYear);
  viewer.setStatusText(`Seed: ${place.name}, ${seedYear} (cell ${place.column}, ${place.row} in ${place.crs}).`);
  // The guarantee: nothing comes from outside the filters.
  const box = extent.extent;
  return matches.length > 0 && matches.every(m => m.crs === crs && m.metadata.year >= first && m.metadata.year <= lastYear
    && m.extent[0] <= box[2] && m.extent[2] >= box[0] && m.extent[1] <= box[3] && m.extent[3] >= box[1]);
}

function searchCurrent() {
  const place = data.meta.places[choice.place];
  const extent = data.meta.extents[choice.extent];
  run(place, choice.seedYear, extent, Math.min(choice.from, choice.to), Math.max(choice.from, choice.to));
}

function zoomToMatch(position) {
  const match = last?.matches?.[position];
  if (!match) return;
  // The match is in a UTM zone, the map in RD New (the previews' CRS).
  const e = match.extent;
  const rd = viewer.transformPoint(Number(match.crs.slice(5)), 28992, (e[0] + e[2]) / 2, (e[1] + e[3]) / 2);
  if (rd) viewer.setViewExtent([rd.x - 8000, rd.y - 8000, rd.x + 8000, rd.y + 8000]);
}

function runChecks() {
  const place = name => data.meta.places.find(p => p.name === name);
  const extent = (crs, name) => data.meta.extents.find(e => e.crs === crs && e.name === name);
  const checks = [
    ["time: solar park 2024, zone 31, 2018 only", [place("Solar park"), 2024, extent("EPSG:32631", "Whole zone 31 (west of 6° E)"), 2018, 2018]],
    ["extent: greenhouses 2024, zone 31, Randstad, all years", [place("Greenhouses"), 2024, extent("EPSG:32631", "Randstad"), 2018, 2024]],
    ["crs: solar park 2024 (zone 31) searched in zone 32, Groningen and Drenthe, 2024",
      [place("Solar park"), 2024, extent("EPSG:32632", "Groningen and Drenthe"), 2024, 2024]],
  ];
  const results = checks.map(([label, args]) => {
    const ok = run(...args);
    const best = last.matches.length ? last.matches[0].similarity.toFixed(3) : "0";
    console.log(`smoke | ${label}: ${ok ? "ok" : "FAILED"} — ${last.matches.length} matches, best ${best}, `
      + `rejected crs ${last.crsRejected} / extent ${last.spatialRejected} / time ${last.temporalRejected}`);
    return ok;
  });
  setTimeout(() => finishAndExit(results.every(Boolean) ? 0 : 2), 1000);
}

// ------------------------------------------------------------------ window

function onControlChanged(controlId, numericValue, textValue) {
  if (!viewer || !controlsReady || !index) return;
  switch (controlId) {
    case CONTROL.PLACE: choice.place = Math.round(numericValue); break;
    case CONTROL.SEED_YEAR: choice.seedYear = YEARS[Math.round(numericValue)] ?? choice.seedYear; break;
    case CONTROL.EXTENT: choice.extent = Math.round(numericValue); break;
    case CONTROL.FROM: choice.from = YEARS[Math.round(numericValue)] ?? choice.from; break;
    case CONTROL.TO: choice.to = YEARS[Math.round(numericValue)] ?? choice.to; break;
    case CONTROL.SEARCH: searchCurrent(); break;
    case CONTROL.MATCHES: zoomToMatch(Number.parseInt(textValue, 10) - 1); break;
    default: break;
  }
}

function finishAndExit(code = 0) {
  if (closing) return;
  closing = true;
  stop();
  app.exit(code);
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
  if (typeof SpatialEmbeddingIndex !== "function") {
    throw new Error("This geokernel-electron package has no SpatialEmbeddingIndex. SpatialEmbeddingSearch needs a release newer than 1.5.40 "
      + "(or GEOKERNEL_ELECTRON_MODULE pointing at a GeoKernel.Electron checkout with it).");
  }
  closing = false;
  verifyQtPlatformPlugin();
  keeperWindow = new BrowserWindow({ width: 1, height: 1, show: false, skipTaskbar: true, webPreferences: { sandbox: true } });
  viewer = new ViewerWindow({ title: TITLE, width: 1460, height: 920, navigationToolbar: true });
  viewer.addControlPanel({
    title: TITLE,
    width: 380,
    controls: [
      { id: CONTROL.PLACE, type: "combo", label: "Look for places like", options: ["(loading)"], value: "(loading)" },
      { id: CONTROL.SEED_YEAR, type: "combo", label: "Seed year", options: YEARS.map(String), value: "2024" },
      { id: CONTROL.EXTENT, type: "combo", label: "Search in (CRS · extent)", options: ["(loading)"], value: "(loading)" },
      { id: CONTROL.FROM, type: "combo", label: "From year", options: YEARS.map(String), value: "2024" },
      { id: CONTROL.TO, type: "combo", label: "To year", options: YEARS.map(String), value: "2024" },
      { id: CONTROL.SEARCH, type: "button", text: "Search" },
      { id: CONTROL.MATCHES, type: "combo", label: "Matches (pick to zoom)", options: ["(search first)"], value: "(search first)" },
      { id: CONTROL.PROGRESS, type: "progress", label: "Progress", value: 0 },
    ],
  }, onControlChanged);
  viewer.addLogPanel("Filters");
  viewer.setAttributionText(ATTRIBUTION);
  viewer.setTool(ViewerTool.PAN);
  viewer.show();
  viewer.processEvents();
  eventPump = setInterval(() => {
    if (!viewer) return;
    viewer.processEvents();
    if (!viewer.isVisible() && controlsReady) finishAndExit();
  }, 16);
  controlsReady = true;
  try {
    report(0, "Preparing the Netherlands AlphaEarth embeddings (14 MB on the first run)…");
    const manifest = await prepareAsset(DATA, report);
    data = loadData(path.dirname(manifest));
    index = await buildIndex();
  } catch (error) {
    report(0, error.message);
    if (smoke) { console.log(`smoke | error: ${error.message}`); setTimeout(() => finishAndExit(2), 500); }
    return;
  }
  // The map is in RD New, the CRS of the false-colour previews; they stay at the bottom.
  for (const year of YEARS) {
    viewer.addLayerFile(path.join(data.directory, `preview_${year}.tif`));
    viewer.setLayerOpacity(0, 0.75);
  }
  showBackground(2024);
  viewer.setViewExtent([0, 300000, 300000, 625000]);
  const places = data.meta.places.map(p => `${p.name} — ${p.note}`);
  viewer.setControlOptions(CONTROL.PLACE, places);
  viewer.setControlOptions(CONTROL.EXTENT, data.meta.extents.map(e => `${e.crs} · ${e.name}`));
  viewer.appendLog(`Ready: ${index.size.toLocaleString("en")} records (3 years × 2 UTM zones). Pick a place, an extent (it sets the CRS) and years, then Search.`);
  if (smoke) setTimeout(runChecks, 200);
}

function stop() {
  if (eventPump) clearInterval(eventPump);
  eventPump = null;
  controlsReady = false;
  if (index) { try { index.close(); } catch { /* already closed */ } index = null; }
  if (viewer) { try { viewer.close(); } catch { /* Native window may already be gone. */ } }
  viewer = null;
  if (keeperWindow) keeperWindow.destroy();
  keeperWindow = null;
}

module.exports = { start, stop };
