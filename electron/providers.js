"use strict";

/**
 * Motor multi-provedor do Epaminondas.
 *
 * Todo o tráfego de rede acontece aqui, no processo principal do Electron.
 * O renderer só recebe pedaços de texto já prontos — nunca a API key.
 */

const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const MODELS_TIMEOUT_MS = 20 * 1000;
const crypto = require("node:crypto");

const PROVIDERS = {
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    kind: "openai",
    tagline: "Uma chave, centenas de modelos",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresKey: true,
    keyUrl: "https://openrouter.ai/settings/keys",
    keyHint: "sk-or-v1-…",
    docsUrl: "https://openrouter.ai/models",
    supportsUsage: true,
    extraHeaders: { "X-Title": "Epaminondas" },
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    kind: "openai",
    tagline: "GPT, o3, o4 e companhia",
    defaultBaseUrl: "https://api.openai.com/v1",
    requiresKey: true,
    keyUrl: "https://platform.openai.com/api-keys",
    keyHint: "sk-proj-…",
    docsUrl: "https://platform.openai.com/docs/models",
    supportsUsage: true,
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    kind: "anthropic",
    tagline: "Família Claude",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    requiresKey: true,
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyHint: "sk-ant-…",
    docsUrl: "https://docs.anthropic.com/en/docs/about-claude/models",
    supportsUsage: true,
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    kind: "gemini",
    tagline: "Modelos Gemini do AI Studio",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    requiresKey: true,
    keyUrl: "https://aistudio.google.com/apikey",
    keyHint: "AIza…",
    docsUrl: "https://ai.google.dev/gemini-api/docs/models",
    supportsUsage: true,
  },
  groq: {
    id: "groq",
    name: "Groq",
    kind: "openai",
    tagline: "Inferência ultrarrápida",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    requiresKey: true,
    keyUrl: "https://console.groq.com/keys",
    keyHint: "gsk_…",
    docsUrl: "https://console.groq.com/docs/models",
    supportsUsage: true,
  },
  ollama: {
    id: "ollama",
    name: "Ollama",
    kind: "openai",
    tagline: "Modelos locais, sem custo",
    defaultBaseUrl: "http://localhost:11434/v1",
    requiresKey: false,
    keyUrl: "https://ollama.com/download",
    keyHint: "não precisa de chave",
    docsUrl: "https://ollama.com/library",
    supportsUsage: false,
  },
};

function listProviders() {
  return Object.values(PROVIDERS).map((p) => ({
    id: p.id,
    name: p.name,
    tagline: p.tagline,
    requiresKey: p.requiresKey,
    keyUrl: p.keyUrl,
    keyHint: p.keyHint,
    docsUrl: p.docsUrl,
    defaultBaseUrl: p.defaultBaseUrl,
    kind: p.kind,
  }));
}

function getProvider(id) {
  const p = PROVIDERS[id];
  if (!p) {
    const err = new Error(`Provedor desconhecido: ${id}`);
    err.status = 400;
    throw err;
  }
  return p;
}

function resolveBaseUrl(provider, config) {
  const override = config.baseUrls?.[provider.id];
  return (override || provider.defaultBaseUrl).replace(/\/+$/, "");
}

function friendlyStatus(status, providerName, detail) {
  const tail = detail ? ` Detalhe: ${detail}` : "";
  switch (status) {
    case 400:
      return `O ${providerName} recusou a requisição (400). Confira o modelo escolhido e os parâmetros.${tail}`;
    case 401:
      return `Chave de API inválida ou não aceita pelo ${providerName} (401).${tail}`;
    case 402:
      return `Créditos insuficientes no ${providerName} (402).${tail}`;
    case 403:
      return `A chave não tem permissão para este modelo no ${providerName} (403).${tail}`;
    case 404:
      return `Endpoint ou modelo não encontrado no ${providerName} (404).${tail}`;
    case 413:
      return `A conversa ficou grande demais para o ${providerName} (413). Resuma ou comece um chat novo.${tail}`;
    case 422:
      return `Parâmetros inválidos para o ${providerName} (422).${tail}`;
    case 429:
      return `Limite de requisições atingido no ${providerName} (429). Aguarde alguns segundos.${tail}`;
    default:
      if (status >= 500) return `O ${providerName} está com problemas (${status}).${tail}`;
      return `Erro ${status} no ${providerName}.${tail}`;
  }
}

