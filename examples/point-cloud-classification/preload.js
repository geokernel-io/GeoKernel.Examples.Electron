"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pcc", {
  action: (name, value) => ipcRenderer.invoke("pcc:action", name, value),
  onStatus: (callback) => ipcRenderer.on("pcc:status", (_event, value) => callback(value)),
  onResult: (callback) => ipcRenderer.on("pcc:result", (_event, value) => callback(value)),
  onDisplay: (callback) => ipcRenderer.on("pcc:display", (_event, value) => callback(value)),
  onError: (callback) => ipcRenderer.on("pcc:error", (_event, value) => callback(value)),
});
