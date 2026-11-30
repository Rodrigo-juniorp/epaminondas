"use strict";

const { app, BrowserWindow, ipcMain, shell, clipboard } = require("electron");
const path = require("node:path");
const crypto = require("node:crypto");
const store = require("./store");
const providers = require("./providers");

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const TEST_MODE = Boolean(
  process.env.EPAMINONDAS_SMOKE_TEST || process.env.EPAMINONDAS_SCREENSHOT || process.env.EPAMINONDAS_UI_CHECK,
);
const activeRequests = new Map();

app.setAppUserModelId("com.rodrigojunior.epaminondas");

if (TEST_MODE) {
  // Perfil isolado: os testes não tocam no histórico nem nas chaves reais.
  app.setPath("userData", path.join(app.getPath("temp"), `epaminondas-test-${process.pid}`));
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: "#0b0d12",
    autoHideMenuBar: true,
    title: "Epaminondas",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());

  // Nada de janelas novas dentro do app: links abrem no navegador do sistema.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault();
      openSafeExternal(url);
    }
  });

  if (DEV_URL) {
    mainWindow.loadURL(DEV_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
    for (const controller of activeRequests.values()) controller.abort();
    activeRequests.clear();
  });
}

function openSafeExternal(rawUrl) {
  try {
    const url = new URL(String(rawUrl));
    if (url.protocol === "http:" || url.protocol === "https:") {
      shell.openExternal(url.toString());
    }
  } catch {
    /* URL inválida: ignora */
  }
}

function sendEvent(sender, payload) {
  if (!sender.isDestroyed()) {
    sender.send("chat:event", payload);
  }
}

function normalizeChatRequest(payload) {
  if (!payload || typeof payload !== "object") throw new Error("Pedido inválido.");
  const { requestId, providerId, model } = payload;
  if (!requestId || typeof requestId !== "string") throw new Error("requestId ausente.");
  if (!providerId) throw new Error("Provedor ausente.");
  if (!model) throw new Error("Modelo ausente.");
  const messages = Array.isArray(payload.messages) ? payload.messages.slice(-120) : [];
  const totalChars = messages.reduce((acc, m) => acc + (typeof m?.content === "string" ? m.content.length : 0), 0);
  if (totalChars > 2_000_000) throw new Error("Conversa grande demais para enviar.");
  return {
    requestId,
    providerId,
    model: String(model),
    messages,
    system: typeof payload.system === "string" ? payload.system.slice(0, 100_000) : "",
    temperature: Number.isFinite(payload.temperature) ? payload.temperature : 0.7,
    maxTokens: Number.isFinite(payload.maxTokens) ? Math.min(32000, Math.max(16, payload.maxTokens)) : undefined,
  };
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

ipcMain.handle("app:info", () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: process.platform,
  configPath: store.configPath(),
  home: app.getPath("home"),
}));

ipcMain.handle("state:get", () => ({
  ...store.getPublicState(),
  providers: providers.listProviders(),
}));

ipcMain.handle("keys:set", (_event, { providerId, key }) => {
  if (!providers.PROVIDERS[providerId]) throw new Error("Provedor desconhecido.");
  store.setKey(providerId, key);
  return store.getPublicState();
});

ipcMain.handle("keys:remove", (_event, { providerId }) => {
  store.removeKey(providerId);
  return store.getPublicState();
});

ipcMain.handle("settings:update", (_event, patch) => {
  if (patch?.prefs && typeof patch.prefs === "object") store.setPrefs(patch.prefs);
  if (patch?.baseUrl?.providerId) {
    store.setBaseUrl(patch.baseUrl.providerId, patch.baseUrl.url);
  }
  return store.getPublicState();
});

ipcMain.handle("models:list", (_event, { providerId }) => {
  const cfg = store.getConfig();
  return providers.listModels(providerId, { ...cfg, keys: collectKeys(cfg) });
});

