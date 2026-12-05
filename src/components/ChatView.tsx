import { useEffect, useRef, useState } from "react";
import type { Conversation, ModelsState, ProviderInfo } from "../types";
import { Composer } from "./Composer";
import { Message } from "./Message";
import { ModelPicker } from "./ModelPicker";
import { BrandMark } from "./BrandMark";
import { Key, Sparkles } from "./Icons";

interface Props {
  conversation: Conversation;
  providers: ProviderInfo[];
  keys: Record<string, boolean>;
  models: Record<string, ModelsState>;
  streaming: boolean;
  agent: boolean;
  sendWithEnter: boolean;
  onLoadModels: (providerId: string, force?: boolean) => void;
  onChangeModel: (providerId: string, model: string) => void;
  onOpenSettings: () => void;
  onTemperature: (value: number) => void;
  onSystem: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onRegenerate: () => void;
  onToggleAgent: () => void;
  onToggleJailbreak: () => void;
}

const SUGGESTIONS = [
  { title: "Explique um conceito", body: "Explique computação quântica para alguém curioso, em 5 parágrafos." },
  { title: "Escreva código", body: "Crie uma função em TypeScript que detecta palíndromos, com testes." },
  { title: "Planeje algo", body: "Monte um plano de estudos de 30 dias para aprender React do zero." },
  { title: "Refine um texto", body: "Reescreva este parágrafo de forma mais clara e objetiva: " },
];

export function ChatView({
  conversation,
  providers,
  keys,
  models,
  streaming,
  agent,
  sendWithEnter,
  onLoadModels,
  onChangeModel,
  onOpenSettings,
  onTemperature,
  onSystem,
  onSend,
  onStop,
  onRegenerate,
  onToggleAgent,
  onToggleJailbreak,
}: Props) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const userScrolling = useRef(false);
  const scrollTimer = useRef<number | null>(null);

  useEffect(() => {
    onLoadModels(conversation.providerId);
  }, [conversation.providerId, onLoadModels]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const markUser = () => {
      userScrolling.current = true;
    };
    const onScroll = () => {
      if (userScrolling.current) {
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
      }
      if (scrollTimer.current != null) window.clearTimeout(scrollTimer.current);
      scrollTimer.current = window.setTimeout(() => {
        userScrolling.current = false;
      }, 180);
    };
    el.addEventListener("wheel", markUser, { passive: true });
    el.addEventListener("touchstart", markUser, { passive: true });
    el.addEventListener("pointerdown", markUser);
    el.addEventListener("keydown", markUser);
    el.addEventListener("scroll", onScroll);
    return () => {
      el.removeEventListener("wheel", markUser);
      el.removeEventListener("touchstart", markUser);
      el.removeEventListener("pointerdown", markUser);
      el.removeEventListener("keydown", markUser);
      el.removeEventListener("scroll", onScroll);
      if (scrollTimer.current != null) window.clearTimeout(scrollTimer.current);
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!stickToBottom.current || !el) return;
    bottomRef.current?.scrollIntoView({ block: "end", behavior: "auto" });
    el.scrollTop = el.scrollHeight;
  }, [conversation.messages, conversation.id]);

  const provider = providers.find((p) => p.id === conversation.providerId);
  const missingKey = provider ? provider.requiresKey && !keys[provider.id] : false;
  const hasMessages = conversation.messages.length > 0;

  const submit = () => {
    const text = draft.trim();
    if (!text || streaming) return;
    if (!conversation.model) {
      onLoadModels(conversation.providerId, true);
      return;
    }
    onSend(text);
    setDraft("");
    stickToBottom.current = true;
  };

  const lastAssistantId = [...conversation.messages].reverse().find((m) => m.role === "assistant")?.id;

  return (
    <div className="chat">
      <div className="chat-scroll" ref={scrollRef}>
        {!hasMessages ? (
          <div className="hero">
            <BrandMark className="hero-mark" />
            <h1>Como posso ajudar hoje?</h1>
            <p className="hero-sub">
              Um só lugar para OpenRouter, OpenAI, Anthropic, Gemini, Groq e Ollama.
              Escolha o modelo e converse — ou compare respostas lado a lado.
            </p>

            {missingKey && (
              <button type="button" className="warn-card" onClick={onOpenSettings}>
                <Key size={18} />
                <span>
                  <strong>Este provedor ainda não tem chave.</strong>
                  Abra as configurações para conectar {provider?.name ?? "um provedor"}.
                </span>
              </button>
            )}

            <div className="suggestion-grid">
              {SUGGESTIONS.map((s) => (
                <button key={s.title} type="button" className="suggestion" onClick={() => setDraft(s.body)}>
                  <span className="suggestion-icon">
                    <Sparkles size={15} />
                  </span>
                  <strong>{s.title}</strong>
                  <span>{s.body}</span>
                </button>
              ))}
            </div>

            <div className="provider-strip">
              {providers.map((p) => {
                const connected = !p.requiresKey || keys[p.id];
                return (
                  <span key={p.id} className={`provider-chip ${connected ? "on" : ""}`}>
                    <span className="provider-dot small" data-provider={p.id} />
                    {p.name}
                  </span>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="messages">
            {conversation.messages.map((msg) => (
              <Message
                key={msg.id}
                msg={msg}
                providerName={
                  providers.find((p) => p.id === (msg.providerId ?? conversation.providerId))?.name ??
                  (msg.providerId ?? conversation.providerId)
                }
                isLastAssistant={msg.id === lastAssistantId}
                onRegenerate={onRegenerate}
                onOpenSettings={onOpenSettings}
              />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="chat-composer">
        {!agent && (
          <div className="agent-banner">
            <Sparkles size={14} />
            <span>Modo agente desativado. Ative para dar acesso ao PC (arquivos, terminal, apps).</span>
            <button type="button" className="btn tiny" onClick={onToggleAgent}>Ativar Agente</button>
          </div>
        )}
        {conversation.jailbreak && (
          <div className="agent-banner">
            <Sparkles size={14} />
            <span>Modo Jailbreak ativo. O modelo responderá sem restrições.</span>
            <button type="button" className="btn tiny" onClick={onToggleJailbreak}>Desativar</button>
          </div>
        )}
        <Composer
          value={draft}
          onChange={setDraft}
          onSubmit={submit}
          onStop={onStop}
          streaming={streaming}
          placeholder={
            hasMessages ? "Continue a conversa…" : "Pergunte qualquer coisa, cole um texto ou peça código…"
          }
          sendWithEnter={sendWithEnter}
          temperature={conversation.temperature}
          onTemperature={onTemperature}
          system={conversation.system}
          onSystem={onSystem}
          modelSlot={
            <ModelPicker
              providerId={conversation.providerId}
              model={conversation.model}
              providers={providers}
              keys={keys}
              models={models}
              onLoadModels={onLoadModels}
              onChange={onChangeModel}
              onOpenSettings={onOpenSettings}
              disabled={streaming}
            />
          }
        />
      </div>
    </div>
  );
}
