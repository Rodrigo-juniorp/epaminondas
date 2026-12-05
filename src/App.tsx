import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AppInfo,
  ChatEvent,
  Conversation,
  ModelsState,
  Msg,
  Prefs,
  PublicSettings,
} from "./types";
import {
  loadState,
  newConversation,
  saveState,
  titleFromPrompt,
  uid,
} from "./lib/state";
import { Sidebar } from "./components/Sidebar";
import { ChatView } from "./components/ChatView";
import { Compare } from "./components/Compare";
import { Council } from "./components/Council";
import { SettingsPanel } from "./components/Settings";
import { BrandMark } from "./components/BrandMark";
import { ApprovalModal } from "./components/ApprovalModal";
import { Layers, Menu, Settings as SettingsIcon, Sparkles, Users } from "./components/Icons";

function pickProvider(settings: PublicSettings, prefs: Prefs): string {
  const keyed = settings.providers.filter((p) => p.requiresKey && settings.keys[p.id]).map((p) => p.id);
  const ordered = [
    prefs.lastProviderId,
    keyed.includes("openrouter") ? "openrouter" : undefined,
    ...keyed,
    "openrouter",
    ...settings.providers.filter((p) => p.id !== "ollama").map((p) => p.id),
    "ollama",
  ];
  for (const id of ordered) {
    if (!id) continue;
    const provider = settings.providers.find((p) => p.id === id);
    if (provider) return provider.id;
  }
  return settings.providers[0]?.id ?? "openrouter";
}

