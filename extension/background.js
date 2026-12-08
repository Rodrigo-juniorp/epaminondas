const SERVER = "http://127.0.0.1:47821";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.sidePanel.open({ tabId: tab.id });
  } catch (e) {
    console.error(e);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "epa:pageText") {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            const clone = document.cloneNode(true);
            const main = clone.querySelector("main, article, [role='main']") || clone.body;
            const text = (main?.innerText || document.body.innerText || "").replace(/\s+/g, " ").trim();
            return { url: location.href, title: document.title, text: text.slice(0, 12000) };
          },
        });
        sendResponse({ ok: true, data: result });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }
  if (msg?.type === "epa:chat") {
    (async () => {
      try {
        const res = await fetch(`${SERVER}/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(msg.payload),
        });
        const data = await res.json();
        sendResponse({ ok: res.ok, data });
      } catch (e) {
        sendResponse({ ok: false, error: "Não consegui falar com o app Epaminondas. Ele está aberto? " + String(e) });
      }
    })();
    return true;
  }
  if (msg?.type === "epa:agentChat") {
    (async () => {
      try {
        const res = await fetch(`${SERVER}/agent/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(msg.payload),
        });
        const data = await res.json();
        sendResponse({ ok: res.ok, data });
      } catch (e) {
        sendResponse({ ok: false, error: "Não consegui falar com o app Epaminondas. Ele está aberto? " + String(e) });
      }
    })();
    return true;
  }
  if (msg?.type === "epa:agentApprove") {
    (async () => {
      try {
        const res = await fetch(`${SERVER}/agent/approve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(msg.payload),
        });
        const data = await res.json();
        sendResponse({ ok: res.ok, data });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }
  if (msg?.type === "epa:health") {
    (async () => {
      try {
        const res = await fetch(`${SERVER}/health`);
        const data = await res.json();
        sendResponse({ ok: res.ok, data });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }
});
