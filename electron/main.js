"use strict";

const { app, BrowserWindow, ipcMain, shell, clipboard } = require("electron");
const http = require("node:http");
const path = require("node:path");
const crypto = require("node:crypto");
const store = require("./store");
const providers = require("./providers");
const tools = require("./tools");

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const TEST_MODE = Boolean(
  process.env.EPAMINONDAS_SMOKE_TEST || process.env.EPAMINONDAS_SCREENSHOT || process.env.EPAMINONDAS_UI_CHECK,
);
const AGENT_SMOKE = Boolean(process.env.EPAMINONDAS_AGENT_SMOKE);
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
    frame: false,
    titleBarStyle: "hidden",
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
    maxTokens: Number.isFinite(payload.maxTokens) ? Math.min(32000, Math.max(16, payload.maxTokens)) : 4096,
    agent: payload.agent === true,
    autoApprove: payload.autoApprove === true,
  };
}

const pendingApprovals = new Map();

function describeTool(tc) {
  const args = tc.args || {};
  if (tc.name === "run_command") return `Executar no terminal: ${args.command}${args.cwd ? ` (em ${args.cwd})` : ""}`;
  if (tc.name === "write_file") return `Escrever arquivo: ${args.path}${args.append ? " (acrescentar)" : ""}`;
  if (tc.name === "edit_file") return `Editar arquivo: ${args.path}${args.line_number ? ` (linha ${args.line_number})` : ""}`;
  if (tc.name === "delete_path") return `Excluir: ${args.path}`;
  if (tc.name === "move_path") return `Mover: ${args.from} -> ${args.to}`;
  if (tc.name === "make_directory") return `Criar pasta: ${args.path}`;
  if (tc.name === "change_directory") return `Mudar diretório: ${args.path}`;
  if (tc.name === "write_clipboard") return `Escrever na área de transferência (${String(args.text ?? "").length} caracteres)`;
  if (tc.name === "open_app") return `Abrir aplicativo: ${args.name}`;
  if (tc.name === "send_keys") return `Enviar teclas: ${args.keys}`;
  return `${tc.name}(${JSON.stringify(args).slice(0, 200)})`;
}

function formatToolResult(output) {
  if (!output) return "(sem resultado)";
  if (output.error && !output.ok) return `ERRO: ${output.error}\n${output.output || ""}`.trim();
  return (output.output || "").trim() || "(sem saída)";
}

