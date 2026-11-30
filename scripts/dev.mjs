import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import process from "node:process";

const require = createRequire(import.meta.url);
const electronPath = require("electron");
const viteCli = require.resolve("vite/bin/vite.js");

const DEV_URL = "http://localhost:5173";
const children = [];

function shutdown(code = 0) {
  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill();
      } catch {
        /* já morreu */
      }
    }
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const vite = spawn(process.execPath, [viteCli, "--port", "5173", "--strictPort"], {
  stdio: "inherit",
  env: process.env,
});
children.push(vite);
vite.on("exit", (code) => {
  if (code && code !== 0) {
    console.error(`\n[vite] encerrou com código ${code}`);
    shutdown(code);
  }
});

async function waitForServer(url, timeoutMs = 40000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { method: "GET" });
      if (response.ok) return true;
    } catch {
      /* ainda subindo */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const ready = await waitForServer(DEV_URL);
if (!ready) {
  console.error("[dev] O Vite não respondeu em 40s. Abortando.");
  shutdown(1);
}

const electron = spawn(electronPath, ["."], {
  stdio: "inherit",
  env: { ...process.env, VITE_DEV_SERVER_URL: DEV_URL },
});
children.push(electron);
electron.on("exit", (code) => shutdown(code ?? 0));
