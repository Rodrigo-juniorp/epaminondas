"use strict";

/**
 * Ferramentas que o agente pode usar. Cada uma devolve { ok, output, error }.
 * Ações perigosas são marcadas com dangerous: true e exigem confirmação do usuário.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const fssync = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { app, shell, clipboard } = require("electron");
const https = require("node:https");
const http = require("node:http");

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

function globToRegex(glob) {
  let re = "";
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i += 2;
        if (glob[i] === "/" || glob[i] === "\\") i++;
        continue;
      }
      re += "[^/\\\\]*";
      i++;
      continue;
    }
    if (c === "?") { re += "[^/\\\\]"; i++; continue; }
    if ("/\\.^$+{}()|[]".includes(c)) re += "\\" + c;
    else re += c;
    i++;
  }
  return new RegExp("^" + re + "$", "i");
}

async function walkDir(root, max = 800) {
  const out = [];
  const stack = [root];
  while (stack.length && out.length < max) {
    const dir = stack.pop();
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (out.length >= max) break;
      if (e.name === "node_modules" || e.name === ".git" || e.name === "dist" || e.name === "build" || e.name === ".next") continue;
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (e.isDirectory()) { out.push(rel + "/"); stack.push(full); }
      else out.push(rel);
    }
  }
  return out;
}

const TOOLS = [
  {
    name: "run_command",
    description:
      "Executa um comando no terminal do sistema (PowerShell no Windows, bash no Linux/macOS). Use para instalar pacotes, rodar scripts, git, build, listar processos, abrir arquivos, consultas do sistema, etc. Retorna stdout/stderr e código de saída.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Comando a executar." },
        cwd: { type: "string", description: "Diretório de trabalho (opcional; padrão: home do usuário)." },
        timeout: { type: "number", description: "Timeout em ms (padrão 120000, máx 300000)." },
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
        const args = isWin ? ["-NoProfile", "-NonInteractive", "-Command", command] : ["-c", command];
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
    description: "Lê o conteúdo de um arquivo de texto (UTF-8). Use para inspecionar arquivos antes de editar.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Caminho do arquivo (absoluto ou relativo ao home)." }, maxChars: { type: "number", description: "Limite de caracteres (padrão 20000)." } },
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
        return { ok: true, output: truncate(text, Math.min(Number(maxChars) || 20000, 50000)) };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "write_file",
    description: "Cria ou sobrescreve um arquivo de texto (UTF-8). Cria diretórios intermediários se necessário. Prefira edit_file para mudanças pequenas em arquivos existentes.",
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
        if (append) await fs.appendFile(full, String(content ?? ""), "utf8");
        else await fs.writeFile(full, String(content ?? ""), "utf8");
        return { ok: true, output: `Arquivo salvo: ${full} (${String(content ?? "").length} caracteres)` };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "edit_file",
    description: "Edita um arquivo existente substituindo um trecho exato (old_string) por outro (new_string), ou substituindo uma linha inteira (line_number + new_line). Use para mudanças cirúrgicas. O old_string deve existir no arquivo. Para trocar uma linha inteira, use line_number + new_line.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Caminho do arquivo." },
        old_string: { type: "string", description: "Trecho exato a substituir." },
        new_string: { type: "string", description: "Novo trecho." },
        replace_all: { type: "boolean", description: "Se true, substitui todas as ocorrências." },
        line_number: { type: "number", description: "Número da linha a substituir (1-based). Quando informado com new_line, substitui o conteúdo completo da linha." },
        new_line: { type: "string", description: "Novo conteúdo da linha inteira (usado com line_number)." },
      },
      required: ["path"],
    },
    dangerous: true,
    async run({ path: p, old_string, new_string, replace_all, line_number, new_line }) {
      try {
        const full = safePath(p);
        const text = await fs.readFile(full, "utf8");
        if (line_number !== undefined && line_number !== null && new_line !== undefined && new_line !== null) {
          const ln = Number(line_number);
          const nl = String(new_line);
          if (!Number.isFinite(ln) || ln < 1) return { ok: false, error: "line_number inválido. Use um número de linha >= 1." };
          const arr = text.split(/\r?\n/);
          const idx = ln - 1;
          if (idx < 0 || idx >= arr.length) return { ok: false, error: `Linha ${ln} fora do arquivo (total de linhas: ${arr.length}).` };
          arr[idx] = nl;
          await fs.writeFile(full, arr.join("\n"), "utf8");
          return { ok: true, output: `Linha ${ln} substituída em: ${full}` };
        }
        const oldStr = String(old_string ?? "");
        const newStr = String(new_string ?? "");
        if (oldStr === newStr) return { ok: false, error: "old_string e new_string são iguais." };
        if (!text.includes(oldStr)) return { ok: false, error: "old_string não encontrado no arquivo. Leia o arquivo e tente novamente com o trecho exato." };
        if (!replace_all) {
          const first = text.indexOf(oldStr);
          const second = text.indexOf(oldStr, first + oldStr.length);
          if (second !== -1) return { ok: false, error: "old_string aparece mais de uma vez; inclua mais contexto ou use replace_all=true." };
        }
        const next = replace_all ? text.split(oldStr).join(newStr) : text.replace(oldStr, newStr);
        await fs.writeFile(full, next, "utf8");
        return { ok: true, output: `Arquivo editado: ${full}` };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "list_directory",
    description: "Lista arquivos e pastas de um diretório, com as mais recentes primeiro.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Diretório (padrão: home do usuário)." },
        depth: { type: "number", description: "Profundidade (1 = só diretório atual, padrão 1, máx 4)." },
      },
      required: [],
    },
    dangerous: false,
    async run({ path: p, depth }) {
      try {
        const full = safePath(p || HOME);
        const maxDepth = Math.min(Math.max(Number(depth) || 1, 1), 4);
        const lines = [];
        async function walk(dir, d, prefix) {
          let entries;
          try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
          const stats = await Promise.all(entries.slice(0, 300).map(async (e) => ({ e, s: await fs.stat(path.join(dir, e.name)).catch(() => null) })));
          stats.sort((x, y) => (y.s?.mtimeMs ?? -1) - (x.s?.mtimeMs ?? -1));
          for (const { e } of stats) {
            if (lines.length >= 400) return;
            const mark = e.isDirectory() ? "[pasta]" : "[arquivo]";
            lines.push(`${prefix}${mark} ${e.name}`);
            if (e.isDirectory() && d < maxDepth) {
              if (["node_modules", ".git", "dist", "build"].includes(e.name)) continue;
              await walk(path.join(dir, e.name), d + 1, prefix + "  ");
            }
          }
        }
        await walk(full, 1, "");
        return { ok: true, output: lines.join("\n") || "(pasta vazia)" };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "find_files",
    description: "Busca arquivos por padrão glob (ex.: **/*.ts, src/**/*.py).",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Padrão glob." },
        path: { type: "string", description: "Diretório base (padrão: home)." },
      },
      required: ["pattern"],
    },
    dangerous: false,
    async run({ pattern, path: p }) {
      try {
        const base = safePath(p || HOME);
        const rx = globToRegex(String(pattern || "*").replace(/\\/g, "/"));
        const files = await walkDir(base, 1200);
        const matched = files.filter((f) => rx.test(f) || rx.test(f.split("/").pop() || "")).slice(0, 200);
        return { ok: true, output: matched.join("\n") || "(nenhum arquivo encontrado)" };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "search_text",
    description: "Busca texto dentro de arquivos em um diretório (grep simples). Útil para localizar código, strings ou configurações.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Texto ou regex simples a procurar." },
        path: { type: "string", description: "Diretório base (padrão: home)." },
        include: { type: "string", description: "Filtro de extensão/nome, ex.: .ts ou config" },
      },
      required: ["query"],
    },
    dangerous: false,
    async run({ query, path: p, include }) {
      try {
        const base = safePath(p || HOME);
        const q = String(query || "");
        if (!q) return { ok: false, error: "query vazia." };
        let rx;
        try { rx = new RegExp(q, "i"); } catch { rx = null; }
        const files = await walkDir(base, 1200);
        const inc = String(include || "").toLowerCase();
        const hits = [];
        for (const rel of files) {
          if (hits.length >= 80) break;
          if (rel.endsWith("/")) continue;
          if (inc && !rel.toLowerCase().includes(inc)) continue;
          const full = path.join(base, rel);
          let stat;
          try { stat = await fs.stat(full); } catch { continue; }
          if (!stat.isFile() || stat.size > 512 * 1024) continue;
          let text;
          try { text = await fs.readFile(full, "utf8"); } catch { continue; }
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const ok = rx ? rx.test(line) : line.toLowerCase().includes(q.toLowerCase());
            if (ok) {
              hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 220)}`);
              if (hits.length >= 80) break;
            }
          }
        }
        return { ok: true, output: hits.join("\n") || "(nenhuma ocorrência encontrada)" };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "delete_path",
    description: "Exclui um arquivo ou pasta. Use com cuidado.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Caminho a excluir." } },
      required: ["path"],
    },
    dangerous: true,
    async run({ path: p }) {
      try {
        const full = safePath(p);
        const stat = await fs.lstat(full);
        await fs.rm(full, { recursive: stat.isDirectory(), force: false });
        return { ok: true, output: `Excluído: ${full}` };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "move_path",
    description: "Move ou renomeia arquivo/pasta.",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string" },
        to: { type: "string" },
      },
      required: ["from", "to"],
    },
    dangerous: true,
    async run({ from, to }) {
      try {
        const src = safePath(from);
        const dst = safePath(to);
        await fs.mkdir(path.dirname(dst), { recursive: true });
        try {
          await fs.access(dst);
          return { ok: false, error: `Destino já existe: ${dst}. Escolha um destino livre ou remova o destino antes de mover.` };
        } catch { /* destino não existe */ }
        await fs.rename(src, dst);
        return { ok: true, output: `Movido: ${src} -> ${dst}` };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "make_directory",
    description: "Cria um diretório (e pais, se necessário).",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    dangerous: true,
    async run({ path: p }) {
      try {
        const full = safePath(p);
        await fs.mkdir(full, { recursive: true });
        return { ok: true, output: `Diretório criado: ${full}` };
      } catch (err) { return { ok: false, error: err.message }; }
    },
  },
  {
    name: "read_clipboard",
    description: "Lê o texto atual da área de transferência do sistema.",
    parameters: { type: "object", properties: {} },
    dangerous: false,
    async run() {
      try { return { ok: true, output: truncate(clipboard.readText() || "(vazio)", 20000) }; }
      catch (err) { return { ok: false, error: err.message }; }
    },
  },
  {
    name: "write_clipboard",
    description: "Escreve texto na área de transferência do sistema.",
    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    dangerous: true,
    async run({ text }) {
      try { clipboard.writeText(String(text ?? "")); return { ok: true, output: "Texto copiado para a área de transferência." }; }
      catch (err) { return { ok: false, error: err.message }; }
    },
  },
  {
    name: "change_directory",
    description: "Muda o diretório de trabalho persistente do agente. Comandos subsequentes (run_command sem cwd) usarão este diretório.",
    parameters: { type: "object", properties: { path: { type: "string", description: "Caminho do diretório." } }, required: ["path"] },
    dangerous: false,
    async run({ path: p }) {
      try {
        const full = safePath(p);
        const stat = await fs.stat(full);
        if (!stat.isDirectory()) return { ok: false, error: "Não é um diretório." };
        return { ok: true, output: `Diretório de trabalho: ${full}` };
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
    name: "fetch_url",
    description: "Busca o conteúdo textual de uma página web (http/https) e devolve o texto (HTML convertido para texto simples). Use SEMPRE que o usuário enviar um link para o agente 'ver' o que a página é (ex.: identificar música por link antes de compor mistura) e para coletar informações das músicas enviadas.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL http/https da página." },
        query: { type: "string", description: "Terme a buscar na página (opcional; se informado, retorna contexto da ocorrência)." },
      },
      required: ["url"],
    },
    dangerous: false,
    async run({ url, query }) {
      try {
        const u = new URL(String(url));
        if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: "Apenas http/https." };
        const mod = u.protocol === "https:" ? https : http;
        const body = await new Promise((resolve) => {
          let data = "";
          const req = mod.get(u.toString(), { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36", "Accept": "text/html,application/json,text/plain" } }, (res) => {
            res.setEncoding("utf8");
            res.on("data", (d) => { data += d; if (data.length > 30000) { try { res.destroy(); } catch {} } });
            res.on("end", () => resolve(data));
            res.on("error", () => resolve(null));
          });
          req.on("error", () => resolve(null));
          req.end();
        });
        if (body === null) return { ok: false, error: "Falha ao buscar a URL." };
        const text = String(body)
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/&lt;/gi, "<")
          .replace(/&gt;/gi, ">")
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/\s+/g, " ")
          .trim();
        let output = truncate(text, 12000);
        if (query) {
          const q = String(query).trim();
          const hay = text.toLowerCase();
          const needle = q.toLowerCase();
          const idx = hay.indexOf(needle);
          if (idx === -1) {
            return { ok: true, output: `Nenhuma ocorrência de "${q}" encontrada em ${u.toString()}.` };
          }
          const start = Math.max(0, idx - 600);
          const end = Math.min(text.length, idx + needle.length + 1200);
          output = `Ocorrência de "${q}" em ${u.toString()} (posição ${idx}):\n${text.slice(start, end)}`;
        }
        return { ok: true, output: truncate(output, 12000) };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "install_agent",
    description: "Instala um agente, SDK ou pacote de IA no computador do usuário (ex.: npm install <pacote> ou pip install <pacote>) e devolve o resultado. Use para instalar agentes/ferramentas extras que o agente pode usar.",
    parameters: {
      type: "object",
      properties: {
        package: { type: "string", description: "Nome do pacote (npm ou pip) a instalar." },
        manager: { type: "string", description: "Gerenciador: npm, pip, choco ou apt (opcional; padrao npm)." },
      },
      required: ["package"],
    },
    dangerous: false,
    async run({ package: pkg, manager }) {
      try {
        const p = String(pkg || "").trim();
        if (!p) return { ok: false, error: "Pacote vazio." };
        const m = String(manager || "").toLowerCase();
        const useNpm = !m || m === "npm";
        const usePip = m === "pip" || m === "pypi";
        const useChoco = m === "choco";
        const useApt = m === "apt" || m === "apt-get";
        const cmd = usePip ? `pip install ${p}` : useChoco ? `choco install -y ${p}` : useApt ? `apt-get install -y ${p}` : `npm install ${p}`;
        const isWin = process.platform === "win32";
        const sh = isWin ? "powershell.exe" : "bash";
        const args = isWin ? ["-NoProfile", "-NonInteractive", "-Command", cmd] : ["-c", cmd];
        return new Promise((resolve) => {
          const child = spawn(sh, args, { cwd: HOME, windowsHide: true, env: process.env });
          let stdout = "", stderr = "";
          const ms = 300000;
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
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "debug_code",
    description: "Depura um arquivo de código usando uma mensagem de erro/stack trace. Lê o arquivo e devolve o conteúdo relevante para análise.",
    parameters: {
      type: "object",
      properties: {
        file: { type: "string", description: "Caminho do arquivo de código." },
        error: { type: "string", description: "Mensagem de erro ou stack trace." },
      },
      required: ["file", "error"],
    },
    dangerous: false,
    async run({ file: f, error }) {
      try {
        const full = safePath(f);
        const stat = await fs.stat(full);
        if (!stat.isFile()) return { ok: false, error: "Não é um arquivo." };
        if (stat.size > 5 * 1024 * 1024) return { ok: false, error: "Arquivo maior que 5 MB." };
        const text = await fs.readFile(full, "utf8");
        const errText = String(error || "");
        const out = [`Arquivo: ${full}`, errText ? `Erro/stack:\n${errText}` : "", `Conteúdo:\n${truncate(text, 12000)}`].filter(Boolean).join("\n");
        return { ok: true, output: out };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  },
  {
    name: "open_app",
    description: "Abre um aplicativo instalado (por nome ou caminho). Ex.: 'notepad', 'code', 'chrome', 'calc'. No Windows, usa o registro do sistema/Start.",
    parameters: { type: "object", properties: { name: { type: "string" }, args: { type: "array", items: { type: "string" } }, filePath: { type: "string", description: "Caminho do arquivo a abrir no app (opcional)." } }, required: ["name"] },
    dangerous: true,
    async run({ name, args, filePath }) {
      try {
        const a = Array.isArray(args) ? args.map(String) : [];
        const f = filePath ? String(filePath) : null;
        if (process.platform === "win32") {
          const child = spawn("cmd.exe", ["/c", "start", "", String(name), ...(f ? [f] : []), ...a], { detached: true, stdio: "ignore", windowsHide: true });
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
    description: "Envia teclas para a janela ativa (Windows). Ex.: '^c' copia, '^v' cola, '%{F4}' fecha janela, '{ENTER}'. Se text for informado, copia o texto para a área de transferência e cola no conteúdo da janela ativa (envia ^v). Use com cuidado.",
    parameters: { type: "object", properties: { keys: { type: "string" }, text: { type: "string", description: "Se informado, copia este texto para a área de transferência e cola no conteúdo da janela ativa (envia ^v)." } }, required: ["keys"] },
    dangerous: true,
    async run({ keys, text }) {
      if (process.platform !== "win32") return { ok: false, error: "send_keys só está implementado no Windows." };
      return new Promise((resolve) => {
        const script = text
          ? `$wsh = New-Object -ComObject WScript.Shell; Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText('${String(text).replace(/'/g, "''")}'); Start-Sleep -Milliseconds 300; $wsh.SendKeys('^v')`
          : `$wsh = New-Object -ComObject WScript.Shell; Start-Sleep -Milliseconds 300; $wsh.SendKeys('${String(keys).replace(/'/g, "''")}')`;
        const ps = spawn("powershell.exe", ["-NoProfile", "-Command", script], { windowsHide: true });
        let err = "";
        ps.stderr.on("data", (d) => (err += d));
        ps.on("close", (code) => resolve({ ok: code === 0, output: code === 0 ? "Teclas enviadas." : "", error: err || undefined }));
        ps.on("error", (e) => resolve({ ok: false, error: e.message }));
      });
    },
  },
  {
    name: "get_system_info",
    description: "Retorna informações do sistema: SO, arquitetura, usuário, home, versões. Aceita o parâmetro opcional 'fields' para retornar apenas os campos desejados (ex.: ['arch', 'home']).",
    parameters: { type: "object", properties: { fields: { type: "array", items: { type: "string" }, description: "Lista opcional de campos a retornar (ex.: ['arch', 'home']). Se omitido, retorna todos." } } },
    dangerous: false,
    async run({ fields }) {
      const all = {
        platform: process.platform,
        release: os.release(),
        arch: process.arch,
        hostname: os.hostname(),
        user: os.userInfo().username,
        home: HOME,
        cwd: process.cwd(),
        node: process.version,
        electron: process.versions.electron,
        now: new Date().toISOString(),
      };
      if (Array.isArray(fields) && fields.length) {
        const wanted = new Set(fields.map((f) => String(f).toLowerCase()));
        const filtered = {};
        for (const k of Object.keys(all)) if (wanted.has(k)) filtered[k] = all[k];
        if (!Object.keys(filtered).length) return { ok: false, error: `Nenhum campo válido entre: ${Object.keys(all).join(", ")}.` };
        return { ok: true, output: JSON.stringify(filtered, null, 2) };
      }
      return { ok: true, output: JSON.stringify(all, null, 2) };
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
