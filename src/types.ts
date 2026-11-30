export type MessageRole = "user" | "assistant";
export type MessageStatus = "streaming" | "done" | "error" | "aborted";

export interface Usage {
  input?: number | null;
  output?: number | null;
}

export interface Msg {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: number;
  providerId?: string;
  model?: string;
  status?: MessageStatus;
  error?: string;
  usage?: Usage;
  elapsedMs?: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  providerId: string;
  model: string;
  system: string;
  temperature: number;
  messages: Msg[];
}

export interface Prefs {
  sendWithEnter: boolean;
  sidebarCollapsed: boolean;
  defaultModels: Record<string, string>;
  lastProviderId: string;
}

export interface PersistedState {
  version: 1;
  conversations: Conversation[];
  activeId: string | null;
  prefs: Prefs;
}

export interface ProviderInfo {
  id: string;
  name: string;
  tagline: string;
  requiresKey: boolean;
  keyUrl: string;
  keyHint: string;
  docsUrl: string;
  defaultBaseUrl: string;
  kind: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  meta?: string;
}

export interface ModelsResponse {
  ok: boolean;
  models: ModelInfo[];
  error?: string;
  cached?: boolean;
}

export interface ModelsState {
  loading: boolean;
  items: ModelInfo[];
  error?: string;
  loadedAt?: number;
}

export interface AppInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  configPath: string;
  home: string;
}

export interface PublicSettings {
  keys: Record<string, boolean>;
  baseUrls: Record<string, string>;
  encryptionAvailable: boolean;
  prefs: Record<string, unknown>;
  providers: ProviderInfo[];
}

export interface ChatStartPayload {
  requestId: string;
  providerId: string;
  model: string;
  messages: { role: MessageRole; content: string }[];
  system?: string;
  temperature?: number;
  maxTokens?: number;
}

export type ChatEvent =
  | { requestId: string; type: "queued" }
  | { requestId: string; type: "start"; provider: string; model: string }
  | { requestId: string; type: "delta"; text: string }
  | { requestId: string; type: "finish"; reason: string }
  | { requestId: string; type: "done"; usage?: Usage; elapsedMs?: number }
  | { requestId: string; type: "error"; message: string }
  | { requestId: string; type: "aborted" };

declare global {
  interface Window {
    epaminondas?: {
      getState(): Promise<PublicSettings>;
      setKey(providerId: string, key: string): Promise<PublicSettings>;
      removeKey(providerId: string): Promise<PublicSettings>;
      updateSettings(patch: {
        prefs?: Record<string, unknown>;
        baseUrl?: { providerId: string; url: string };
      }): Promise<PublicSettings>;
      listModels(providerId: string): Promise<ModelsResponse>;
      startChat(payload: ChatStartPayload): Promise<{ started: boolean; requestId: string }>;
      abortChat(requestId: string): Promise<{ aborted: boolean }>;
      onChatEvent(callback: (event: ChatEvent) => void): () => void;
      openExternal(url: string): Promise<boolean>;
      copyText(text: string): Promise<boolean>;
      appInfo(): Promise<AppInfo>;
    };
  }
}
