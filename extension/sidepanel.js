const SERVER = "http://127.0.0.1:47821";
const messagesEl = document.getElementById("messages");
const inputEl = document.getElementById("input");
const sendBtn = document.getElementById("send");
const statusEl = document.getElementById("status");
const autoApproveEl = document.getElementById("autoApprove");

let providerId = "openrouter";
let model = "openai/gpt-oss-120b";
let autoApprove = true;
let busy = false;

async function loadDefaults() {
  // Usa o provedor/modelo padrão do app; o usuário pode ajustar no app desktop.
  providerId = "openrouter";
  model = "openai/gpt-oss-120b";
}

async function health() {
  const res = await chrome.runtime.sendMessage({ type: "epa:health" });
  if (res?.ok) {
    statusEl.textContent = "conectado";
    statusEl.style.color = "#34d399";
  } else {
    statusEl.textContent = "app offline";
    statusEl.style.color = "#ff6b81";
  }
}

function addMsg(role, text) {
  const div = document.createElement("div");
  div.className = "msg " + role;
  div.textContent = text;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return div;
}

async function getPageText() {
  const res = await chrome.runtime.sendMessage({ type: "epa:pageText" });
  if (!res?.ok) throw new Error(res?.error || "Falha ao ler a página.");
  return res.data;
}

async function agentChat(userText, context) {
  if (busy) throw new Error("Agente ocupado. Aguarde a resposta anterior.");
  busy = true;
  sendBtn.disabled = true;
  addMsg("user", userText);
  const thinking = addMsg("assistant", "…");
  const payload = {
    requestId: "ext-" + Date.now(),
    providerId,
    model,
    messages: [{ role: "user", content: userText + (context ? "\n\n" + context : "") }],
    system: "Você é o Epaminondas em MODO AGENTE. Você pode controlar o computador do usuário através de ferramentas. Responda em português.",
    temperature: 0.7,
    maxTokens: 4096,
    agent: true,
    autoApprove,
  };
  const res = await chrome.runtime.sendMessage({ type: "epa:agentChat", payload });
  thinking.remove();
  if (!res?.ok) {
    addMsg("system", res?.error || "Erro desconhecido.");
  } else {
    const data = res.data || {};
    if (data.aborted) addMsg("system", "Agente abortado.");
    else if (data.error) addMsg("system", "Erro: " + data.error);
    else {
      if (data.text) addMsg("assistant", data.text);
      const trace = data.toolTrace || [];
      for (const tc of trace) {
        if (tc.type === "tool_call") {
          addMsg("system", "🔧 Ferramenta: " + tc.name + " " + JSON.stringify(tc.args || {}));
        } else if (tc.type === "tool_result") {
          addMsg("system", (tc.ok ? "✅ " : "❌ ") + tc.name + ": " + String(tc.output || tc.error || "").slice(0, 800));
        }
      }
      if (data.usage) addMsg("system", "tokens: " + JSON.stringify(data.usage).slice(0, 200));
    }
  }
  busy = false;
  sendBtn.disabled = false;
}

sendBtn.addEventListener("click", async () => {
  const t = inputEl.value.trim();
  if (!t || busy) return;
  inputEl.value = "";
  try { await agentChat(t); } catch (e) { addMsg("system", String(e)); busy = false; sendBtn.disabled = false; }
});

inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendBtn.click();
  }
});

document.getElementById("summarize").addEventListener("click", async () => {
  try {
    const page = await getPageText();
    await agentChat("Resuma esta página em tópicos curtos.", `Título: ${page.title}\nURL: ${page.url}\n\n${page.text}`);
  } catch (e) { addMsg("system", String(e)); }
});

document.getElementById("explain").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [{ result: sel }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection()?.toString() || "",
    });
    if (!sel) { addMsg("system", "Selecione um texto na página primeiro."); return; }
    const page = await getPageText();
    await agentChat("Explique o texto selecionado de forma didática.", `Seleção: ${sel}\n\nContexto da página: ${page.title}`);
  } catch (e) { addMsg("system", String(e)); }
});

document.getElementById("autoApprove").addEventListener("change", async () => {
  autoApprove = document.getElementById("autoApprove").checked;
});

// pending action vinda do popup
chrome.storage.local.get("epa", ({ epa }) => {
  if (epa?.pendingAction === "summarize") {
    chrome.storage.local.remove("epa");
    document.getElementById("summarize").click();
  }
});

loadDefaults();
health();
setInterval(health, 10000);
