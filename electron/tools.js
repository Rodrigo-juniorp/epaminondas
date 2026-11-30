"use strict";

/**
 * Ferramentas que o agente pode usar. Cada uma devolve { ok, output, error }.
 * Ações perigosas são marcadas com dangerous: true e exigem confirmação do usuário.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { app, shell } = require("electron");

const HOME = os.homedir();

function truncate(s, n = 12000) {
  s = String(s ?? "");
  if (s.length <= n) return s;
  return s.slice(0, n) + `\n… (saída truncada em ${n} caracteres)`;
}

function safePath(p) {
  if (typeof p !== "string" || !p.trim()) throw new Error("Caminho inválido.");
  // Resolve relativo ao home do usuário.
  const resolved = path.isAbsolute(p) ? path.resolve(p) : path.resolve(HOME, p);
  return resolved;
}

const TOOLS = [
  {
    name: "run_command",
    description:
      "Executa um comando no terminal (PowerShell no Windows, bash no Linux/macOS). Use para instalar programas, rodar scripts, consultar o sistema. A saída é capturada e devolvida.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Comando a executar." },
        cwd: { type: "string", description: "Diretório de trabalho (opcional; padrão: home do usuário)." },
        timeout: { type: "number", description: "Timeout em ms (máx 300000)." },
      },
      required: ["command"],
    },
    dangerous: true,
    async run({ command, cwd, timeout }) {
      if (typeof command !== "string" || !command.trim()) return { ok: false, error: "Comando vazio." };
      const workdir = cwd ? safePath(cwd) : HOME;
      return new Promise((resolve) => {
        const isWin = process.platform === "win32";
        const sh = isWin ? "powershell.exe" : "bash";
        const args = isWin ? ["-NoProfile", "-Command", command] : ["-c", command];
        const child = spawn(sh, args, { cwd: workdir, windowsHide: true, env: process.env });
        let stdout = "", stderr = "";
        const ms = Math.min(Math.max(Number(timeout) || 120000, 1000), 300000);
        const timer = setTimeout(() => { try { child.kill(); } catch {} }, ms);
        child.stdout.on("data", (d) => { if (stdout.length < 20000) stdout += d.toString(); });
        child.stderr.on("data", (d) => { if (stderr.length < 20000) stderr += d.toString(); });
        child.on("close", (code) => {
          clearTimeout(timer);
          const out = truncate(stdout + (stderr ? `\n[stderr]\n${stderr}` : ""));
          resolve({ ok: code === 0, output: out || "(sem saída)", error: code !== 0 ? `código de saída ${code}` : undefined, code });
        });
        child.on("error", (err) => { clearTimeout(timer); resolve({ ok: false, output: "", error: err.message }); });
      });
    },
  },
  {
    name: "read_file",
    description: "Lê o conteúdo de um arquivo de texto (UTF-8).",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Caminho do arquivo." }, maxChars: { type: "number" } },
      required: ["path"],
    },
    dangerous: false,
    async run({ path: p, maxChars }) {
      try {
        const full = safePath(p);
        const stat = await fs.stat(full);
        if (!stat.isFile()) return { ok: false, error: "Não é um arquivo." };
        if (stat.size > 5 * 1024 * 1024) return { ok: false, error: "Arquivo maior que 5 MB; recusei por segurança." };
        const buf = await fs.readFile(full);
        const text = buf.toString("utf8");
        return { ok: true, output: truncate(text, Math.min(maxChars || 20000, 50000)) };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "write_file",
    description: "Cria ou sobrescreve um arquivo de texto (UTF-8). Cria diretórios intermediários se necessário.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Caminho do arquivo." },
        content: { type: "string", description: "Conteúdo completo a escrever." },
        append: { type: "boolean", description: "Se true, acrescenta ao final em vez de sobrescrever." },
      },
      required: ["path", "content"],
    },
    dangerous: true,
    async run({ path: p, content, append }) {
      try {
        const full = safePath(p);
        await fs.mkdir(path.dirname(full), { recursive: true });
        if (append) await fs.appendFile(full, content, "utf8");
        else await fs.writeFile(full, content, "utf8");
        return { ok: true, output: `Arquivo salvo: ${full} (${String(content).length} caracteres)` };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "list_directory",
    description: "Lista arquivos e pastas de um diretório com tamanhos.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, recursive: { type: "boolean" } },
      required: [],
    },
    dangerous: false,
    async run({ path: p, recursive }) {
      try {
        const full = safePath(p || ".");
        const entries = await fs.readdir(full, { withFileTypes: true });
        const lines = [];
        for (const e of entries.slice(0, 200)) {
          let size = "";
          try { if (e.isFile()) { const st = await fs.stat(path.join(full, e.name)); size = ` (${st.size} B)`; } } catch {}
          lines.push(`${e.isDirectory() ? "[pasta]" : "[arquivo]"} ${e.name}${size}`);
        }
        if (entries.length > 200) lines.push(`… e mais ${entries.length - 200} itens`);
        return { ok: true, output: lines.join("\n") || "(pasta vazia)" };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "open_url",
    description: "Abre uma URL no navegador padrão do sistema.",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    dangerous: false,
    async run({ url }) {
      try {
        const u = new URL(String(url));
        if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: "Apenas http/https." };
        await shell.openExternal(u.toString());
        return { ok: true, output: `Abri no navegador: ${u.toString()}` };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "open_app",
    description: "Abre um aplicativo instalado (por nome ou caminho). Ex.: 'notepad', 'code', 'whatsapp'.",
    parameters: { type: "object", properties: { name: { type: "string" }, args: { type: "array", items: { type: "string" } } }, required: ["name"] },
    dangerous: true,
    async run({ name, args }) {
      try {
        const a = Array.isArray(args) ? args : [];
        if (process.platform === "win32") {
          const child = spawn("cmd.exe", ["/c", "start", "", String(name), ...a], { detached: true, stdio: "ignore", windowsHide: true });
          child.unref();
        } else if (process.platform === "darwin") {
          const child = spawn("open", ["-a", String(name), ...a], { detached: true, stdio: "ignore" });
          child.unref();
        } else {
          const child = spawn(String(name), a, { detached: true, stdio: "ignore" });
          child.unref();
        }
        return { ok: true, output: `Abrindo ${name}…` };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "send_keys",
    description: "Envia teclas para a janela ativa (Windows SendKeys). Ex.: '^c' copia, '%{F4}' fecha. Use com cuidado.",
    parameters: { type: "object", properties: { keys: { type: "string" } }, required: ["keys"] },
    dangerous: true,
    async run({ keys }) {
      if (process.platform !== "win32") return { ok: false, error: "send_keys só está implementado no Windows." };
      return new Promise((resolve) => {
        const ps = spawn("powershell.exe", ["-NoProfile", "-Command",
          `$wsh = New-Object -ComObject WScript.Shell; Start-Sleep -Milliseconds 300; $wsh.SendKeys('${String(keys).replace(/'/g, "''")}')`], { windowsHide: true });
        let err = "";
        ps.stderr.on("data", (d) => (err += d));
        ps.on("close", (code) => resolve({ ok: code === 0, output: code === 0 ? "Teclas enviadas." : "", error: err || undefined }));
        ps.on("error", (e) => resolve({ ok: false, error: e.message }));
      });
    },
  },
  {
    name: "get_system_info",
    description: "Retorna informações do sistema: SO, arquitetura, usuário, home, node.",
    parameters: { type: "object", properties: {} },
    dangerous: false,
    async run() {
      return {
        ok: true,
        output: JSON.stringify({
          platform: process.platform,
          arch: process.arch,
          hostname: os.hostname(),
          user: os.userInfo().username,
          home: HOME,
          node: process.version,
          electron: process.versions.electron,
        }, null, 2),
      };
    },
  },
];

function listTools() {
  return TOOLS.map(({ run, ...rest }) => rest);
}

function getTool(name) {
  return TOOLS.find((t) => t.name === name);
}

module.exports = { TOOLS, listTools, getTool, HOME };
