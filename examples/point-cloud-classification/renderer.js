"use strict";
const element = (id) => document.getElementById(id);
// The viewer's classification colours (ASPRS / LiDAR HD codes).
const BASE = ["#aaaaaa", "#e6d2a0", "#966941", "#46b950", "#1e9132", "#0f691e", "#eb5f41", "#eb28eb", "#e6c81e", "#328cf0"];
const COLORS = { 10: "#7d55a5", 11: "#5f5f64", 12: "#cdcdcd", 13: "#faa528", 14: "#faa528", 15: "#faa528", 16: "#faa528",
  17: "#a53ccd", 18: "#ff008c", 64: "#00bec8", 65: "#ff96c8", 66: "#b996ff" };
const number = (value) => value.toLocaleString("en-US");

function action(name, value) {
  element("errors").textContent = "";
  window.pcc.action(name, value).catch((error) => { element("errors").textContent = error.message; });
}
element("classify").addEventListener("click", () => action("classify", element("provider").value));
element("display").addEventListener("change", () => action("display", Number(element("display").value)));
element("reset").addEventListener("click", () => action("reset"));

window.pcc.onStatus((state) => {
  element("status").textContent = state.message;
  if (state.percent !== null) element("progress").value = state.percent;
  element("classify").disabled = state.busy || !state.ready;
  element("provider").disabled = state.busy;
  element("display").disabled = state.busy || !state.ready;
});
window.pcc.onDisplay((value) => { element("display").value = String(value); });
window.pcc.onError((message) => { element("errors").textContent = message; });
window.pcc.onResult((result) => {
  element("progress").value = 100;
  const scores = new Map((result.evaluation?.classes ?? []).map((score) => [score.name, score]));
  const rows = element("classes");
  rows.replaceChildren(...result.classes.map((item) => {
    const score = scores.get(item.name);
    const row = document.createElement("tr");
    const name = document.createElement("td");
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = COLORS[item.code] ?? BASE[item.code % 10];
    name.append(swatch, `${item.name} (${item.code})`);
    row.append(name);
    const share = result.points > 0 ? (100 * item.points / result.points).toFixed(1) + " %" : "–";
    for (const text of [number(item.points), share, score ? number(score.referencePoints) : "–",
      score && score.referencePoints > 0 ? score.iou.toFixed(3) : "–"]) {
      const cell = document.createElement("td");
      cell.textContent = text;
      row.append(cell);
    }
    return row;
  }));
  let text = `${number(result.points)} points in ${result.windows} windows on ${result.provider}, ` +
    `${(result.elapsedMilliseconds / 1000).toFixed(1)} s.`;
  if (result.fallbackReason) text += " " + result.fallbackReason;
  if (result.evaluation) {
    text += `\nAgreement with the source classes: ${(100 * result.evaluation.overallAccuracy).toFixed(1)} % of points; ` +
      `mean IoU ${result.evaluation.meanIou.toFixed(3)} over the ${result.evaluation.meanIouClasses} classes the source contains.`;
  }
  element("summary").textContent = text;
});