function describeNetworkError(err, provider) {
  const code = err?.cause?.code || err?.code || "";
  const base = resolveBaseUrl(provider, {});
  if (code === "ECONNREFUSED") {
    return `Nada escutando em ${base}. Se for o Ollama, rode "ollama serve" e tente de novo.`;
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return `Não consegui resolver o endereço de ${provider.name}. Verifique sua internet.`;
  }
  if (code === "ETIMEDOUT" || err?.name === "TimeoutError") {
    return `O ${provider.name} demorou demais para responder.`;
  }
  if (code === "CERT_HAS_EXPIRED" || String(err?.message || "").includes("certificate")) {
    return `Problema de certificado TLS ao falar com ${provider.name}.`;
  }
  return `Falha de rede ao falar com ${provider.name}: ${err?.message || err}`;
}

async function readErrorDetail(response) {
  let text = "";
  try {
    text = await response.text();
  } catch {
    return "";
  }
  try {
    const json = JSON.parse(text);
    const candidates = [
      json?.error?.message,
      json?.error?.error?.message,
      typeof json?.error === "string" ? json.error : null,
      json?.message,
      json?.detail,
    ].filter(Boolean);
    if (candidates.length) return String(candidates[0]).slice(0, 400);
  } catch {
    /* resposta não era JSON */
  }
  return text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
}

async function assertOk(response, provider) {
  if (response.ok) return;
  const detail = await readErrorDetail(response);
  const err = new Error(friendlyStatus(response.status, provider.name, detail));
  err.status = response.status;
  throw err;
}

/** Lê um stream SSE e chama onEvent para cada bloco `data:` completo. */
async function readSSE(response, onEvent, signal) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const flush = () => {
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      if (!block.trim()) continue;
      let event = "";
      const dataLines = [];
      for (const rawLine of block.split("\n")) {
        const line = rawLine.replace(/\r$/, "");
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
      }
      if (dataLines.length) onEvent(event, dataLines.join("\n"));
    }
  };

  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      flush();
    }
    buffer += decoder.decode().replace(/\r\n/g, "\n");
    if (buffer.trim()) {
      buffer += "\n\n";
      flush();
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* já fechado */
    }
  }
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function normalizeArgs(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args || {};
  const keys = Object.keys(args);
  if (keys.length === 1 && keys[0] === "" && args[""] && typeof args[""] === "object") {
    return args[""];
  }
  return args;
}

// ---------------------------------------------------------------------------
// Streaming por família de API
// ---------------------------------------------------------------------------

async function streamOpenAICompatible({ provider, config, request, emit, signal }) {
  const baseUrl = resolveBaseUrl(provider, config);
  const apiKey = config.key || "";
  const body = {
    model: request.model,
    messages: [
      ...(request.system ? [{ role: "system", content: request.system }] : []),
      ...request.messages.map((m) => ({ role: m.role, content: m.content })),
    ],
    stream: true,
    temperature: request.temperature,
  };
  if (request.maxTokens) body.max_tokens = request.maxTokens;
  if (provider.supportsUsage && provider.id !== "ollama") {
    body.stream_options = { include_usage: true };
  }

  const headers = { "Content-Type": "application/json", ...(provider.extraHeaders || {}) };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error(describeNetworkError(err, provider));
  }
  await assertOk(response, provider);

  const usage = { input: null, output: null };
  await readSSE(
    response,
    (_event, data) => {
      if (data === "[DONE]") return;
      const json = safeJson(data);
      if (!json) return;
      if (json.error) {
        throw new Error(json.error?.message || "Erro devolvido pelo provedor.");
      }
      const choice = json.choices?.[0];
      const text = choice?.delta?.content ?? choice?.message?.content ?? "";
      if (text) emit({ type: "delta", text });
      if (choice?.finish_reason) emit({ type: "finish", reason: choice.finish_reason });
      const u = json.usage || json.x_groq?.usage;
      if (u) {
        usage.input = u.prompt_tokens ?? usage.input;
        usage.output = u.completion_tokens ?? usage.output;
      }
    },
    signal,
  );
  return usage;
}

