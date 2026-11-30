import { useState } from "react";
import type { Msg } from "../types";
import { formatTime, formatTokens } from "../lib/state";
import { Markdown } from "./Markdown";
import { Check, Copy, Info, Refresh, Settings } from "./Icons";

interface Props {
  msg: Msg;
  providerName: string;
  isLastAssistant: boolean;
  onRegenerate: () => void;
  onOpenSettings: () => void;
}

export function Message({ msg, providerName, isLastAssistant, onRegenerate, onOpenSettings }: Props) {
  const [copied, setCopied] = useState(false);
  const streaming = msg.status === "streaming";

  const copy = async () => {
    await window.epaminondas?.copyText(msg.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const tokensIn = formatTokens(msg.usage?.input);
  const tokensOut = formatTokens(msg.usage?.output);
  const seconds = msg.elapsedMs ? (msg.elapsedMs / 1000).toFixed(1) : null;
  const keyMissing = Boolean(msg.error && /chave|api key|401/i.test(msg.error));

  return (
    <article className={`msg ${msg.role}`}>
      <div className={`avatar ${msg.role}`}>{msg.role === "user" ? "V" : "E"}</div>
      <div className="msg-body">
        <header className="msg-head">
          <span className="who">{msg.role === "user" ? "Você" : providerName}</span>
          {msg.model && <span className="model-chip" title={msg.model}>{msg.model}</span>}
          <time>{formatTime(msg.createdAt)}</time>
        </header>

        {msg.role === "user" ? (
          <div className="plain-text">{msg.content}</div>
        ) : msg.content ? (
          <Markdown content={msg.content} />
        ) : streaming ? (
          <div className="thinking">
            <span className="dot" />
            <span className="dot" />
            <span className="dot" />
            <span className="thinking-label">pensando…</span>
          </div>
        ) : null}

        {streaming && msg.content && <span className="cursor" aria-hidden />}

        {msg.error && (
          <div className="msg-error">
            <Info size={16} />
            <div>
              <p>{msg.error}</p>
              {keyMissing && (
                <button type="button" className="link-btn inline" onClick={onOpenSettings}>
                  <Settings size={14} /> Abrir configurações
                </button>
              )}
            </div>
          </div>
        )}

        {msg.status === "aborted" && !msg.error && <div className="msg-hint">Geração interrompida.</div>}

        <footer className="msg-foot">
          <div className="msg-stats">
            {tokensIn && <span>entrada {tokensIn}</span>}
            {tokensOut && <span>saída {tokensOut}</span>}
            {seconds && <span>{seconds}s</span>}
            {streaming && <span className="live">ao vivo</span>}
          </div>
          <div className="msg-actions">
            {msg.content && (
              <button type="button" className="ghost-btn" onClick={copy} title="Copiar resposta">
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? "Copiado" : "Copiar"}
              </button>
            )}
            {isLastAssistant && msg.role === "assistant" && !streaming && (
              <button type="button" className="ghost-btn" onClick={onRegenerate} title="Gerar novamente">
                <Refresh size={14} /> Regerar
              </button>
            )}
          </div>
        </footer>
      </div>
    </article>
  );
}
