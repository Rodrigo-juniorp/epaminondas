async function check() {
  const status = document.getElementById("status");
  const res = await chrome.runtime.sendMessage({ type: "epa:health" });
  if (res?.ok) {
    status.textContent = "App Epaminondas conectado.";
    status.className = "status ok";
  } else {
    status.textContent = "App não encontrado. Abra o Epaminondas no desktop.";
    status.className = "status bad";
  }
}

document.getElementById("openPanel").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.sidePanel.open({ tabId: tab.id });
  window.close();
});

document.getElementById("summarize").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.sidePanel.open({ tabId: tab.id });
  // sinaliza o painel para resumir
  await chrome.storage.local.set({ epa: { pendingAction: "summarize", tabId: tab.id } });
  window.close();
});

check();
