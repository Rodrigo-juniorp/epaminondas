import { useEffect, useRef, useState } from "react";
import type { ChatEvent, ModelsState, ProviderInfo, Usage } from "../types";
import { formatTokens, uid } from "../lib/state";
import { ModelPicker } from "./ModelPicker";
import { Markdown } from "./Markdown";
import { BrandMark } from "./BrandMark";
import { Check, Copy, Layers, Plus, Send, Stop, Trash, X } from "./Icons";

type LaneStatus = "idle" | "streaming" | "done" | "error" | "aborted";

interface Lane {
  id: string;
  providerId: string;
  model: string;
  content: string;
  status: LaneStatus;
  error?: string;
  elapsedMs?: number;
  usage?: Usage;
  prompt?: string;
}

interface Props {
  providers: ProviderInfo[];
  keys: Record<string, boolean>;
  models: Record<string, ModelsState>;
  onLoadModels: (providerId: string, force?: boolean) => void;
  onOpenSettings: () => void;
  onContinueInChat: (providerId: string, model: string, prompt: string, answer: string) => void;
  defaultModels: Record<string, string>;
  lastProviderId: string;
}

const SUGGESTIONS = [
  "Compare estes modelos numa pergunta de lógica.",
  "Escreva um e-mail profissional pedindo uma reunião.",
  "Explique o teorema de Bayes com um exemplo do dia a dia.",
  "Gere um componente React de botão com estados de loading.",
];

function makeLane(providerId: string, model: string): Lane {
  return { id: uid(), providerId, model, content: "", status: "idle" };
}