async function streamAnthropic({ provider, config, request, emit, signal }) {
  const baseUrl = resolveBaseUrl(provider, config);
  const body = {
    model: request.model,
    max_tokens: request.maxTokens || 4096,
    temperature: request.temperature,
    messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
    stream: true,
  };
  if (request.system) body.system = request.system;

  let response;
  try {
    response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.key || "",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error(describeNetworkError(err, provider));
  }
  await assertOk(response, provider);

  const usage = { input: null, output: null };
  await readSSE(
    response,
    (event, data) => {
      const json = safeJson(data);
      if (!json) return;
      const type = json.type || event;
      if (type === "content_block_delta" && json.delta?.type === "text_delta") {
        emit({ type: "delta", text: json.delta.text });
      } else if (type === "message_start") {
        usage.input = json.message?.usage?.input_tokens ?? usage.input;
        usage.output = json.message?.usage?.output_tokens ?? usage.output;
      } else if (type === "message_delta") {
        usage.output = json.usage?.output_tokens ?? usage.output;
        if (json.delta?.stop_reason) emit({ type: "finish", reason: json.delta.stop_reason });
      } else if (type === "error") {
        throw new Error(json.error?.message || "Erro devolvido pela Anthropic.");
      }
    },
    signal,
  );
  return usage;
}

