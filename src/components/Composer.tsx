import { useState, type ReactNode } from "react";
import { useAutoResize, useClickOutside } from "../lib/hooks";
import { Send, Sliders, Stop, X } from "./Icons";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  streaming: boolean;
  disabled?: boolean;
  placeholder?: string;
  modelSlot: ReactNode;
  temperature: number;
  onTemperature: (value: number) => void;
  system: string;
  onSystem: (value: string) => void;
  sendWithEnter: boolean;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  streaming,
  disabled,
  placeholder,
  modelSlot,
  temperature,
  onTemperature,
  system,
  onSystem,
  sendWithEnter,
}: Props) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const textareaRef = useAutoResize(value);
  const popRef = useClickOutside<HTMLDivElement>(() => setSettingsOpen(false));

  const canSend = value.trim().length > 0 && !disabled;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter") return;
    const native = event.nativeEvent as KeyboardEvent & { isComposing?: boolean };
    if (native.isComposing) return;
    if (sendWithEnter && !event.shiftKey) {
      event.preventDefault();
      if (canSend && !streaming) onSubmit();
    } else if (!sendWithEnter && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (canSend && !streaming) onSubmit();
    }
  };

  return (
    <div className="composer-wrap">
      <div className={`composer ${streaming ? "is-streaming" : ""}`}>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder ?? "Pergunte qualquer coisa…"}
          rows={1}
          spellCheck
        />

        <div className="composer-bar">
          <div className="composer-left">
            {modelSlot}
            <div className="composer-pop-wrap" ref={popRef}>
              <button
                type="button"
                className={`ghost-btn ${settingsOpen ? "active" : ""}`}
                onClick={() => setSettingsOpen((v) => !v)}
                title="Ajustes do modelo"
              >
                <Sliders size={15} />
                Ajustes
                {system.trim() && <span className="pip" />}
              </button>

              {settingsOpen && (
                <div className="composer-pop">
                  <div className="pop-row">
                    <label htmlFor="temp-range">Temperatura</label>
                    <span className="pop-value">{temperature.toFixed(2)}</span>
                  </div>
                  <input
                    id="temp-range"
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={temperature}
                    onChange={(e) => onTemperature(Number(e.target.value))}
                  />
                  <div className="pop-scale">
                    <span>precisa</span>
                    <span>criativo</span>
                  </div>

                  <div className="pop-row with-action">
                    <label htmlFor="system-prompt">Prompt de sistema</label>
                    {system && (
                      <button type="button" className="link-btn inline" onClick={() => onSystem("")}>
                        <X size={12} /> limpar
                      </button>
                    )}
                  </div>
                  <textarea
                    id="system-prompt"
                    className="pop-textarea"
                    value={system}
                    onChange={(e) => onSystem(e.target.value)}
                    placeholder="Ex.: responda em português, seja breve e cite fontes."
                    rows={3}
                  />
                  <p className="pop-help">
                    Vale para toda esta conversa. Enter {sendWithEnter ? "envia" : "quebra linha"} ·{" "}
                    {sendWithEnter ? "Shift+Enter" : "Ctrl+Enter"} para {sendWithEnter ? "quebrar linha" : "enviar"}.
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="composer-right">
            {value.length > 4000 && <span className="char-count">{value.length.toLocaleString("pt-BR")}</span>}
            {streaming ? (
              <button type="button" className="btn stop" onClick={onStop} title="Parar geração">
                <Stop size={16} /> Parar
              </button>
            ) : (
              <button type="button" className="btn send" onClick={onSubmit} disabled={!canSend} title="Enviar">
                <Send size={16} /> Enviar
              </button>
            )}
          </div>
        </div>
      </div>
      <p className="composer-foot">
        As respostas podem conter erros. Verifique informações importantes. Suas chaves ficam cifradas nesta máquina.
      </p>
    </div>
  );
}