export function Compare({
  providers,
  keys,
  models,
  onLoadModels,
  onOpenSettings,
  onContinueInChat,
  defaultModels,
  lastProviderId,
}: Props) {
  const seedProvider = keys[lastProviderId] ? lastProviderId : (providers.find((p) => keys[p.id])?.id ?? "openrouter");
  const [lanes, setLanes] = useState<Lane[]>([
    makeLane(seedProvider, defaultModels[seedProvider] ?? ""),
    makeLane(providers[1]?.id ?? "openai", defaultModels["openai"] ?? ""),
    makeLane(providers[3]?.id ?? "gemini", defaultModels["gemini"] ?? ""),
  ]);
  const [prompt, setPrompt] = useState("");
  const [copiedLane, setCopiedLane] = useState<string | null>(null);

  const requestMap = useRef(new Map<string, string>());
  const pendingText = useRef(new Map<string, string>());
  const laneBodyRefs = useRef(new Map<string, HTMLDivElement>());
  const flushTimer = useRef<number | null>(null);
  const lanesRef = useRef(lanes);
  lanesRef.current = lanes;

  const flush = () => {
    flushTimer.current = null;
    const batch = [...pendingText.current.entries()];
    pendingText.current.clear();
    if (!batch.length) return;
    setLanes((prev) =>
      prev.map((lane) => {
        const extra = batch.find(([id]) => id === lane.id)?.[1];
        return extra ? { ...lane, content: lane.content + extra, status: "streaming" as LaneStatus } : lane;
      }),
    );
  };

  const flushNow = () => {
    if (flushTimer.current != null) {
      window.clearTimeout(flushTimer.current);
      flushTimer.current = null;
    }
    flush();
  };

  const queueText = (laneId: string, text: string) => {
    pendingText.current.set(laneId, (pendingText.current.get(laneId) ?? "") + text);
    if (flushTimer.current == null) {
      flushTimer.current = window.setTimeout(flush, 50);
    }
  };

  useEffect(() => {
    const unsubscribe = window.epaminondas?.onChatEvent((event: ChatEvent) => {
      const laneId = requestMap.current.get(event.requestId);
      if (!laneId) return;
      if (event.type === "delta") {
        queueText(laneId, event.text);
        return;
      }
      flushNow();
      if (event.type === "done") {
        setLanes((prev) =>
          prev.map((l) => (l.id === laneId ? { ...l, status: "done", usage: event.usage, elapsedMs: event.elapsedMs } : l)),
        );
        requestMap.current.delete(event.requestId);
      } else if (event.type === "error") {
        setLanes((prev) => prev.map((l) => (l.id === laneId ? { ...l, status: "error", error: event.message } : l)));
        requestMap.current.delete(event.requestId);
      } else if (event.type === "aborted") {
        setLanes((prev) => prev.map((l) => (l.id === laneId ? { ...l, status: "aborted" } : l)));
        requestMap.current.delete(event.requestId);
      }
    });
    return () => {
      flushNow();
      unsubscribe?.();
    };
  }, []);

  const streaming = lanes.some((l) => l.status === "streaming");

  // Auto-scroll das colunas que estão recebendo resposta.
  useEffect(() => {
    for (const lane of lanes) {
      if (lane.status === "streaming") {
        const el = laneBodyRefs.current.get(lane.id);
        if (el) el.scrollTop = el.scrollHeight;
      }
    }
  }, [lanes]);

  const run = async () => {
    const text = prompt.trim();
    if (!text) return;
    for (const lane of lanesRef.current) {
      if (!lane.model) {
        setLanes((prev) =>
          prev.map((l) => (l.id === lane.id ? { ...l, status: "error", error: "Escolha um modelo nesta coluna." } : l)),
        );
        continue;
      }
      const requestId = uid();
      requestMap.current.set(requestId, lane.id);
      setLanes((prev) =>
        prev.map((l) =>
          l.id === lane.id ? { ...l, status: "streaming", content: "", error: undefined, prompt: text, usage: undefined } : l,
        ),
      );
      try {
        await window.epaminondas?.startChat({
          requestId,
          providerId: lane.providerId,
          model: lane.model,
          messages: [{ role: "user", content: text }],
          temperature: 0.7,
        });
      } catch (err) {
        setLanes((prev) =>
          prev.map((l) => (l.id === lane.id ? { ...l, status: "error", error: String(err) } : l)),
        );
      }
    }
  };

  const stopAll = () => {
    for (const requestId of requestMap.current.keys()) {
      void window.epaminondas?.abortChat(requestId);
    }
  };

  const clearAll = () => {
    stopAll();
    flushNow();
    setLanes((prev) => prev.map((l) => ({ ...l, content: "", status: "idle", error: undefined, usage: undefined, prompt: undefined })));
  };

  const copyLane = async (lane: Lane) => {
    await window.epaminondas?.copyText(lane.content);
    setCopiedLane(lane.id);
    window.setTimeout(() => setCopiedLane(null), 1500);
  };

  return (
    <div className="compare">
      <header className="compare-head">
        <div>
          <h2>
            <Layers size={20} /> Comparar modelos
          </h2>
          <p>Envie o mesmo pedido para até três modelos e veja as respostas lado a lado.</p>
        </div>
        <div className="compare-actions">
          {streaming ? (
            <button type="button" className="btn ghost" onClick={stopAll}>
              <Stop size={15} /> Parar tudo
            </button>
          ) : (
            <button type="button" className="btn ghost" onClick={clearAll}>
              <Trash size={15} /> Limpar
            </button>
          )}
        </div>
      </header>

      <div className="lanes">
        {lanes.map((lane, index) => {
          const provider = providers.find((p) => p.id === lane.providerId);
          return (
            <section key={lane.id} className="lane">
              <div className="lane-head">
                <ModelPicker
                  compact
                  providerId={lane.providerId}
                  model={lane.model}
                  providers={providers}
                  keys={keys}
                  models={models}
                  onLoadModels={onLoadModels}
                  onChange={(providerId, model) =>
                    setLanes((prev) =>
                      prev.map((l, i) => (i === index ? { ...l, providerId, model, content: "", status: "idle" } : l)),
                    )
                  }
                  onOpenSettings={onOpenSettings}
                />
                <div className="lane-tools">
                  {lane.status === "done" && lane.elapsedMs != null && (
                    <span className="lane-stat">{(lane.elapsedMs / 1000).toFixed(1)}s</span>
                  )}
                  {lane.status === "done" && formatTokens(lane.usage?.output) && (
                    <span className="lane-stat">{formatTokens(lane.usage?.output)} tok</span>
                  )}
                  {lane.content && (
                    <button type="button" className="icon-btn tiny" title="Copiar" onClick={() => void copyLane(lane)}>
                      {copiedLane === lane.id ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  )}
                  {lane.content && lane.status !== "streaming" && (
                    <button
                      type="button"
                      className="icon-btn tiny"
                      title="Continuar no chat"
                      onClick={() => onContinueInChat(lane.providerId, lane.model, lane.prompt ?? prompt, lane.content)}
                    >
                      <Plus size={14} />
                    </button>
                  )}
                  {lane.content && (
                    <button
                      type="button"
                      className="icon-btn tiny"
                      title="Limpar coluna"
                      onClick={() =>
                        setLanes((prev) => prev.map((l, i) => (i === index ? { ...l, content: "", status: "idle", error: undefined } : l)))
                      }
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>

              <div
                className="lane-body"
                ref={(el) => {
                  if (el) laneBodyRefs.current.set(lane.id, el);
                  else laneBodyRefs.current.delete(lane.id);
                }}
              >
                {lane.content ? (
                  <Markdown content={lane.content} />
                ) : lane.status === "streaming" ? (
                  <div className="thinking">
                    <span className="dot" />
                    <span className="dot" />
                    <span className="dot" />
                    <span className="thinking-label">{provider?.name} pensando…</span>
                  </div>
                ) : lane.status === "error" ? null : (
                  <div className="lane-idle">
                    <BrandMark className="lane-idle-mark" />
                    <p>Escolha um modelo e envie um pedido para comparar.</p>
                  </div>
                )}
                {lane.error && <div className="msg-error">{lane.error}</div>}
                {lane.status === "streaming" && lane.content && <span className="cursor" />}
              </div>
            </section>
          );
        })}
      </div>

      <div className="compare-composer">
        <div className="suggestions">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" className="chip" onClick={() => setPrompt(s)}>
              {s}
            </button>
          ))}
        </div>
        <div className="composer">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Escreva o pedido que vai para todos os modelos…"
            rows={2}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!streaming && prompt.trim()) void run();
              }
            }}
          />
          <div className="composer-bar">
            <span className="compare-hint">Enter envia · Shift+Enter quebra linha</span>
            {streaming ? (
              <button type="button" className="btn stop" onClick={stopAll}>
                <Stop size={16} /> Parar
              </button>
            ) : (
              <button type="button" className="btn send" onClick={() => void run()} disabled={!prompt.trim()}>
                <Send size={16} /> Comparar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