async function streamGemini({ provider, config, request, emit, signal }) {
  const baseUrl = resolveBaseUrl(provider, config);
  const model = encodeURIComponent(request.model.replace(/^models\//, ""));
  const url = `${baseUrl}/models/${model}:streamGenerateContent?alt=sse`;

  const body = {
    contents: request.messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    generationConfig: { temperature: request.temperature },
  };
  if (request.system) body.systemInstruction = { parts: [{ text: request.system }] };
  if (request.maxTokens) body.generationConfig.maxOutputTokens = request.maxTokens;

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": config.key || "",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error(describeNetworkError(err, provider));
  }
  await assertOk(response, provider);

  const usage = { input: null, output: null };
  await readSSE(
    response,
    (_event, data) => {
      const json = safeJson(data);
      if (!json) return;
      if (json.error) throw new Error(json.error?.message || "Erro devolvido pelo Gemini.");
      const candidate = json.candidates?.[0];
      for (const part of candidate?.content?.parts || []) {
        if (typeof part.text === "string" && part.text) emit({ type: "delta", text: part.text });
      }
      if (candidate?.finishReason) emit({ type: "finish", reason: candidate.finishReason });
      const u = json.usageMetadata;
      if (u) {
        usage.input = u.promptTokenCount ?? usage.input;
        usage.output = u.candidatesTokenCount ?? usage.output;
      }
    },
    signal,
  );
  return usage;
}

const STREAMERS = {
  openai: streamOpenAICompatible,
  anthropic: streamAnthropic,
  gemini: streamGemini,
};

// ---------------------------------------------------------------------------
// Listagem de modelos
// ---------------------------------------------------------------------------

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const modelCache = new Map();

function simplifyModel(id, label, extra = {}) {
  return { id, label: label || id, ...extra };
}

async function fetchModels(provider, config) {
  const baseUrl = resolveBaseUrl(provider, config);
  const key = config.key || "";
  const signal = AbortSignal.timeout(MODELS_TIMEOUT_MS);

  if (provider.id === "ollama") {
    const response = await fetch(`${baseUrl.replace(/\/v1$/, "")}/api/tags`, { signal });
    await assertOk(response, provider);
    const json = await response.json();
    return (json.models || [])
      .map((m) => simplifyModel(m.name, m.name, { meta: m.details?.parameter_size }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  if (provider.kind === "anthropic") {
    const response = await fetch(`${baseUrl}/models?limit=100`, {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal,
    });
    await assertOk(response, provider);
    const json = await response.json();
    return (json.data || []).map((m) => simplifyModel(m.id, m.display_name || m.id)).reverse();
  }

  if (provider.kind === "gemini") {
    const response = await fetch(`${baseUrl}/models?pageSize=200`, {
      headers: { "x-goog-api-key": key },
      signal,
    });
    await assertOk(response, provider);
    const json = await response.json();
    return (json.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => simplifyModel(String(m.name || "").replace(/^models\//, ""), m.displayName))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  // OpenAI / OpenRouter / Groq
  const response = await fetch(`${baseUrl}/models`, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    signal,
  });
  await assertOk(response, provider);
  const json = await response.json();
  const items = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
  return items
    .filter((m) => {
      const id = String(m.id || m.name || "");
      if (!id) return false;
      if (provider.id === "openai") {
        return !/(embedding|whisper|tts|dall-e|moderation|audio|realtime|image|transcribe)/i.test(id);
      }
      return true;
    })
    .map((m) => simplifyModel(String(m.id || m.name), m.name || m.id, { meta: m.context_length ? `${Math.round(m.context_length / 1000)}k ctx` : undefined }))
    .sort((a, b) => {
      const normalize = (id) => id.replace(/^~/, "");
      return normalize(a.id).localeCompare(normalize(b.id));
    });
}

async function listModels(providerId, config) {
  const provider = getProvider(providerId);
  const key = config.keys ? config.keys[providerId] : config.key;
  // O catálogo do OpenRouter é público: dá para escolher modelo antes de ter chave.
  if (provider.requiresKey && !key && provider.id !== "openrouter") {
    return { ok: false, models: [], error: `Adicione uma chave do ${provider.name} nas configurações.` };
  }

  const cacheKey = `${providerId}:${resolveBaseUrl(provider, config)}:${key ? crypto.createHash("sha256").update(key).digest("hex").slice(0, 12) : "n"}`;
  const cached = modelCache.get(cacheKey);
  if (cached && Date.now() - cached.at < MODEL_CACHE_TTL_MS) {
    return { ok: true, models: cached.models, cached: true };
  }

  try {
    const models = await fetchModels(provider, { ...config, key });
    modelCache.set(cacheKey, { at: Date.now(), models });
    return { ok: true, models };
  } catch (err) {
    if (err.name === "AbortError" || err.name === "TimeoutError") {
      return { ok: false, models: [], error: `${provider.name} demorou demais para listar os modelos.` };
    }
    return { ok: false, models: [], error: err.message || describeNetworkError(err, provider) };
  }
}

async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function isInFlightCreditError(msg) { return /in-flight/i.test(String(msg || "")); }

async function streamOnce({ providerId, model, messages, system, temperature, maxTokens, config, signal, emit }) {
  const provider = getProvider(providerId);
  const key = config.keys?.[providerId] || "";
  if (provider.requiresKey && !key) {
    const err = new Error(`Falta a chave do ${provider.name}. Abra as configurações e cole sua chave.`);
    err.status = 401;
    throw err;
  }
  if (!model) {
    const err = new Error("Escolha um modelo antes de enviar.");
    err.status = 400;
    throw err;
  }
  const cleanMessages = (messages || [])
    .filter((m) => m && typeof m.content === "string" && m.content.trim() && (m.role === "user" || m.role === "assistant"))
    .map((m) => ({ role: m.role, content: m.content }));

  const streamer = STREAMERS[provider.kind];
  if (!streamer) {
    const err = new Error(`Sem suporte de streaming para ${provider.name}.`);
    err.status = 400;
    throw err;
  }

  emit({ type: "start", provider: provider.id, model });
  const startedAt = Date.now();
  const usage = await streamer({
    provider,
    config: { ...config, key },
    request: {
      model,
      messages: cleanMessages,
      system: system?.trim() || "",
      temperature: typeof temperature === "number" ? Math.min(2, Math.max(0, temperature)) : 0.7,
      maxTokens,
    },
    emit: (event) => {
      if (event.type === "delta") emit(event);
      else if (event.type === "finish") emit(event);
    },
    signal,
  });
  emit({ type: "done", usage, elapsedMs: Date.now() - startedAt });
  return { usage };
}

async function stream({ providerId, model, messages, system, temperature, maxTokens, config, signal, emit }) {
  // Retry em caso de 402 por requisições em voo (OpenRouter reserva créditos).
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await streamOnce({ providerId, model, messages, system, temperature, maxTokens, config, signal, emit });
    } catch (err) {
      lastErr = err;
      if (isInFlightCreditError(err?.message) && attempt < 2) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function toOpenAITools(tools) {
  return (tools || []).map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters || { type: "object", properties: {} } },
  }));
}

function toAnthropicTools(tools) {
  return (tools || []).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters || { type: "object", properties: {} },
  }));
}

function toGeminiTools(tools) {
  return [{ functionDeclarations: (tools || []).map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters || { type: "object", properties: {} },
  })) }];
}

