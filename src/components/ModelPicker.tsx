import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ModelsState, ProviderInfo } from "../types";
import { useClickOutside } from "../lib/hooks";
import { Check, ChevronDown, Key, Refresh, Search } from "./Icons";

interface Props {
  providerId: string;
  model: string;
  providers: ProviderInfo[];
  keys: Record<string, boolean>;
  models: Record<string, ModelsState>;
  onLoadModels: (providerId: string, force?: boolean) => void;
  onChange: (providerId: string, model: string) => void;
  onOpenSettings: () => void;
  compact?: boolean;
  disabled?: boolean;
}

export function ModelPicker({
  providerId,
  model,
  providers,
  keys,
  models,
  onLoadModels,
  onChange,
  onOpenSettings,
  compact,
  disabled,
}: Props) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(providerId);
  const [search, setSearch] = useState("");
  const [manual, setManual] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));

  // Posiciona o popover em coordenadas fixas, sempre dentro da janela.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(620, window.innerWidth - 16);
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    const spaceAbove = rect.top - 12;
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const openUp = spaceAbove > spaceBelow;
    const maxHeight = Math.max(260, Math.min(430, openUp ? spaceAbove : spaceBelow));
    const top = openUp ? rect.top - maxHeight - 8 : rect.bottom + 8;
    setPos({ top: Math.max(8, top), left, width, maxHeight });
  }, [open]);

  // Reposicionar se a janela mudar; fechar ao rolar a página por baixo.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, [open]);

  useEffect(() => {
    if (open) {
      setTab(providerId);
      setSearch("");
      setManual("");
      onLoadModels(providerId);
    }
  }, [open, providerId, onLoadModels]);

  useEffect(() => {
    if (open && tab) onLoadModels(tab);
  }, [open, tab, onLoadModels]);

  const provider = providers.find((p) => p.id === providerId);
  const activeProvider = providers.find((p) => p.id === tab);
  const state = models[tab];
  const missingKey = activeProvider ? activeProvider.requiresKey && !keys[activeProvider.id] : true;

  const filtered = useMemo(() => {
    const items = state?.items ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter((m) => m.id.toLowerCase().includes(term) || m.label.toLowerCase().includes(term));
  }, [state, search]);

  const label = model ? (models[providerId]?.items.find((m) => m.id === model)?.label ?? model) : "Escolher modelo";

  const commit = (nextModel: string) => {
    if (!nextModel.trim()) return;
    onChange(tab, nextModel.trim());
    setOpen(false);
  };

  return (
    <div className={`model-picker ${compact ? "compact" : ""}`} ref={ref}>
      <button
        type="button"
        ref={triggerRef}
        className={`model-trigger ${open ? "open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={model ? `${provider?.name ?? providerId} · ${model}` : "Escolher modelo"}
      >
        <span className="provider-dot" data-provider={providerId} />
        {!compact && <span className="provider-name">{provider?.name ?? providerId}</span>}
        <span className="model-name">{label}</span>
        {provider ? (
          provider.requiresKey && !keys[providerId] ? (
            <span className="mini-warn" title="Provedor sem chave">
              <Key size={13} />
            </span>
          ) : null
        ) : null}
        <ChevronDown size={14} className="chev" />
      </button>

      {open && (
        <div
          ref={popRef}
          className="picker-pop"
          style={
            pos
              ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }
              : { visibility: "hidden", top: 0, left: 0 }
          }
        >
          <div className="picker-side">
            {providers.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`picker-provider ${tab === p.id ? "active" : ""}`}
                onClick={() => setTab(p.id)}
              >
                <span className="provider-dot" data-provider={p.id} />
                <span className="picker-provider-name">{p.name}</span>
                {p.requiresKey && !keys[p.id] && <Key size={12} className="off" />}
              </button>
            ))}
          </div>

          <div className="picker-main">
            <div className="picker-head">
              <div>
                <strong>{activeProvider?.name ?? "Modelos"}</strong>
                <span className="picker-sub">{activeProvider?.tagline}</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                title="Atualizar lista de modelos"
                onClick={() => onLoadModels(tab, true)}
              >
                <Refresh size={15} className={state?.loading ? "spin" : ""} />
              </button>
            </div>

            {missingKey && (
              <div className="picker-note">
                <span>Este provedor precisa de uma chave.</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings();
                  }}
                >
                  Configurar
                </button>
              </div>
            )}

            <div className="picker-search">
              <Search size={14} />
              <input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar modelo…"
                spellCheck={false}
              />
            </div>

            <div className="picker-list">
              {state?.loading && filtered.length === 0 && <div className="picker-empty">Carregando modelos…</div>}
              {!state?.loading && state?.error && <div className="picker-error">{state.error}</div>}
              {!state?.loading && !state?.error && filtered.length === 0 && (
                <div className="picker-empty">
                  Nenhum modelo listado. Digite o ID abaixo ou confira sua chave.
                </div>
              )}
              {filtered.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`picker-item ${m.id === model && tab === providerId ? "selected" : ""}`}
                  onClick={() => commit(m.id)}
                  title={m.id}
                >
                  <span className="picker-item-label">{m.label}</span>
                  <span className="picker-item-meta">{m.meta ?? m.id}</span>
                  {m.id === model && tab === providerId && <Check size={14} />}
                </button>
              ))}
            </div>

            <form
              className="picker-manual"
              onSubmit={(e) => {
                e.preventDefault();
                commit(manual || search);
              }}
            >
              <input
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder="Usar ID personalizado (ex.: openai/gpt-4o-mini)"
                spellCheck={false}
              />
              <button type="submit" className="btn small" disabled={!(manual || search).trim()}>
                Usar
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