ipcMain.handle("chat:start", (event, payload) => {
  const request = normalizeChatRequest(payload);
  const sender = event.sender;
  const controller = new AbortController();
  activeRequests.set(request.requestId, controller);

  const cfg = store.getConfig();
  const config = { ...cfg, keys: collectKeys(cfg) };
  const timeout = AbortSignal.timeout(providers.REQUEST_TIMEOUT_MS);
  const signal = AbortSignal.any([controller.signal, timeout]);

  sendEvent(sender, { requestId: request.requestId, type: "queued" });

  providers
    .stream({
      ...request,
      config,
      signal,
      emit: (evt) => sendEvent(sender, { requestId: request.requestId, ...evt }),
    })
    .catch((err) => {
      if (controller.signal.aborted) {
        sendEvent(sender, { requestId: request.requestId, type: "aborted" });
        return;
      }
      if (timeout.aborted) {
        sendEvent(sender, {
          requestId: request.requestId,
          type: "error",
          message: "A resposta demorou mais de 5 minutos e foi encerrada.",
        });
        return;
      }
      sendEvent(sender, {
        requestId: request.requestId,
        type: "error",
        message: err?.message || "Erro inesperado ao falar com o provedor.",
      });
    })
    .finally(() => {
      activeRequests.delete(request.requestId);
    });

  return { started: true, requestId: request.requestId };
});

ipcMain.handle("chat:abort", (_event, { requestId }) => {
  const controller = activeRequests.get(requestId);
  if (!controller) return { aborted: false };
  controller.abort();
  activeRequests.delete(requestId);
  return { aborted: true };
});

ipcMain.handle("shell:open", (_event, { url }) => {
  openSafeExternal(url);
  return true;
});

ipcMain.handle("clipboard:write", (_event, { text }) => {
  clipboard.writeText(String(text ?? ""));
  return true;
});

function collectKeys(cfg) {
  const keys = {};
  for (const providerId of Object.keys(providers.PROVIDERS)) {
    keys[providerId] = store.getKey(providerId);
  }
  return keys;
}

// ---------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// Evita que um renderer malicioso navegue para fora do app carregando módulos.
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

// Usado apenas como sanity check em CI / testes de fumaça.
if (process.env.EPAMINONDAS_SMOKE_TEST === "1" || process.env.EPAMINONDAS_SCREENSHOT || process.env.EPAMINONDAS_UI_CHECK) {
  app.whenReady().then(() => {
    setTimeout(async () => {
      try {
        if (!mainWindow) throw new Error("janela não criada");
        mainWindow.webContents.on("console-message", (_e, level, message) => {
          console.log(`SMOKE_CONSOLE[${level}]`, message);
        });
        if (process.env.EPAMINONDAS_SCREENSHOT) {
          const image = await mainWindow.webContents.capturePage();
          require("node:fs").writeFileSync(process.env.EPAMINONDAS_SCREENSHOT, image.toPNG());
          console.log("SMOKE_SCREENSHOT", process.env.EPAMINONDAS_SCREENSHOT);
          app.exit(0);
          return;
        }
        if (process.env.EPAMINONDAS_UI_CHECK) {
          const fs = require("node:fs");
          const script = fs.readFileSync(process.env.EPAMINONDAS_UI_CHECK, "utf8");
          const output = await mainWindow.webContents.executeJavaScript(script);
          console.log("SMOKE_UI", output);
          app.exit(0);
          return;
        }
        const result = await mainWindow.webContents.executeJavaScript(
          `JSON.stringify({
            title: document.title,
            app: !!document.querySelector("#root > .app"),
            sidebar: !!document.querySelector(".sidebar"),
            composer: !!document.querySelector(".composer"),
            hero: !!document.querySelector(".hero"),
            text: (document.body.innerText || "").slice(0, 160),
          })`,
        );
        console.log("SMOKE_RESULT", result);

        // Exercita o caminho preload -> IPC -> store sem depender de chaves reais.
        const ipc = await mainWindow.webContents.executeJavaScript(
          `(async () => {
            const api = window.epaminondas;
            const before = await api.getState();
            const saved = await api.setKey("groq", "gsk_smoke_test_only");
            const withKey = saved.keys.groq === true;
            const removed = await api.removeKey("groq");
            const withoutKey = removed.keys.groq === false;
            const ollama = await api.listModels("ollama");
            return JSON.stringify({
              providers: before.providers.length,
              encryption: before.encryptionAvailable,
              withKey,
              withoutKey,
              ollamaOk: ollama.ok,
            });
          })()`,
        );
        console.log("SMOKE_IPC", ipc);
      } catch (err) {
        console.error("SMOKE_FAIL", err && err.message);
      }
      app.exit(0);
    }, 3500);
  });
}
