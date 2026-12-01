import type { Conversation, Msg, PersistedState, Prefs } from "../types";

const STORAGE_KEY = "epaminondas.state.v1";

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const DEFAULT_PREFS: Prefs = {
  sendWithEnter: true,
  sidebarCollapsed: false,
  defaultModels: {},
  lastProviderId: "openrouter",
  autoApprove: false,
};

export function emptyState(): PersistedState {
  return { version: 1, conversations: [], activeId: null, prefs: { ...DEFAULT_PREFS } };
}

export function newConversation(providerId: string, model: string): Conversation {
  const now = Date.now();
  return {
    id: uid(),
    title: "Nova conversa",
    createdAt: now,
    updatedAt: now,
    providerId,
    model,
    system: "",
    temperature: 0.7,
    agent: true,
    messages: [],
  };
}

function sanitizeMessage(raw: unknown): Msg | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Partial<Msg>;
  if (m.role !== "user" && m.role !== "assistant" && m.role !== "tool") return null;
  const content = typeof m.content === "string" ? m.content : "";
  return {
    id: typeof m.id === "string" ? m.id : uid(),
    role: m.role,
    content,
    createdAt: typeof m.createdAt === "number" ? m.createdAt : Date.now(),
    providerId: typeof m.providerId === "string" ? m.providerId : undefined,
    model: typeof m.model === "string" ? m.model : undefined,
    status: m.status === "streaming" ? "aborted" : m.status,
    error: typeof m.error === "string" ? m.error : undefined,
    usage: m.usage,
    elapsedMs: typeof m.elapsedMs === "number" ? m.elapsedMs : undefined,
    toolCalls: Array.isArray(m.toolCalls) ? (m.toolCalls as Msg["toolCalls"]) : undefined,
    toolCallId: typeof m.toolCallId === "string" ? m.toolCallId : undefined,
    toolName: typeof m.toolName === "string" ? m.toolName : undefined,
  };
}

function sanitizeConversation(raw: unknown): Conversation | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Partial<Conversation>;
  if (typeof c.id !== "string") return null;
  const messages = Array.isArray(c.messages)
    ? c.messages.map(sanitizeMessage).filter((m): m is Msg => Boolean(m))
    : [];
  const now = Date.now();
  return {
    id: c.id,
    title: typeof c.title === "string" && c.title.trim() ? c.title : "Conversa",
    createdAt: typeof c.createdAt === "number" ? c.createdAt : now,
    updatedAt: typeof c.updatedAt === "number" ? c.updatedAt : now,
    providerId: typeof c.providerId === "string" ? c.providerId : "openrouter",
    model: typeof c.model === "string" ? c.model : "",
    system: typeof c.system === "string" ? c.system : "",
    temperature: typeof c.temperature === "number" ? c.temperature : 0.7,
    agent: c.agent === true,
    messages,
  };
}

export function loadState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const conversations = Array.isArray(parsed.conversations)
      ? parsed.conversations.map(sanitizeConversation).filter((c): c is Conversation => Boolean(c))
      : [];
    const activeId = conversations.some((c) => c.id === parsed.activeId) ? (parsed.activeId as string) : (conversations[0]?.id ?? null);
    return {
      version: 1,
      conversations,
      activeId,
      prefs: { ...DEFAULT_PREFS, ...(parsed.prefs || {}) },
    };
  } catch {
    return emptyState();
  }
}

export function saveState(state: PersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn("Não consegui salvar o histórico local:", err);
  }
}

export function titleFromPrompt(prompt: string): string {
  const clean = prompt.replace(/\s+/g, " ").trim();
  if (!clean) return "Nova conversa";
  return clean.length > 52 ? `${clean.slice(0, 52).trimEnd()}…` : clean;
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export function formatRelativeGroup(ts: number): string {
  const now = new Date();
  const date = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  if (ts >= startOfToday) return "Hoje";
  if (ts >= startOfToday - day) return "Ontem";
  if (ts >= startOfToday - 7 * day) return "Últimos 7 dias";
  if (ts >= startOfToday - 30 * day) return "Últimos 30 dias";
  return date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
}

export function formatTokens(n?: number | null): string | null {
  if (typeof n !== "number" || Number.isNaN(n)) return null;
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export function providerLabel(providers: { id: string; name: string }[], id: string): string {
  return providers.find((p) => p.id === id)?.name ?? id;
}