export function App() {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [state, setState] = useState(() => loadState());
  const [models, setModels] = useState<Record<string, ModelsState>>({});
  const [view, setView] = useState<"chat" | "compare" | "council">("chat");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [streamingConvs, setStreamingConvs] = useState<string[]>([]);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);
  const [approval, setApproval] = useState<{
    requestId: string;
    toolCallId: string;
    name: string;
    args: Record<string, unknown>;
    description: string;
  } | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modelsRef = useRef(models);
  modelsRef.current = models;

  const streams = useRef(new Map<string, { convId: string; msgId: string }>());
  const activeByConv = useRef(new Map<string, string>());
  const deltaBuffer = useRef(new Map<string, { convId: string; text: string }>());
  const deltaTimer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: "ok" | "bad" = "bad") => {
    setToast({ text, tone });
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  useEffect(() => {
    const api = window.epaminondas;
    if (!api) return;
    let alive = true;
    void Promise.all([api.getState(), api.appInfo()])
      .then(([nextSettings, nextInfo]) => {
        if (!alive) return;
        setSettings(nextSettings);
        setInfo(nextInfo);
      })
      .catch((err) => showToast(`Não consegui iniciar: ${err}`, "bad"));
    return () => {
      alive = false;
    };
  }, [showToast]);

  // Primeira conversa quando não há histórico.
  useEffect(() => {
    if (!settings) return;
    setState((prev) => {
      if (prev.conversations.length > 0) return prev;
      const providerId = pickProvider(settings, prev.prefs);
      const conversation = newConversation(providerId, prev.prefs.defaultModels[providerId] ?? "");
      return {
        ...prev,
        conversations: [conversation],
        activeId: conversation.id,
        prefs: { ...prev.prefs, lastProviderId: providerId },
      };
    });
  }, [settings]);

  // Salvamento debounced do histórico.
  useEffect(() => {
    const timer = window.setTimeout(() => saveState(state), 350);
    return () => window.clearTimeout(timer);
  }, [state]);

  // -------------------------------------------------------------------------
  // Modelos
  // -------------------------------------------------------------------------
  const loadModels = useCallback(async (providerId: string, force = false) => {
    const api = window.epaminondas;
    if (!api || !providerId) return;
    const current = modelsRef.current[providerId];
    if (!force) {
      if (current?.loading) return;
      if (current?.items.length) return;
      if (current?.error && current.loadedAt && Date.now() - current.loadedAt < 15_000) return;
    }
    setModels((prev) => ({
      ...prev,
      [providerId]: { loading: true, items: current?.items ?? [], error: undefined, loadedAt: Date.now() },
    }));
    try {
      const result = await api.listModels(providerId);
      setModels((prev) => ({
        ...prev,
        [providerId]: {
          loading: false,
          items: result.models ?? [],
          error: result.ok ? undefined : (result.error ?? "Falha ao listar modelos."),
          loadedAt: Date.now(),
        },
      }));
      if (result.ok && result.models.length > 0) {
        setState((prev) => {
          const target = prev.conversations.find((c) => c.providerId === providerId && !c.model);
          if (!target) return prev;
          return {
            ...prev,
            conversations: prev.conversations.map((c) =>
              c.id === target.id ? { ...c, model: result.models[0].id } : c,
            ),
          };
        });
      }
    } catch (err) {
      setModels((prev) => ({
        ...prev,
        [providerId]: { loading: false, items: [], error: String(err), loadedAt: Date.now() },
      }));
    }
  }, []);

  // -------------------------------------------------------------------------
  // Streaming
  // -------------------------------------------------------------------------
  const patchMessage = useCallback((convId: string, msgId: string, patch: (msg: Msg) => Msg) => {
    setState((prev) => {
      let changed = false;
      const conversations = prev.conversations.map((conversation) => {
        if (conversation.id !== convId) return conversation;
        const messages = conversation.messages.map((msg) => {
          if (msg.id !== msgId) return msg;
          changed = true;
          return patch(msg);
        });
        return changed ? { ...conversation, messages, updatedAt: Date.now() } : conversation;
      });
      return changed ? { ...prev, conversations } : prev;
    });
  }, []);

  const clearStream = useCallback((requestId: string, convId: string) => {
    streams.current.delete(requestId);
    if (activeByConv.current.get(convId) === requestId) activeByConv.current.delete(convId);
    setStreamingConvs((prev) => prev.filter((id) => id !== convId));
  }, []);

  const flushDeltas = useCallback(() => {
    if (deltaTimer.current != null) {
      window.clearTimeout(deltaTimer.current);
      deltaTimer.current = null;
    }
    const batch = deltaBuffer.current;
    if (batch.size === 0) return;
    deltaBuffer.current = new Map();
    setState((prev) => {
      const byConv = new Map<string, Map<string, string>>();
      for (const [msgId, entry] of batch) {
        const map = byConv.get(entry.convId) ?? new Map<string, string>();
        map.set(msgId, (map.get(msgId) ?? "") + entry.text);
        byConv.set(entry.convId, map);
      }
      return {
        ...prev,
        conversations: prev.conversations.map((conversation) => {
          const additions = byConv.get(conversation.id);
          if (!additions) return conversation;
          return {
            ...conversation,
            updatedAt: Date.now(),
            messages: conversation.messages.map((msg) => {
              const extra = additions.get(msg.id);
              return extra ? { ...msg, content: msg.content + extra, status: "streaming" as const } : msg;
            }),
          };
        }),
      };
    });
  }, []);

  useEffect(() => {
    const api = window.epaminondas;
    if (!api) return;
    const unsubscribe = api.onChatEvent((event: ChatEvent) => {
      const route = streams.current.get(event.requestId);
      if (!route) return;

      if (event.type === "delta") {
        const existing = deltaBuffer.current.get(route.msgId);
        if (existing) existing.text += event.text;
        else deltaBuffer.current.set(route.msgId, { convId: route.convId, text: event.text });
        if (deltaTimer.current == null) deltaTimer.current = window.setTimeout(flushDeltas, 40);
        return;
      }

      flushDeltas();

      if (event.type === "done") {
        setApproval((prev) => (prev?.requestId === event.requestId ? null : prev));
        clearStream(event.requestId, route.convId);
        patchMessage(route.convId, route.msgId, (msg) => ({
          ...msg,
          status: "done",
          usage: event.usage,
          elapsedMs: event.elapsedMs,
          error: undefined,
        }));
      } else if (event.type === "error") {
        setApproval((prev) => (prev?.requestId === event.requestId ? null : prev));
        clearStream(event.requestId, route.convId);
        patchMessage(route.convId, route.msgId, (msg) => ({
          ...msg,
          status: "error",
          error: event.message,
        }));
      } else if (event.type === "aborted") {
        setApproval((prev) => (prev?.requestId === event.requestId ? null : prev));
        clearStream(event.requestId, route.convId);
        patchMessage(route.convId, route.msgId, (msg) => ({ ...msg, status: "aborted" }));
      } else if (event.type === "tool_call") {
        patchMessage(route.convId, route.msgId, (msg) => ({
          ...msg,
          toolCalls: [...(msg.toolCalls ?? []), { id: event.id, name: event.name, args: event.args, status: "running" }],
        }));
      } else if (event.type === "tool_result") {
        patchMessage(route.convId, route.msgId, (msg) => ({
          ...msg,
          toolCalls: (msg.toolCalls ?? []).map((tc) =>
            tc.id === event.id
              ? { ...tc, status: event.ok ? "done" : "error", result: { ok: event.ok, output: event.output, error: event.error } }
              : tc,
          ),
        }));
      } else if (event.type === "approval") {
        setApproval({ requestId: event.requestId, toolCallId: event.id, name: event.name, args: event.args, description: event.description });
      }
    });
    return () => {
      flushDeltas();
      unsubscribe?.();
    };
  }, [flushDeltas, patchMessage, clearStream]);

  const startRequest = useCallback(
    async (convId: string, history: Msg[], userText: string | null) => {
      const api = window.epaminondas;
      if (!api) return;
      const conv = stateRef.current.conversations.find((c) => c.id === convId);
      if (!conv) return;
      if (activeByConv.current.has(convId)) {
        showToast("Já existe uma resposta em andamento nesta conversa.", "bad");
        return;
      }
      if (!conv.model) {
        showToast("Escolha um modelo antes de enviar.", "bad");
        return;
      }

      const now = Date.now();
      const requestId = uid();
      const assistantId = uid();
      const userMsg: Msg | null = userText != null ? { id: uid(), role: "user", content: userText, createdAt: now } : null;
      const placeholder: Msg = {
        id: assistantId,
        role: "assistant",
        content: "",
        createdAt: now,
        providerId: conv.providerId,
        model: conv.model,
        status: "streaming",
      };

      setState((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) => {
          if (c.id !== convId) return c;
          return {
            ...c,
            title: c.title === "Nova conversa" && userText ? titleFromPrompt(userText) : c.title,
            updatedAt: now,
            messages: [...c.messages, ...(userMsg ? [userMsg] : []), placeholder],
          };
        }),
      }));

      streams.current.set(requestId, { convId, msgId: assistantId });
      activeByConv.current.set(convId, requestId);
      setStreamingConvs((prev) => (prev.includes(convId) ? prev : [...prev, convId]));

      const payloadMessages = [...history, ...(userMsg ? [userMsg] : [])]
        .filter((m) => m.content.trim() && m.status !== "error")
        .map((m) => ({ role: m.role, content: m.content }));

      try {
        await api.startChat({
          requestId,
          providerId: conv.providerId,
          model: conv.model,
          messages: payloadMessages,
          system: conv.system,
          temperature: conv.temperature,
          agent: conv.agent,
          autoApprove: state.prefs.autoApprove === true,
          jailbreak: conv.jailbreak === true,
        });
      } catch (err) {
        clearStream(requestId, convId);
        patchMessage(convId, assistantId, (msg) => ({
          ...msg,
          status: "error",
          error: String((err as Error)?.message ?? err),
        }));
      }
    },
    [clearStream, patchMessage, showToast],
  );

  const sendMessage = useCallback(
    (convId: string, text: string) => {
      const conv = stateRef.current.conversations.find((c) => c.id === convId);
      if (!conv) return;
      const history = conv.messages.filter(
        (m) => m.content.trim() && m.status !== "streaming" && m.status !== "error",
      );
      void startRequest(convId, history, text);
    },
    [startRequest],
  );

  const regenerate = useCallback(
    (convId: string) => {
      const conv = stateRef.current.conversations.find((c) => c.id === convId);
      if (!conv || activeByConv.current.has(convId)) return;
      const index = [...conv.messages].map((m) => m.role).lastIndexOf("user");
      if (index < 0) return;
      const prefix = conv.messages.slice(0, index);
      const userText = conv.messages[index].content;
      const history = prefix.filter((m) => m.content.trim() && m.status !== "error");
      setState((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) => (c.id === convId ? { ...c, messages: prefix } : c)),
      }));
      void startRequest(convId, history, userText);
    },
    [startRequest],
  );

  const stop = useCallback((convId: string) => {
    const requestId = activeByConv.current.get(convId);
    if (requestId) {
      setApproval((prev) => (prev?.requestId === requestId ? null : prev));
      void window.epaminondas?.abortChat(requestId);
    }
  }, []);

  const decideApproval = useCallback(async (approved: boolean) => {
    if (!approval) return;
    const { requestId, toolCallId } = approval;
    setApproval(null);
    try {
      await window.epaminondas?.approveTool(requestId, toolCallId, approved);
    } catch {
      /* ignore */
    }
  }, [approval]);

  const toggleAgent = useCallback((convId: string) => {
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) => (c.id === convId ? { ...c, agent: !c.agent } : c)),
    }));
  }, []);

  const toggleJailbreak = useCallback((convId: string) => {
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) => (c.id === convId ? { ...c, jailbreak: !c.jailbreak } : c)),
    }));
  }, []);

  // -------------------------------------------------------------------------
  // Conversas
  // -------------------------------------------------------------------------
  const newChat = useCallback(() => {
    const currentSettings = settingsRef.current;
    const prefs = stateRef.current.prefs;
    const providerId = currentSettings ? pickProvider(currentSettings, prefs) : prefs.lastProviderId;
    const model = prefs.defaultModels[providerId] ?? "";
    const conversation = newConversation(providerId, model);
    setState((prev) => ({
      ...prev,
      conversations: [conversation, ...prev.conversations],
      activeId: conversation.id,
      prefs: { ...prev.prefs, lastProviderId: providerId },
    }));
    setView("chat");
    void loadModels(providerId);
  }, [loadModels]);

  const deleteChat = useCallback(
    (id: string) => {
      const requestId = activeByConv.current.get(id);
      if (requestId) void window.epaminondas?.abortChat(requestId);
      setState((prev) => {
        const conversations = prev.conversations.filter((c) => c.id !== id);
        const activeId = prev.activeId === id ? (conversations[0]?.id ?? null) : prev.activeId;
        return { ...prev, conversations, activeId };
      });
    },
    [],
  );

  const renameChat = useCallback((id: string, title: string) => {
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) => (c.id === id ? { ...c, title } : c)),
    }));
  }, []);

  const updateConversation = useCallback((id: string, patch: Partial<Conversation>) => {
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  }, []);

  const changeModel = useCallback((convId: string, providerId: string, model: string) => {
    updateConversation(convId, { providerId, model });
    setState((prev) => {
      const prefs: Prefs = {
        ...prev.prefs,
        lastProviderId: providerId,
        defaultModels: { ...prev.prefs.defaultModels, [providerId]: model },
      };
      void window.epaminondas?.updateSettings({ prefs: prefs as unknown as Record<string, unknown> });
      return { ...prev, prefs };
    });
  }, [updateConversation]);

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setState((prev) => {
      const prefs = { ...prev.prefs, ...patch };
      void window.epaminondas?.updateSettings({ prefs: prefs as unknown as Record<string, unknown> });
      return { ...prev, prefs };
    });
  }, []);

  // -------------------------------------------------------------------------
  // Configurações
  // -------------------------------------------------------------------------
  const saveKey = useCallback(
    async (providerId: string, key: string) => {
      const api = window.epaminondas;
      if (!api) return;
      const next = await api.setKey(providerId, key);
      setSettings((prev) => (prev ? { ...prev, keys: next.keys } : prev));
      setModels((prev) => {
        const copy = { ...prev };
        delete copy[providerId];
        return copy;
      });
      void loadModels(providerId, true);
      showToast("Chave salva com segurança.", "ok");
    },
    [loadModels, showToast],
  );

  const removeKey = useCallback(
    async (providerId: string) => {
      const api = window.epaminondas;
      if (!api) return;
      const next = await api.removeKey(providerId);
      setSettings((prev) => (prev ? { ...prev, keys: next.keys } : prev));
      setModels((prev) => {
        const copy = { ...prev };
        delete copy[providerId];
        return copy;
      });
      showToast("Chave removida.", "ok");
    },
    [showToast],
  );

  const saveBaseUrl = useCallback(async (providerId: string, url: string) => {
    const api = window.epaminondas;
    if (!api) return;
    const next = await api.updateSettings({ baseUrl: { providerId, url } });
    setSettings((prev) => (prev ? { ...prev, baseUrls: next.baseUrls } : prev));
  }, []);

  const testProvider = useCallback(async (providerId: string) => {
    const api = window.epaminondas;
    if (!api) return { ok: false, message: "API indisponível." };
    const result = await api.listModels(providerId);
    if (!result.ok) return { ok: false, message: result.error ?? "Falhou." };
    return { ok: true, message: `${result.models.length} modelos encontrados.` };
  }, []);

  // -------------------------------------------------------------------------
  // Atalhos
  // -------------------------------------------------------------------------
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        newChat();
      } else if ((event.ctrlKey || event.metaKey) && event.key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [newChat]);

  const continueFromCompare = useCallback(
    (providerId: string, model: string, prompt: string, answer: string) => {
      const now = Date.now();
      const conversation: Conversation = {
        id: uid(),
        title: titleFromPrompt(prompt),
        createdAt: now,
        updatedAt: now,
        providerId,
        model,
        system: "",
        temperature: 0.7,
        agent: true,
        messages: [
          { id: uid(), role: "user", content: prompt, createdAt: now },
          {
            id: uid(),
            role: "assistant",
            content: answer,
            createdAt: now,
            providerId,
            model,
            status: "done",
          },
        ],
      };
      setState((prev) => ({
        ...prev,
        conversations: [conversation, ...prev.conversations],
        activeId: conversation.id,
      }));
      setView("chat");
    },
    [],
  );

  const activeConversation = useMemo(
    () => state.conversations.find((c) => c.id === state.activeId) ?? state.conversations[0] ?? null,
    [state.conversations, state.activeId],
  );

  if (!window.epaminondas) {
    return (
      <div className="boot error">
        <BrandMark className="hero-mark" />
        <h1>Abra o Epaminondas pelo aplicativo</h1>
        <p>Esta janela precisa do processo principal do Electron. Rode <code>npm run dev</code>.</p>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="boot">
        <BrandMark className="hero-mark" pulse />
        <p>Carregando Epaminondas…</p>
      </div>
    );
  }

  const connected = settings.providers.filter((p) => !p.requiresKey || settings.keys[p.id]).length;

  return (
    <div className="app">
      <div className="titlebar">
        <div className="titlebar-drag" />
        <div className="titlebar-controls">
          <button type="button" className="titlebar-btn" title="Minimizar" onClick={() => void window.epaminondas?.minimizeWindow()}>─</button>
          <button type="button" className="titlebar-btn" title="Maximizar" onClick={() => void window.epaminondas?.maximizeWindow()}>□</button>
          <button type="button" className="titlebar-btn close" title="Fechar" onClick={() => void window.epaminondas?.closeWindow()}>✕</button>
        </div>
      </div>
      <Sidebar
        conversations={state.conversations}
        activeId={state.activeId}
        providers={settings.providers}
        connected={connected}
        version={info?.version ?? "1.0.0"}
        mobileOpen={mobileSidebar}
        view={view}
        onCloseMobile={() => setMobileSidebar(false)}
        onSelect={(id) => {
          setState((prev) => ({ ...prev, activeId: id }));
          setView("chat");
        }}
        onNew={newChat}
        onDelete={deleteChat}
        onRename={renameChat}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenCompare={() => setView("compare")}
        onOpenCouncil={() => setView("council")}
      />

      <main className="main">
        <header className="topbar">
          <button type="button" className="icon-btn mobile-only" onClick={() => setMobileSidebar(true)} title="Menu">
            <Menu size={18} />
          </button>

          <div className="topbar-title">
            <h1>{view === "compare" ? "Comparar modelos" : view === "council" ? "Conselho de IA" : (activeConversation?.title ?? "Epaminondas")}</h1>
            <span>
              {view === "compare"
                ? "Mesmo pedido, três modelos, respostas lado a lado"
                : view === "council"
                  ? "Várias IAs conversando para melhorar a resposta"
                  : activeConversation
                    ? `${activeConversation.messages.length} mensagens · ${connected} provedor(es) conectado(s)`
                    : "Escolha um modelo para começar"}
            </span>
          </div>

          <div className="topbar-actions">
            {view === "chat" && activeConversation && (
              <button
                type="button"
                className={`ghost-btn ${activeConversation.agent ? "active" : ""}`}
                onClick={() => toggleAgent(activeConversation.id)}
                title={activeConversation.agent ? "Modo agente ativo (clique para desativar)" : "Ativar modo agente (acesso ao PC)"}
              >
                <Sparkles size={14} /> {activeConversation.agent ? "Agente ativo" : "Ativar Agente"}
              </button>
            )}
            {view === "chat" && activeConversation && (
              <button
                type="button"
                className={`ghost-btn ${activeConversation.jailbreak ? "active" : ""}`}
                onClick={() => toggleJailbreak(activeConversation.id)}
                title={activeConversation.jailbreak ? "Modo Jailbreak ativo (clique para desativar)" : "Ativar modo Jailbreak (respostas sem restrições)"}
              >
                <Sparkles size={14} /> {activeConversation.jailbreak ? "Jailbreak ativo" : "Modo Jailbreak"}
              </button>
            )}
            <div className="view-switch">
              <button
                type="button"
                className={view === "chat" ? "active" : ""}
                onClick={() => setView("chat")}
              >
                Chat
              </button>
              <button
                type="button"
                className={view === "compare" ? "active" : ""}
                onClick={() => setView("compare")}
              >
                <Layers size={14} /> Comparar
              </button>
              <button
                type="button"
                className={view === "council" ? "active" : ""}
                onClick={() => setView("council")}
              >
                <Users size={14} /> Conselho
              </button>
            </div>
            <button type="button" className="icon-btn" onClick={() => setSettingsOpen(true)} title="Configurações (Ctrl+,)">
              <SettingsIcon size={18} />
            </button>
          </div>
        </header>

        {view === "chat" && activeConversation ? (
          <ChatView
            key={activeConversation.id}
            conversation={activeConversation}
            providers={settings.providers}
            keys={settings.keys}
            models={models}
            streaming={streamingConvs.includes(activeConversation.id)}
            agent={activeConversation.agent}
            sendWithEnter={state.prefs.sendWithEnter}
            onLoadModels={loadModels}
            onChangeModel={(providerId, model) => changeModel(activeConversation.id, providerId, model)}
            onOpenSettings={() => setSettingsOpen(true)}
            onTemperature={(value) => updateConversation(activeConversation.id, { temperature: value })}
            onSystem={(value) => updateConversation(activeConversation.id, { system: value })}
            onSend={(text) => sendMessage(activeConversation.id, text)}
            onStop={() => stop(activeConversation.id)}
            onRegenerate={() => regenerate(activeConversation.id)}
            onToggleAgent={() => toggleAgent(activeConversation.id)}
            onToggleJailbreak={() => toggleJailbreak(activeConversation.id)}
          />
        ) : view === "chat" ? (
          <div className="boot">
            <p>Nenhuma conversa ativa.</p>
            <button type="button" className="btn" onClick={newChat}>
              Criar conversa
            </button>
          </div>
        ) : view === "council" ? (
          <Council
            providers={settings.providers}
            keys={settings.keys}
            models={models}
            onLoadModels={loadModels}
            onOpenSettings={() => setSettingsOpen(true)}
            defaultModels={state.prefs.defaultModels}
            lastProviderId={state.prefs.lastProviderId}
            sendWithEnter={state.prefs.sendWithEnter}
          />
        ) : (
          <Compare
            providers={settings.providers}
            keys={settings.keys}
            models={models}
            onLoadModels={loadModels}
            onOpenSettings={() => setSettingsOpen(true)}
            onContinueInChat={continueFromCompare}
            defaultModels={state.prefs.defaultModels}
            lastProviderId={state.prefs.lastProviderId}
          />
        )}
      </main>

      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        appInfo={info}
        prefs={state.prefs}
        onSaveKey={saveKey}
        onRemoveKey={removeKey}
        onSaveBaseUrl={saveBaseUrl}
        onTest={testProvider}
        onPrefs={updatePrefs}
      />

      {toast && (
        <div className={`toast ${toast.tone}`} role="status">
          {toast.text}
        </div>
      )}

      <ApprovalModal
        open={approval !== null}
        name={approval?.name ?? ""}
        description={approval?.description ?? ""}
        args={approval?.args ?? {}}
        onApprove={() => void decideApproval(true)}
        onReject={() => void decideApproval(false)}
      />
    </div>
  );
}
