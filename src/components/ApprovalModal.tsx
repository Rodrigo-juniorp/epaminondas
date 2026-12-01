import { useEffect } from "react";
import { Info, Layers, Pencil, Search, Send, Settings, Trash, X } from "./Icons";

interface Props {
  open: boolean;
  name: string;
  description: string;
  args: Record<string, unknown>;
  onApprove: () => void;
  onReject: () => void;
}

const ICONS: Record<string, typeof Layers> = {
  run_command: Layers,
  write_file: Settings,
  edit_file: Pencil,
  delete_path: Trash,
  move_path: Send,
  make_directory: Settings,
  change_directory: Settings,
  write_clipboard: Settings,
  open_app: Send,
  send_keys: Info,
  search_text: Search,
};

export function ApprovalModal({ open, name, description, args, onApprove, onReject }: Props) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onReject();
      else if (e.key === "Enter") onApprove();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onApprove, onReject]);

  if (!open) return null;

  const Icon = ICONS[name] ?? Info;
  const argsText = JSON.stringify(args, null, 2);

  return (
    <div className="modal-scrim" role="dialog" aria-modal="true">
      <div className="modal" style={{ width: "min(560px, 100%)" }}>
        <div className="modal-head">
          <div>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Info size={18} style={{ color: "var(--warn)" }} />
              Confirmar ação
            </h2>
            <p>O agente quer executar uma ação potencialmente sensível.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onReject} title="Cancelar (Esc)">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
            <Icon size={20} style={{ color: "var(--accent-2)", marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong style={{ display: "block", marginBottom: 4 }}>{description}</strong>
              <span style={{ fontSize: 11.5, color: "var(--muted-2)" }}>Ferramenta: {name}</span>
            </div>
          </div>
          <pre
            style={{
              margin: "12px 0 0",
              padding: 12,
              borderRadius: 10,
              background: "var(--bg-soft)",
              border: "1px solid var(--border)",
              fontFamily: "var(--mono)",
              fontSize: 11.5,
              maxHeight: 220,
              overflow: "auto",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {argsText}
          </pre>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
            <button type="button" className="btn ghost small" onClick={onReject}>
              Cancelar
            </button>
            <button type="button" className="btn small" onClick={onApprove}>
              Aprovar e executar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


