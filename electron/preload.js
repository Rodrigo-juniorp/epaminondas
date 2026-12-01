"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const listen = (callback) => {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on("chat:event", handler);
  return () => ipcRenderer.removeListener("chat:event", handler);
};

contextBridge.exposeInMainWorld("epaminondas", {
  getState: () => ipcRenderer.invoke("state:get"),
  setKey: (providerId, key) => ipcRenderer.invoke("keys:set", { providerId, key }),
  removeKey: (providerId) => ipcRenderer.invoke("keys:remove", { providerId }),
  updateSettings: (patch) => ipcRenderer.invoke("settings:update", patch),
  listModels: (providerId) => ipcRenderer.invoke("models:list", { providerId }),
  startChat: (payload) => ipcRenderer.invoke("chat:start", payload),
  abortChat: (requestId) => ipcRenderer.invoke("chat:abort", { requestId }),
  approveTool: (requestId, toolCallId, approved) => ipcRenderer.invoke("chat:approve", { requestId, toolCallId, approved }),
  onChatEvent: listen,
  openExternal: (url) => ipcRenderer.invoke("shell:open", { url }),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", { text }),
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  maximizeWindow: () => ipcRenderer.invoke("window:maximize"),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  isMaximized: () => ipcRenderer.invoke("window:isMaximized"),
  appInfo: () => ipcRenderer.invoke("app:info"),
});