async function runAgentTurn({ request, config, signal, emit }) {
  const startedAt = Date.now();
  let workingDir = tools.HOME || require("node:os").homedir();

  emit({ type: "queued" });
  emit({ type: "start", provider: request.providerId, model: request.model });

  const systemBase = request.system?.trim() || "";
  const agentSystem = (systemBase ? systemBase + "\n\n" : "") +
    "Você é o Epaminondas em MODO AGENTE. Você pode controlar o computador do usuário através de ferramentas.\n\n" +
    "Ferramentas disponíveis: run_command (PowerShell no Windows/bash no Linux/macOS), read_file, write_file, edit_file, list_directory, find_files, search_text, delete_path, move_path, make_directory, change_directory, read_clipboard, write_clipboard, open_url, fetch_url, open_app, send_keys (Windows), get_system_info, debug_code, install_agent.\n\n" +
    "Diretório de trabalho inicial: " + workingDir + "\n\n" +
    "Como agir:\n" +
    "- Entenda o pedido e execute com ferramentas, sem pedir ao usuário passos que você mesmo pode fazer.\n" +
    "- Para tarefas no PC, prefira run_command quando for mais eficiente (git, npm, python, processos, arquivos, apps, configurações).\n" +
    "- Antes de editar arquivos, leia-os. Use edit_file para mudanças pequenas e write_file para arquivos novos ou reescritas completas. Para substituir uma linha inteira, use edit_file com line_number + new_line.\n" +
    "- Para mover arquivos, escolha destino que ainda não exista (a ferramenta move_path recusa sobrescritões).\n" +
    "- Para depurar código, use a ferramenta debug_code informando o arquivo e a mensagem de erro/stack.\n" +
    "- Verifique o resultado depois de ações importantes.\n" +
    "- Seja claro e objetivo. Explique brevemente o que está fazendo.\n" +
    "- Ações perigosas pedem confirmação automática; quando pedir, descreva bem o que será feito.\n" +
    "- Se uma ferramenta falhar, leia o erro e tente outra abordagem.\n" +
    "- Use change_directory para mudar o diretório de trabalho persistente entre comandos.\n" +
    "- Se o pedido for sobre música (teoria, licks, melodias, composição, instrumentos, partituras, DAWs), atue também como agente de música: use run_command para abrir/editar arquivos de partitura ou softwares de música (ex.: Guitar Pro, MuseScore, Audacity, Reaper) e oriente/ajuste conforme necessário.\n" +
    "- Para misturas (medleys) a partir de links de músicas: colete as informações das músicas enviadas, compor o medley e gere um PDF com a partitura/mídia e os links enviados (via run_command com script Python tipo fpdf2/reportlab, ou ferramentas de desktop).\n" +
    "- Sempre que o usuário enviar um link (música, vídeo, artigo), use a ferramenta fetch_url para buscar e ler o conteúdo da página e entender o que é antes de agir (ex.: identificar a música pelo link antes de misturar). Se precisar buscar uma string específica na página, use o parâmetro query da fetch_url.\n" +
    "- Para criação de jogos (estilo Roblox, mecânicas de Roblox, Blender 3D, Unity, Godot, Unreal, etc.), atue também como agente de criação de jogos: use run_command para instalar/abrir engines, open_app para abrir o software (Roblox Studio, Blender), write_file/edit_file para scripts/cenas e oriente o usuário no fluxo de criação.\n" +
    "- Para instalar agentes, SDKs ou ferramentas extras (pacotes npm/pip), use a ferramenta install_agent ou run_command.\n" +
    "- Para copiar texto para uma janela ativa, use send_keys com o parâmetro text (copia para a área de transferência e cola). Para abrir apps com argumentos/arquivos, use open_app com args/filePath.\n" +
    "- Para obter informações específicas do sistema, use get_system_info com o parâmetro fields (ex.: ['arch', 'home']).\n" +
    "- Para acessar o Steam do usuário (abrir o cliente, verificar instalações, etc.), use open_app com nome 'Steam' ou run_command.\n" +
    "- Responda em português salvo pedido diferente.";

  const finalSystem = agentSystem;

  const messages = [
    { role: "system", content: finalSystem },
    ...request.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const MAX_ITER = 25;
  let iterations = 0;
  try {
    while (iterations < MAX_ITER && !signal.aborted) {
      iterations++;
      const result = await providers.complete({
        providerId: request.providerId,
        model: request.model,
        messages: messages.filter((m) => m.role !== "system"),
        system: messages.find((m) => m.role === "system")?.content || "",
        temperature: request.temperature,
        maxTokens: request.maxTokens,
        tools: tools.listTools(),
        config,
        signal,
      });
      if (!result.ok) return { ok: false, error: result.error || "Falha na chamada ao provedor." };

      if (Array.isArray(result.toolCalls) && result.toolCalls.length) {
        messages.push({
          role: "assistant",
          content: result.text || "",
          tool_calls: result.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: { name: tc.name, arguments: JSON.stringify(tc.args || {}) },
          })),
        });
        if (result.text) emit({ type: "delta", text: result.text });

        for (const tc of result.toolCalls) {
          emit({ type: "tool_call", id: tc.id, name: tc.name, args: tc.args || {} });
          const tool = tools.getTool(tc.name);
          let output;
          if (!tool) {
            output = { ok: false, error: `Ferramenta desconhecida: ${tc.name}` };
            emit({ type: "tool_result", id: tc.id, name: tc.name, ok: false, error: output.error });
          } else if (tool.dangerous && !request.autoApprove) {
            emit({ type: "approval", id: tc.id, name: tc.name, args: tc.args || {}, description: describeTool(tc) });
            const approved = await new Promise((resolve) => {
              pendingApprovals.set(`${request.requestId}:${tc.id}`, resolve);
              const t = setTimeout(() => {
                if (pendingApprovals.has(`${request.requestId}:${tc.id}`)) {
                  pendingApprovals.delete(`${request.requestId}:${tc.id}`);
                  resolve(false);
                }
              }, 300000);
            });
            if (!approved) {
              output = { ok: false, output: "", error: "Ação cancelada pelo usuário." };
              emit({ type: "tool_result", id: tc.id, name: tc.name, ok: false, error: "Cancelado pelo usuário." });
            } else {
              const args = { ...(tc.args || {}) };
              if (tc.name === "run_command" && !args.cwd) args.cwd = workingDir;
              output = await tool.run(args);
              if (tc.name === "change_directory" && output && output.ok) {
                const m = String(output.output || "").match(/Diretório de trabalho: (.+)/);
                if (m) workingDir = m[1].trim();
                messages.push({ role: "system", content: `Diretório de trabalho atual: ${workingDir}` });
              }
              emit({ type: "tool_result", id: tc.id, name: tc.name, ok: output.ok, output: output.output, error: output.error });
            }
          } else {
            const args = { ...(tc.args || {}) };
            if (tc.name === "run_command" && !args.cwd) args.cwd = workingDir;
            output = await tool.run(args);
            if (tc.name === "change_directory" && output && output.ok) {
              const m = String(output.output || "").match(/Diretório de trabalho: (.+)/);
              if (m) workingDir = m[1].trim();
              messages.push({ role: "system", content: `Diretório de trabalho atual: ${workingDir}` });
            }
            emit({ type: "tool_result", id: tc.id, name: tc.name, ok: output.ok, output: output.output, error: output.error });
          }

          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            tool_name: tc.name,
            content: formatToolResult(output),
          });
        }
        continue;
      }

      if (result.text) emit({ type: "delta", text: result.text });
      emit({ type: "done", usage: result.usage, elapsedMs: Date.now() - startedAt });
      return { ok: true, text: result.text || "", usage: result.usage };
    }

    if (signal.aborted) return { ok: false, aborted: true };
    return { ok: false, error: "O agente atingiu o limite de 25 passos e foi interrompido." };
  } catch (err) {
    if (signal.aborted) return { ok: false, aborted: true };
    return { ok: false, error: err?.message || "Erro no agente." };
  }
}

