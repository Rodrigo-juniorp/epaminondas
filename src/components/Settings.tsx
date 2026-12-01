import { useEffect, useState } from "react";
import type { AppInfo, Prefs, PublicSettings } from "../types";
import { Check, Copy, External, Eye, EyeOff, Key, Refresh, Trash, X } from "./Icons";

interface Props {
  open: boolean;
  onClose: () => void;
  settings: PublicSettings | null;
  appInfo: AppInfo | null;
  prefs: Prefs;
  onSaveKey: (providerId: string, key: string) => Promise<void>;
  onRemoveKey: (providerId: string) => Promise<void>;
  onSaveBaseUrl: (providerId: string, url: string) => Promise<void>;
  onTest: (providerId: string) => Promise<{ ok: boolean; message: string }>;
  onPrefs: (patch: Partial<Prefs>) => void;
}

export function SettingsPanel({
  open,
  onClose,
  settings,
  appInfo,
  prefs,
  onSaveKey,
  onRemoveKey,
  onSaveBaseUrl,
  onTest,
  onPrefs,
}: Props) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [advanced, setAdvanced] = useState<Record<string, boolean>>({});
  const [baseDrafts, setBaseDrafts] = useState<Record<string, string>>({});
  const [copiedPath, setCopiedPath] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  const providers = settings?.providers ?? [];

  const saveKey = async (providerId: string) => {
    const value = (drafts[providerId] || "").trim();
    if (!value) return;
    setBusy((b) => ({ ...b, [providerId]: true }));
    try {
      await onSaveKey(providerId, value);
      setDrafts((d) => ({ ...d, [providerId]: "" }));
      setResults((r) => ({ ...r, [providerId]: { ok: true, message: "Chave salva." } }));
    } catch (err) {
      setResults((r) => ({ ...r, [providerId]: { ok: false, message: String(err) } }));
    } finally {
      setBusy((b) => ({ ...b, [providerId]: false }));
    }
  };

  const removeKey = async (providerId: string) => {
    setBusy((b) => ({ ...b, [providerId]: true }));
    try {
      await onRemoveKey(providerId);
      setResults((r) => ({ ...r, [providerId]: { ok: true, message: "Chave removida." } }));
    } finally {
      setBusy((b) => ({ ...b, [providerId]: false }));
    }
  };

  const test = async (providerId: string) => {
    setBusy((b) => ({ ...b, [providerId]: true }));
    setResults((r) => ({ ...r, [providerId]: { ok: true, message: "Testando…" } }));
    try {
      const result = await onTest(providerId);
      setResults((r) => ({ ...r, [providerId]: result }));
    } finally {
      setBusy((b) => ({ ...b, [providerId]: false }));
    }
  };

  return (
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Configurações">
        <header className="modal-head">
          <div>
            <h2>Configurações</h2>
            <p>Conecte seus provedores. As chaves ficam cifradas e nunca saem desta máquina.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Fechar">
            <X size={18} />
          </button>
        </header>

        <div className="modal-body">
          {!settings?.encryptionAvailable && (
            <div className="alert warn">
              O cofre de credenciais do sistema não está disponível. As chaves serão guardadas com ofuscação local
              apenas — evite usar em computadores compartilhados.
            </div>
          )}

          {providers.map((provider) => {
            const hasKey = Boolean(settings?.keys[provider.id]);
            const result = results[provider.id];
            return (
              <section key={provider.id} className="provider-card">
                <div className="provider-head">
                  <span className="provider-logo" data-provider={provider.id}>
                    {provider.name.slice(0, 1)}
                  </span>
                  <div className="provider-title">
                    <div className="provider-name-row">
                      <strong>{provider.name}</strong>
                      <span className={`status-pill ${hasKey || !provider.requiresKey ? "ok" : ""}`}>
                        {provider.requiresKey ? (hasKey ? "Conectado" : "Sem chave") : "Local · sem chave"}
                      </span>
                    </div>
                    <span className="provider-tag">{provider.tagline}</span>
                  </div>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => void window.epaminondas?.openExternal(provider.keyUrl)}
                  >
                    {provider.requiresKey ? "Obter chave" : "Instalar"} <External size={13} />
                  </button>
                </div>

                {provider.requiresKey && (
                  <div className="key-row">
                    <div className="key-input">
                      <Key size={14} />
                      <input
                        type={visible[provider.id] ? "text" : "password"}
                        value={drafts[provider.id] ?? ""}
                        onChange={(e) => setDrafts((d) => ({ ...d, [provider.id]: e.target.value }))}
                        onKeyDown={(e) => e.key === "Enter" && void saveKey(provider.id)}
                        placeholder={hasKey ? "Chave salva — cole outra para substituir" : provider.keyHint}
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        className="icon-btn tiny"
                        title={visible[provider.id] ? "Ocultar" : "Mostrar"}
                        onClick={() => setVisible((v) => ({ ...v, [provider.id]: !v[provider.id] }))}
                      >
                        {visible[provider.id] ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn small"
                      disabled={!(drafts[provider.id] || "").trim() || busy[provider.id]}
                      onClick={() => void saveKey(provider.id)}
                    >
                      Salvar
                    </button>
                    {hasKey && (
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Remover chave"
                        disabled={busy[provider.id]}
                        onClick={() => void removeKey(provider.id)}
                      >
                        <Trash size={15} />
                      </button>
                    )}
                  </div>
                )}

                <div className="provider-actions">
                  <button
                    type="button"
                    className="ghost-btn"
                    disabled={busy[provider.id]}
                    onClick={() => void test(provider.id)}
                  >
                    <Refresh size={14} className={busy[provider.id] ? "spin" : ""} /> Testar conexão
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setAdvanced((a) => ({ ...a, [provider.id]: !a[provider.id] }))}
                  >
                    {advanced[provider.id] ? "Ocultar endereço" : "Endereço da API"}
                  </button>
                  {result && (
                    <span className={`test-result ${result.ok ? "ok" : "bad"}`}>
                      {result.ok ? <Check size={13} /> : <X size={13} />} {result.message}
                    </span>
                  )}
                </div>

                {advanced[provider.id] && (
                  <div className="base-row">
                    <input
                      value={baseDrafts[provider.id] ?? settings?.baseUrls[provider.id] ?? provider.defaultBaseUrl}
                      onChange={(e) => setBaseDrafts((b) => ({ ...b, [provider.id]: e.target.value }))}
                      placeholder={provider.defaultBaseUrl}
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="btn small ghost"
                      onClick={async () => {
                        await onSaveBaseUrl(provider.id, baseDrafts[provider.id] ?? "");
                        setResults((r) => ({ ...r, [provider.id]: { ok: true, message: "Endereço atualizado." } }));
                      }}
                    >
                      Aplicar
                    </button>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setBaseDrafts((b) => ({ ...b, [provider.id]: "" }));
                        void onSaveBaseUrl(provider.id, "");
                      }}
                    >
                      Padrão
                    </button>
                  </div>
                )}
              </section>
            );
          })}

          <section className="provider-card">
            <div className="provider-head">
              <span className="provider-logo neutral">⚙</span>
              <div className="provider-title">
                <div className="provider-name-row">
                  <strong>Preferências</strong>
                </div>
                <span className="provider-tag">Como o Epaminondas se comporta</span>
              </div>
            </div>
            <label className="toggle-row">
              <span>
                <strong>Enter envia a mensagem</strong>
                <small>Desligado: Enter quebra linha e Ctrl+Enter envia.</small>
              </span>
              <input
                type="checkbox"
                checked={prefs.sendWithEnter}
                onChange={(e) => onPrefs({ sendWithEnter: e.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>
                <strong>Aprovar ações perigosas automaticamente</strong>
                <small>Quando ativo, o agente executa comandos, escrita de arquivos e apps sem pedir confirmação. Use com cuidado.</small>
              </span>
              <input
                type="checkbox"
                checked={Boolean(prefs.autoApprove)}
                onChange={(e) => onPrefs({ autoApprove: e.target.checked })}
              />
            </label>
          </section>

          <section className="provider-card">
            <div className="provider-head">
              <span className="provider-logo neutral">i</span>
              <div className="provider-title">
                <div className="provider-name-row">
                  <strong>Sobre</strong>
                </div>
                <span className="provider-tag">
                  Epaminondas v{appInfo?.version ?? "1.0.0"} · Electron {appInfo?.electron ?? "-"} · Node{" "}
                  {appInfo?.node ?? "-"}
                </span>
              </div>
            </div>
            <div className="about-row">
              <code title={appInfo?.configPath}>{appInfo?.configPath ?? "—"}</code>
              <button
                type="button"
                className="icon-btn tiny"
                title="Copiar caminho"
                onClick={async () => {
                  await window.epaminondas?.copyText(appInfo?.configPath ?? "");
                  setCopiedPath(true);
                  window.setTimeout(() => setCopiedPath(false), 1500);
                }}
              >
                {copiedPath ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
