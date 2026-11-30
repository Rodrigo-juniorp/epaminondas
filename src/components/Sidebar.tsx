import { useMemo, useRef, useState } from "react";
import type { Conversation, ProviderInfo } from "../types";
import { formatRelativeGroup } from "../lib/state";
import { ChevronRight, Layers, Pencil, Plus, Search, Settings, Trash, Users, X } from "./Icons";
import { BrandMark } from "./BrandMark";

interface Props {
  conversations: Conversation[];
  activeId: string | null;
  providers: ProviderInfo[];
  connected: number;
  version: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onOpenSettings: () => void;
  onOpenCompare: () => void;
  onOpenCouncil: () => void;
  view: "chat" | "compare" | "council";
}

export function Sidebar({
  conversations,
  activeId,
  providers,
  connected,
  version,
  mobileOpen,
  onCloseMobile,
  onSelect,
  onNew,
  onDelete,
  onRename,
  onOpenSettings,
  onOpenCompare,
  onOpenCouncil,
  view,
}: Props) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => {
    const term = query.trim().toLowerCase();
    const filtered = conversations
      .filter((c) => {
        if (!term) return true;
        if (c.title.toLowerCase().includes(term)) return true;
        return c.messages.some((m) => m.content.toLowerCase().includes(term));
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const map = new Map<string, Conversation[]>();
    for (const conversation of filtered) {
      const label = formatRelativeGroup(conversation.updatedAt);
      const list = map.get(label) ?? [];
      list.push(conversation);
      map.set(label, list);
    }
    return [...map.entries()];
  }, [conversations, query]);

  const startRename = (conversation: Conversation) => {
    setEditingId(conversation.id);
    setDraft(conversation.title);
    window.setTimeout(() => inputRef.current?.select(), 20);
  };

  const commitRename = () => {
    if (editingId && draft.trim()) onRename(editingId, draft.trim());
    setEditingId(null);
  };

  return (
    <>
      <div className={`sidebar-scrim ${mobileOpen ? "show" : ""}`} onClick={onCloseMobile} />
      <aside className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}>
        <div className="brand">
          <BrandMark />
          <div className="brand-text">
            <strong>Epaminondas</strong>
            <span>hub de IA · v{version}</span>
          </div>
          <button type="button" className="icon-btn mobile-only" onClick={onCloseMobile} title="Fechar">
            <X size={18} />
          </button>
        </div>

        <button type="button" className="btn new-chat" onClick={onNew}>
          <Plus size={16} /> Nova conversa
        </button>

        <div className="search-box">
          <Search size={14} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar conversas…"
            spellCheck={false}
          />
        </div>

        <nav className="conv-list">
          {groups.length === 0 && <p className="side-empty">Nenhuma conversa encontrada.</p>}
          {groups.map(([label, items]) => (
            <div key={label} className="conv-group">
              <h3>{label}</h3>
              {items.map((conversation) => {
                const lastUser = [...conversation.messages].reverse().find((m) => m.role === "user");
                const provider = providers.find((p) => p.id === conversation.providerId);
                return (
                  <div
                    key={conversation.id}
                    className={`conv-item ${conversation.id === activeId && view === "chat" ? "active" : ""}`}
                    onClick={() => {
                      onSelect(conversation.id);
                      onCloseMobile();
                    }}
                  >
                    <div className="conv-main">
                      {editingId === conversation.id ? (
                        <input
                          ref={inputRef}
                          className="rename-input"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename();
                            if (e.key === "Escape") setEditingId(null);
                          }}
                          onClick={(e) => e.stopPropagation()}
                        />
                      ) : (
                        <span className="conv-title" title={conversation.title}>
                          {conversation.title}
                        </span>
                      )}
                      <span className="conv-sub">{lastUser?.content.slice(0, 90) ?? "Sem mensagens ainda"}</span>
                      <span className="conv-meta">
                        <span className="provider-dot small" data-provider={conversation.providerId} />
                        {provider?.name ?? conversation.providerId}
                        <span className="dot-sep">·</span>
                        <span className="truncate">{conversation.model || "sem modelo"}</span>
                      </span>
                    </div>
                    <div className="conv-actions">
                      <button
                        type="button"
                        className="icon-btn tiny"
                        title="Renomear"
                        onClick={(e) => {
                          e.stopPropagation();
                          startRename(conversation);
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn tiny danger"
                        title="Excluir conversa"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDelete(conversation.id);
                        }}
                      >
                        <Trash size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <button
            type="button"
            className={`side-action ${view === "compare" ? "active" : ""}`}
            onClick={() => {
              onOpenCompare();
              onCloseMobile();
            }}
          >
            <Layers size={16} />
            <span>Comparar modelos</span>
            <ChevronRight size={14} className="chev-right" />
          </button>
          <button
            type="button"
            className={`side-action ${view === "council" ? "active" : ""}`}
            onClick={() => {
              onOpenCouncil();
              onCloseMobile();
            }}
          >
            <Users size={16} />
            <span>Conselho de IA</span>
            <ChevronRight size={14} className="chev-right" />
          </button>
          <button type="button" className="side-action" onClick={onOpenSettings}>
            <Settings size={16} />
            <span>Configurações</span>
            <span className={`conn-badge ${connected > 0 ? "ok" : ""}`}>
              {connected}/{providers.length}
            </span>
          </button>
        </div>
      </aside>
    </>
  );
}