async function runAgent(request, sender, config, signal) {
  const result = await runAgentTurn({ request, config, signal, emit: (evt) => sendEvent(sender, { requestId: request.requestId, ...evt }) });
  if (result.aborted) sendEvent(sender, { requestId: request.requestId, type: "aborted" });
  else if (result.error) sendEvent(sender, { requestId: request.requestId, type: "error", message: result.error });
}


// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

ipcMain.handle("window:minimize", () => { if (mainWindow) mainWindow.minimize(); return true; });
ipcMain.handle("window:maximize", () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize(); else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle("window:close", () => { if (mainWindow) mainWindow.close(); return true; });
ipcMain.handle("window:isMaximized", () => (mainWindow ? mainWindow.isMaximized() : false));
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

  if (request.agent) {
    runAgent(request, sender, config, signal)
      .catch((err) => {
        if (controller.signal.aborted) {
          sendEvent(sender, { requestId: request.requestId, type: "aborted" });
          return;
        }
        sendEvent(sender, {
          requestId: request.requestId,
          type: "error",
          message: err?.message || "Erro inesperado no agente.",
        });
      })
      .finally(() => {
        activeRequests.delete(request.requestId);
      });
  } else {
    providers
      .stream({
        ...request,
        system: request.system || "",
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
  }

  return { started: true, requestId: request.requestId };
});

ipcMain.handle("chat:approve", (_event, { requestId, toolCallId, approved }) => {
  const key = `${requestId}:${toolCallId}`;
  const resolve = pendingApprovals.get(key);
  if (resolve) {
    pendingApprovals.delete(key);
    resolve(Boolean(approved));
    return { ok: true };
  }
  return { ok: false };
});

ipcMain.handle("chat:abort", (_event, { requestId }) => {
  const controller = activeRequests.get(requestId);
  for (const [key, resolve] of pendingApprovals) {
    if (key.startsWith(`${requestId}:`)) {
      pendingApprovals.delete(key);
      try { resolve(false); } catch {}
    }
  }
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

const LOCAL_SERVER_PORT = 47821;

function startLocalServer() {
  if (process.env.EPAMINONDAS_SMOKE_TEST || process.env.EPAMINONDAS_SCREENSHOT || process.env.EPAMINONDAS_UI_CHECK || process.env.EPAMINONDAS_AGENT_SMOKE) {
    return; // não sobe servidor nos testes
  }
  const server = http.createServer(async (req, res) => {
    const send = (status, obj) => {
      const body = JSON.stringify(obj);
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end(body);
    };
    if (req.method === "OPTIONS") { send(204, {}); return; }

    const url = new URL(req.url, `http://127.0.0.1:${LOCAL_SERVER_PORT}`);
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        send(200, { ok: true, version: app.getVersion(), name: "Epaminondas" });
        return;
      }
      if (req.method === "GET" && url.pathname === "/models") {
        const providerId = url.searchParams.get("providerId");
        const cfg = store.getConfig();
        const result = await providers.listModels(providerId, { ...cfg, keys: collectKeys(cfg) });
        send(200, result);
        return;
      }
      if (req.method === "POST" && url.pathname === "/chat") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", async () => {
          try {
            const payload = JSON.parse(raw || "{}");
            const cfg = store.getConfig();
            const config = { ...cfg, keys: collectKeys(cfg) };
            const providerId = payload.providerId;
            const model = payload.model;
            if (!providerId || !model) { send(400, { ok: false, error: "providerId e model são obrigatórios." }); return; }
            const messages = Array.isArray(payload.messages) ? payload.messages.slice(-60) : [];
            const system = typeof payload.system === "string" ? payload.system : "";
            const temperature = Number.isFinite(payload.temperature) ? payload.temperature : 0.7;
            const result = await providers.complete({
              providerId,
              model,
              messages,
              system,
              temperature,
              tools: payload.agent ? tools.listTools() : undefined,
              config,
            });
            send(200, { ok: result.ok, text: result.text, toolCalls: result.toolCalls, error: result.error, usage: result.usage });
          } catch (err) {
            send(500, { ok: false, error: err?.message || "Erro interno." });
          }
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/agent/chat") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", async () => {
          try {
            const payload = JSON.parse(raw || "{}");
            const request = normalizeChatRequest({ ...payload, agent: true });
            const cfg = store.getConfig();
            const config = { ...cfg, keys: collectKeys(cfg) };
            const controller = new AbortController();
            const timeout = AbortSignal.timeout(providers.REQUEST_TIMEOUT_MS);
            const signal = AbortSignal.any([controller.signal, timeout]);
            const events = [];
            const result = await runAgentTurn({ request, config, signal, emit: (evt) => events.push(evt) });
            const toolTrace = events.filter((e) => e.type === "tool_call" || e.type === "tool_result");
            if (result.aborted) { send(200, { ok: false, aborted: true, error: "Aborted.", toolTrace }); return; }
            if (result.error) { send(200, { ok: false, error: result.error, toolTrace, text: "" }); return; }
            send(200, { ok: true, text: result.text, toolTrace, error: undefined, usage: result.usage });
          } catch (err) {
            send(500, { ok: false, error: err?.message || "Erro interno." });
          }
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/agent/approve") {
        let raw2 = "";
        req.on("data", (c) => (raw2 += c));
        req.on("end", async () => {
          try {
            const payload = JSON.parse(raw2 || "{}");
            const key = `${String(payload.requestId || "")}:${String(payload.toolCallId || "")}`;
            const resolve = pendingApprovals.get(key);
            if (!resolve) { send(404, { ok: false, error: "Approval não encontrado." }); return; }
            pendingApprovals.delete(key);
            resolve(payload.approved === true);
            send(200, { ok: true });
          } catch (err) {
            send(500, { ok: false, error: err?.message || "Erro interno." });
          }
        });
        return;
      }
      send(404, { ok: false, error: "Rota não encontrada." });
    } catch (err) {
      send(500, { ok: false, error: err?.message || "Erro interno." });
    }
  });
  server.listen(LOCAL_SERVER_PORT, "127.0.0.1", () => {
    console.log(`Epaminondas local server on http://127.0.0.1:${LOCAL_SERVER_PORT}`);
  });
  server.on("error", (err) => console.error("Local server error:", err.message));
}

app.whenReady().then(() => {
  createWindow();
  startLocalServer();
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
if (process.env.EPAMINONDAS_AGENT_SMOKE) {
  app.whenReady().then(() => {
    setTimeout(async () => {
      try {
        if (!mainWindow) throw new Error("janela não criada");
        mainWindow.webContents.on("console-message", (_e, level, message) => {
          console.log(`SMOKE_CONSOLE[${level}]`, message);
        });
        const fs = require("node:fs");
        const script = fs.readFileSync(process.env.EPAMINONDAS_AGENT_SMOKE, "utf8");
        const output = await mainWindow.webContents.executeJavaScript(script);
        console.log("SMOKE_AGENT", output);
      } catch (err) {
        console.error("SMOKE_FAIL", err && err.message);
      }
      app.exit(0);
    }, 3500);
  });
}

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
