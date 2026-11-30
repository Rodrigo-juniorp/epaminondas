const SERVER = "http://127.0.0.1:47821";
const messagesEl = document.getElementById("messages");
const inputEl = document.getElementById("input");
const sendBtn = document.getElementById("send");
const statusEl = document.getElementById("status");

let providerId = "openrouter";
let model = "";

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

async function loadDefaults() {
  // Tenta pegar o último provider/modelo do app via /health (sem models). Mantém openrouter + modelo padrão.
  // O usuário pode trocar no app; aqui usamos um modelo público do OpenRouter.
  model = "openai/gpt-oss-120b";
}

async function getPageText() {
  const res = await chrome.runtime.sendMessage({ type: "epa:pageText" });
  if (!res?.ok) throw new Error(res?.error || "Falha ao ler a página.");
  return res.data;
}

async function chat(userText, extraContext) {
  sendBtn.disabled = true;
  addMsg("user", userText);
  const thinking = addMsg("assistant", "…");
  const context = extraContext ? `\n\nContexto da página atual:\n${extraContext}` : "";
  const payload = {
    providerId,
    model,
    messages: [{ role: "user", content: userText + context }],
    system: "Responda em português, de forma clara e objetiva.",
    temperature: 0.7,
  };
  const res = await chrome.runtime.sendMessage({ type: "epa:chat", payload });
  thinking.remove();
  if (!res?.ok) {
    addMsg("system", res?.error || "Erro desconhecido.");
  } else {
    addMsg("assistant", res.data?.text || "(sem resposta)");
  }
  sendBtn.disabled = false;
}

sendBtn.addEventListener("click", () => {
  const t = inputEl.value.trim();
  if (!t) return;
  inputEl.value = "";
  chat(t);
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
    chat("Resuma esta página em tópicos curtos.", `Título: ${page.title}\nURL: ${page.url}\n\n${page.text}`);
  } catch (e) {
    addMsg("system", String(e));
  }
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
    chat("Explique o texto selecionado de forma didática.", `Seleção: ${sel}\n\nContexto da página: ${page.title}`);
  } catch (e) {
    addMsg("system", String(e));
  }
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
