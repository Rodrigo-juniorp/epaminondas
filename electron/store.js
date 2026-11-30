"use strict";

const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const FILE_NAME = "epaminondas-config.json";

let cache = null;

function configPath() {
  return path.join(app.getPath("userData"), FILE_NAME);
}

function defaults() {
  return { version: 1, keys: {}, baseUrls: {}, prefs: {} };
}

function normalize(raw) {
  const base = defaults();
  if (!raw || typeof raw !== "object") return base;
  return {
    version: 1,
    keys: raw.keys && typeof raw.keys === "object" ? raw.keys : {},
    baseUrls: raw.baseUrls && typeof raw.baseUrls === "object" ? raw.baseUrls : {},
    prefs: raw.prefs && typeof raw.prefs === "object" ? raw.prefs : {},
  };
}

function read() {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(configPath(), "utf8");
    cache = normalize(JSON.parse(raw));
  } catch {
    cache = defaults();
  }
  return cache;
}

function write(next) {
  cache = normalize(next);
  const dir = path.dirname(configPath());
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${configPath()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, configPath());
}

/**
 * Chaves ficam cifradas com o DPAPI (Windows) / Keychain (macOS) / libsecret
 * através do safeStorage. O renderer nunca recebe a chave, só um booleano.
 */
function seal(value) {
  if (safeStorage.isEncryptionAvailable()) {
    return { enc: safeStorage.encryptString(value).toString("base64") };
  }
  // Último recurso: máquina sem cofre de credenciais disponível.
  return { plain: Buffer.from(value, "utf8").toString("base64") };
}

function unseal(record) {
  if (!record || typeof record !== "object") return "";
  try {
    if (record.enc) {
      return safeStorage.decryptString(Buffer.from(record.enc, "base64"));
    }
    if (record.plain) {
      return Buffer.from(record.plain, "base64").toString("utf8");
    }
  } catch {
    return "";
  }
  return "";
}

function getConfig() {
  return read();
}

function getKey(providerId) {
  return unseal(read().keys[providerId]);
}

function setKey(providerId, key) {
  const cfg = read();
  const trimmed = String(key || "").trim();
  if (!trimmed) return removeKey(providerId);
  cfg.keys[providerId] = seal(trimmed);
  write(cfg);
  return true;
}

function removeKey(providerId) {
  const cfg = read();
  delete cfg.keys[providerId];
  write(cfg);
  return true;
}

function setBaseUrl(providerId, url) {
  const cfg = read();
  const value = String(url || "").trim();
  if (!value) delete cfg.baseUrls[providerId];
  else cfg.baseUrls[providerId] = value.replace(/\/+$/, "");
  write(cfg);
  return cfg.baseUrls;
}

function setPrefs(patch) {
  const cfg = read();
  cfg.prefs = { ...cfg.prefs, ...patch };
  write(cfg);
  return cfg.prefs;
}

function getPublicState() {
  const cfg = read();
  const keys = {};
  for (const [providerId, record] of Object.entries(cfg.keys)) {
    keys[providerId] = Boolean(unseal(record));
  }
  return {
    keys,
    baseUrls: cfg.baseUrls,
    prefs: cfg.prefs,
    encryptionAvailable: safeStorage.isEncryptionAvailable(),
  };
}

module.exports = {
  getConfig,
  getKey,
  setKey,
  removeKey,
  setBaseUrl,
  setPrefs,
  getPublicState,
  configPath,
};