// Converte mensagens no formato OpenAI (interno) para o formato de cada provedor.
function toAnthropicMessages(messages) {
  const out = [];
  for (const m of messages || []) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      // anexa como tool_result no último user turn (ou cria um novo)
      const last = out[out.length - 1];
      const block = { type: "tool_result", tool_use_id: m.tool_call_id, content: m.content };
      if (last && last.role === "user" && Array.isArray(last.content)) {
        last.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
      continue;
    }
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const content = [];
      if (m.content) content.push({ type: "text", text: m.content });
      for (const tc of m.tool_calls) {
        content.push({ type: "tool_use", id: tc.id, name: tc.function.name, input: safeJson(tc.function.arguments) || {} });
      }
      out.push({ role: "assistant", content });
      continue;
    }
    out.push({ role: m.role === "assistant" ? "assistant" : "user", content: m.content || "" });
  }
  // Garante alternância user/assistant (Anthropic exige).
  const merged = [];
  for (const m of out) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) {
      // concatena
      const a = Array.isArray(last.content) ? last.content : [{ type: "text", text: last.content }];
      const b = Array.isArray(m.content) ? m.content : [{ type: "text", text: m.content }];
      last.content = a.concat(b);
    } else {
      merged.push({ ...m });
    }
  }
  return merged;
}

function toGeminiContents(messages) {
  const out = [];
  for (const m of messages || []) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      out.push({ role: "user", parts: [{ functionResponse: { name: m.tool_name || "tool", response: { result: m.content } } }] });
      continue;
    }
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.tool_calls) {
        parts.push({ functionCall: { name: tc.function.name, args: safeJson(tc.function.arguments) || {} } });
      }
      out.push({ role: "model", parts });
      continue;
    }
    out.push({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content || "" }] });
  }
  return out;
}

