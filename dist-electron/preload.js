"use strict";
const electron = require("electron");
electron.contextBridge.exposeInMainWorld("electronAPI", {
  openDirectory: () => electron.ipcRenderer.invoke("dialog:openDirectory"),
  analyze: (request) => electron.ipcRenderer.invoke("analyze:run", request),
  execute: (request) => electron.ipcRenderer.invoke("execute:run", request),
  undo: (manifestPath) => electron.ipcRenderer.invoke("execute:undo", manifestPath),
  onProgress: (callback) => {
    const listener = (_event, message) => callback(message);
    electron.ipcRenderer.on("analyze:progress", listener);
    return () => electron.ipcRenderer.removeListener("analyze:progress", listener);
  },
  onExecuteProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    electron.ipcRenderer.on("execute:progress", listener);
    return () => electron.ipcRenderer.removeListener("execute:progress", listener);
  }
});