async function completeOnce({ providerId, model, messages, system, temperature, maxTokens, tools, config, signal }) {
  if (!Number.isFinite(maxTokens)) maxTokens = 4096;
  maxTokens = Math.min(32000, Math.max(16, maxTokens));
  const provider = getProvider(providerId);
  const key = config.keys ? config.keys[providerId] : config.key;
  if (provider.requiresKey && !key) {
    return { ok: false, text: "", toolCalls: [], error: `Falta a chave do ${provider.name}.` };
  }
  if (!model) return { ok: false, text: "", toolCalls: [], error: "Escolha um modelo antes de enviar." };

  const ctrl = signal || null;
  const temp = typeof temperature === "number" ? Math.min(2, Math.max(0, temperature)) : 0.7;

  try {
    if (provider.kind === "openai") {
      const baseUrl = resolveBaseUrl(provider, config);
      const body = {
        model,
        messages: [
          ...(system ? [{ role: "system", content: system }] : []),
          ...(messages || []).map((m) => {
            if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
              return { role: "assistant", content: m.content || null, tool_calls: m.tool_calls };
            }
            if (m.role === "tool") {
              return { role: "tool", tool_call_id: m.tool_call_id, content: m.content };
            }
            return { role: m.role, content: m.content };
          }),
        ],
        temperature: temp,
        stream: false,
      };
      if (maxTokens) body.max_tokens = maxTokens;
      if (tools && tools.length) {
        body.tools = toOpenAITools(tools);
        body.tool_choice = "auto";
      }
      const headers = { "Content-Type": "application/json", ...(provider.extraHeaders || {}) };
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await fetch(`${baseUrl}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl });
      await assertOk(res, provider);
      const json = await res.json();
      const msg = json.choices?.[0]?.message || {};
      const toolCalls = (msg.tool_calls || []).map((tc) => ({
        id: tc.id,
        name: tc.function?.name,
        args: normalizeArgs(safeJson(tc.function?.arguments)),
      }));
      return {
        ok: true,
        text: msg.content || "",
        toolCalls,
        finishReason: json.choices?.[0]?.finish_reason,
        usage: { input: json.usage?.prompt_tokens ?? null, output: json.usage?.completion_tokens ?? null },
      };
    }

    if (provider.kind === "anthropic") {
      const baseUrl = resolveBaseUrl(provider, config);
      const body = {
        model,
        max_tokens: maxTokens || 4096,
        temperature: temp,
        messages: toAnthropicMessages(messages || []),
      };
      if (system) body.system = system;
      if (tools && tools.length) body.tools = toAnthropicTools(tools);
      const res = await fetch(`${baseUrl}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify(body),
        signal: ctrl,
      });
      await assertOk(res, provider);
      const json = await res.json();
      const content = Array.isArray(json.content) ? json.content : [];
      const text = content.filter((b) => b.type === "text").map((b) => b.text).join("");
      const toolCalls = content.filter((b) => b.type === "tool_use").map((b) => ({
        id: b.id,
        name: b.name,
        args: normalizeArgs(b.input),
      }));
      return {
        ok: true,
        text,
        toolCalls,
        finishReason: json.stop_reason,
        usage: { input: json.usage?.input_tokens ?? null, output: json.usage?.output_tokens ?? null },
      };
    }

    if (provider.kind === "gemini") {
      const baseUrl = resolveBaseUrl(provider, config);
      const modelId = encodeURIComponent(model.replace(/^models\//, ""));
      const body = {
        contents: toGeminiContents(messages || []),
        generationConfig: { temperature: temp },
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      if (maxTokens) body.generationConfig.maxOutputTokens = maxTokens;
      if (tools && tools.length) body.tools = toGeminiTools(tools);
      const res = await fetch(`${baseUrl}/models/${modelId}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: ctrl,
      });
      await assertOk(res, provider);
      const json = await res.json();
      const parts = json.candidates?.[0]?.content?.parts || [];
      const text = parts.filter((p) => p.text).map((p) => p.text).join("");
      const toolCalls = parts.filter((p) => p.functionCall).map((p, i) => ({
        id: `gemini_${i}_${Date.now()}`,
        name: p.functionCall.name,
        args: normalizeArgs(p.functionCall.args),
      }));
      return {
        ok: true,
        text,
        toolCalls,
        finishReason: json.candidates?.[0]?.finishReason,
        usage: {
          input: json.usageMetadata?.promptTokenCount ?? null,
          output: json.usageMetadata?.candidatesTokenCount ?? null,
        },
      };
    }

    return { ok: false, text: "", toolCalls: [], error: `Sem suporte a ferramentas para ${provider.name}.` };
  } catch (err) {
    if (err.name === "AbortError") return { ok: false, text: "", toolCalls: [], error: "Cancelado." };
    return { ok: false, text: "", toolCalls: [], error: err.message || describeNetworkError(err, provider) };
  }
}

async function complete({ providerId, model, messages, system, temperature, maxTokens, tools, config, signal }) {
  let lastResult = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await completeOnce({ providerId, model, messages, system, temperature, maxTokens, tools, config, signal });
    if (result.ok) return result;
    lastResult = result;
    if (isInFlightCreditError(result.error) && attempt < 2) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    return result;
  }
  return lastResult;
}

module.exports = {
  listProviders,
  listModels,
  stream,
  complete,
  PROVIDERS,
  REQUEST_TIMEOUT_MS,
};
