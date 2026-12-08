import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ChatEvent, ModelsState, ProviderInfo, Usage } from "../types";
import { formatTokens, uid } from "../lib/state";
import { ModelPicker } from "./ModelPicker";
import { Markdown } from "./Markdown";
import { Composer } from "./Composer";
import { Check, Copy, Plus, Send, Stop, Trash, Users, X } from "./Icons";

export type CouncilPhase = "idle" | "answers" | "refine" | "synthesize" | "done";

type AnswerStatus = "idle" | "streaming" | "done" | "error" | "aborted";

export interface CouncilAnswer {
  id: string;
  round: number;
  content: string;
  status: AnswerStatus;
  error?: string;
  usage?: Usage;
  elapsedMs?: number;
  providerId?: string;
  model?: string;
}

export interface CouncilEntry {
  id: string;
  kind: "question" | "answer" | "final";
  content: string;
  status: AnswerStatus;
  providerId?: string;
  model?: string;
  round?: number;
  usage?: Usage;
  elapsedMs?: number;
  error?: string;
}

interface AnswerMeta {
  round: number;
  content: string;
  status: AnswerStatus;
  error?: string;
  usage?: Usage;
  elapsedMs?: number;
  providerId?: string;
  model?: string;
}

interface AskContext {
  role: "user" | "assistant";
  content: string;
}

interface Participant {
  id: string;
  providerId: string;
  model: string;
}

interface Props {
  providers: ProviderInfo[];
  keys: Record<string, boolean>;
  models: Record<string, ModelsState>;
  onLoadModels: (providerId: string, force?: boolean) => void;
  onOpenSettings: () => void;
  defaultModels: Record<string, string>;
  lastProviderId: string;
  sendWithEnter: boolean;
}

const TEMPERATURE = 0.7;
const MAX_COUNCIL_TOKENS = 4096;

export function Council({
  providers,
  keys,
  models,
  onLoadModels,
  onOpenSettings,
  defaultModels,
  lastProviderId,
  sendWithEnter,
}: Props) {
  const [prompt, setPrompt] = useState("");
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [phase, setPhase] = useState<CouncilPhase>("idle");
  const [answers, setAnswers] = useState<CouncilAnswer[]>([]);
  const [finalAnswer, setFinalAnswer] = useState<CouncilAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [temperature, setTemperature] = useState(TEMPERATURE);
  const [system, setSystem] = useState("");

  const answerMetaRef = useRef(new Map<string, AnswerMeta>());
  const answerResolversRef = useRef(new Map<string, { resolve: (a: CouncilAnswer) => void; reject: (e: Error) => void }>());
  const requestToAnswerRef = useRef(new Map<string, string>());
  const abortRef = useRef<AbortController | null>(null);
  const currentRequestRef = useRef<string>("");
  const runningRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);

  // -------------------------------------------------------------------------
  // Streaming: conecta o chat do Electron aos "answers" do conselho.
  // -------------------------------------------------------------------------
  useEffect(() => {
    const api = window.epaminondas;
    if (!api) return;
    const unsubscribe = api.onChatEvent((event: ChatEvent) => {
      const answerId = requestToAnswerRef.current.get(event.requestId);
      if (!answerId) return;

      if (event.type === "delta") {
        const meta = answerMetaRef.current.get(answerId);
        if (!meta) return;
        const content = meta.content + event.text;
        answerMetaRef.current.set(answerId, { ...meta, content, status: "streaming" });
        setAnswers((prev) => prev.map((a) => (a.id === answerId ? { ...a, content, status: "streaming" } : a)));
        return;
      }

      if (event.type === "done") {
        const meta = answerMetaRef.current.get(answerId);
        if (!meta) return;
        const doneMeta: AnswerMeta = { ...meta, status: "done", usage: event.usage, elapsedMs: event.elapsedMs };
        answerMetaRef.current.set(answerId, doneMeta);
        answerResolversRef.current.get(answerId)?.resolve({
          id: answerId,
          round: doneMeta.round,
          content: doneMeta.content,
          status: "done",
          error: doneMeta.error,
          usage: doneMeta.usage,
          elapsedMs: doneMeta.elapsedMs,
          providerId: doneMeta.providerId,
          model: doneMeta.model,
        });
        answerResolversRef.current.delete(answerId);
        requestToAnswerRef.current.delete(event.requestId);
        return;
      }

      if (event.type === "error") {
        const meta = answerMetaRef.current.get(answerId);
        if (!meta) return;
        answerMetaRef.current.set(answerId, { ...meta, status: "error", error: event.message });
        answerResolversRef.current.get(answerId)?.reject(new Error(event.message));
        answerResolversRef.current.delete(answerId);
        requestToAnswerRef.current.delete(event.requestId);
        return;
      }

      if (event.type === "aborted") {
        const meta = answerMetaRef.current.get(answerId);
        if (!meta) return;
        answerMetaRef.current.set(answerId, { ...meta, status: "aborted" });
        answerResolversRef.current.get(answerId)?.resolve({
          id: answerId,
          round: meta.round,
          content: meta.content,
          status: "aborted",
          error: meta.error,
          usage: meta.usage,
          elapsedMs: meta.elapsedMs,
          providerId: meta.providerId,
          model: meta.model,
        });
        answerResolversRef.current.delete(answerId);
        requestToAnswerRef.current.delete(event.requestId);
      }
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    const el = resultsRef.current;
    if (!el) return;
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [answers, finalAnswer, phase]);

  const handleResultsScroll = useCallback(() => {
    const el = resultsRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 90;
  }, []);

  const handleResultsKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    const el = resultsRef.current;
    if (!el) return;
    const scrollByAmt = el.clientHeight * 0.8;
    if (e.key === "ArrowDown" || e.key === "PageDown") {
      e.preventDefault();
      el.scrollBy({ top: scrollByAmt, behavior: "smooth" });
      return;
    }
    if (e.key === "ArrowUp" || e.key === "PageUp") {
      e.preventDefault();
      el.scrollBy({ top: -scrollByAmt, behavior: "smooth" });
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      el.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (e.key === "End") {
      e.preventDefault();
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      return;
    }
  }, []);

  useEffect(() => {
    if (phase === "answers" || phase === "refine" || phase === "synthesize" || phase === "done") {
      stickToBottomRef.current = true;
    }
  }, [phase]);

  const history = useMemo<CouncilEntry[]>(() => {
    const entries: CouncilEntry[] = [];
    const q = prompt.trim();
    if (q) entries.push({ id: "q", kind: "question", content: q, status: "done" });
    for (const a of answers) {
      if (a.round !== 1 && a.round !== 2) continue;
      entries.push({
        id: a.id,
        kind: "answer",
        content: a.content,
        status: a.status,
        providerId: a.providerId,
        model: a.model,
        round: a.round,
        usage: a.usage,
        elapsedMs: a.elapsedMs,
        error: a.error,
      });
    }
    if (finalAnswer) {
      entries.push({
        id: finalAnswer.id,
        kind: "final",
        content: finalAnswer.content,
        status: finalAnswer.status,
        providerId: finalAnswer.providerId,
        model: finalAnswer.model,
        round: finalAnswer.round,
        usage: finalAnswer.usage,
        elapsedMs: finalAnswer.elapsedMs,
        error: finalAnswer.error,
      });
    }
    return entries;
  }, [answers, finalAnswer, prompt]);

  // -------------------------------------------------------------------------
  // Chamada única para o conselho.
  // -------------------------------------------------------------------------
  const ask = useCallback(
    async (
      providerId: string,
      model: string,
      messages: AskContext[],
      systemPrompt: string,
      temperatureValue: number,
      round: number,
    ): Promise<CouncilAnswer> => {
      const api = window.epaminondas;
      const fallbackId = uid();
      if (!api) {
        return { id: fallbackId, round, content: "", status: "error", error: "API indisponível." };
      }
      if (!model) {
        return { id: fallbackId, round, content: "", status: "error", error: "Escolha um modelo antes de responder." };
      }
      const requestId = uid();
      const answerId = uid();
      const meta: AnswerMeta = { round, content: "", status: "streaming", providerId, model };
      answerMetaRef.current.set(answerId, meta);
      const promise = new Promise<CouncilAnswer>((resolve, reject) => {
        answerResolversRef.current.set(answerId, { resolve, reject });
      });
      requestToAnswerRef.current.set(requestId, answerId);
      const controller = new AbortController();
      abortRef.current = controller;
      currentRequestRef.current = requestId;

      const baseAnswer: CouncilAnswer = { id: answerId, round, content: "", status: "streaming", providerId, model };
      setAnswers((prev) => [...prev.filter((a) => a.id !== answerId), baseAnswer]);

      const run = (async (): Promise<CouncilAnswer> => {
        try {
          await api.startChat({
            requestId,
            providerId,
            model,
            messages: messages.map((m) => ({ role: m.role, content: m.content })),
            system: systemPrompt,
            temperature: temperatureValue,
            maxTokens: MAX_COUNCIL_TOKENS,
            agent: false,
          });
          return await promise;
        } catch (err) {
          const message = String((err as Error)?.message ?? err);
          return { id: answerId, round, content: "", status: "error", error: message, providerId, model };
        } finally {
          if (requestToAnswerRef.current.get(requestId) === answerId) {
            requestToAnswerRef.current.delete(requestId);
          }
        }
      })();
      void run;
      return run;
    },
    [],
  );

  // -------------------------------------------------------------------------
  // Conselho: rodada 1 (respostas), rodada 2 (refinamento) e rodada 3 (síntese).
  // -------------------------------------------------------------------------
  const stopCouncil = useCallback(() => {
    stopRequestedRef.current = true;
    void window.epaminondas?.abortChat(currentRequestRef.current);
  }, []);

  const runCouncil = useCallback(async () => {
    const text = prompt.trim();
    const active = participants.filter((p) => p.model);
    if (runningRef.current) return;
    if (active.length === 0) {
      setError("Adicione pelo menos uma IA com modelo escolhido antes de iniciar o conselho.");
      return;
    }
    if (!text) {
      setError("Escreva o pedido que as IAs devem discutir.");
      return;
    }

    runningRef.current = true;
    stopRequestedRef.current = false;
    stickToBottomRef.current = true;
    setBusy(true);
    setError(null);
    setPhase("answers");
    setFinalAnswer(null);
    setAnswers([]);

    const round1: CouncilAnswer[] = [];
    try {
      for (const p of active) {
        const answer = await ask(p.providerId, p.model, [{ role: "user", content: text }], system, TEMPERATURE, 1);
        if (answer.status === "aborted") {
          setPhase("idle");
          return;
        }
        if (answer.status === "error") {
          setError(`Falha em ${p.providerId}: ${answer.error ?? "erro desconhecido"}`);
          setPhase("idle");
          return;
        }
        round1.push(answer);
      }

      if (stopRequestedRef.current) {
        setPhase("idle");
        return;
      }

      setPhase("refine");
      const refined: CouncilAnswer[] = [];
      for (const p of active) {
        const context: AskContext[] = [
          { role: "user", content: `Conselho de especialistas. Pergunta: ${text}` },
          ...round1.map(
            (a) =>
              ({
                role: "assistant" as const,
                content: `[${a.providerId ?? "?"}/${a.model ?? "?"}] ${a.content}`,
              }) as AskContext,
          ),
          {
            role: "user",
            content:
              "Produza a versão final refinada da sua melhor resposta para a pergunta, incorporando o ponto de vista dos colegas se fizer sentido. Responda somente a versão final refinada.",
          },
        ];
        const answer = await ask(p.providerId, p.model, context, system, TEMPERATURE, 2);
        if (answer.status === "aborted") {
          setPhase("idle");
          return;
        }
        if (answer.status === "error") {
          setError(`Falha no refinamento de ${p.providerId}: ${answer.error ?? "erro desconhecido"}`);
          setPhase("idle");
          return;
        }
        refined.push(answer);
      }

      if (stopRequestedRef.current) {
        setPhase("idle");
        return;
      }

      setPhase("synthesize");
      const synthesizer = active[0];
      const synthContext: AskContext[] = [
        { role: "user", content: `Conselho final. Pergunta: ${text}` },
        ...refined.map(
          (a) =>
            ({
              role: "assistant" as const,
              content: `[${a.providerId ?? "?"}/${a.model ?? "?"}] ${a.content}`,
            }) as AskContext,
        ),
        {
          role: "user",
          content: "Produza a resposta final consolidada para a pergunta, incorporando as melhores contribuições do conselho. Responda somente a resposta final.",
        },
      ];
      const finalResult = await ask(synthesizer.providerId, synthesizer.model, synthContext, system, TEMPERATURE, 3);
      if (finalResult.status === "aborted") {
        setPhase("idle");
        return;
      }
      if (finalResult.status === "error") {
        setError(`Falha na síntese: ${finalResult.error ?? "erro desconhecido"}`);
        setPhase("idle");
        return;
      }

      setFinalAnswer(finalResult);
      setPhase("done");
    } catch (err) {
      setError(String((err as Error)?.message ?? err));
      setPhase("idle");
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  }, [ask, participants, prompt, system]);

  useEffect(() => {
    runningRef.current = busy;
  }, [busy]);

  // -------------------------------------------------------------------------
  // UI.
  // -------------------------------------------------------------------------
  const addParticipant = () => {
    if (participants.length >= 4) return;
    setParticipants((prev) => [...prev, { id: uid(), providerId: lastProviderId, model: defaultModels[lastProviderId] ?? "" }]);
  };

  const removeParticipant = (id: string) => {
    setParticipants((prev) => prev.filter((p) => p.id !== id));
  };

  const setParticipantModel = (id: string, providerId: string, model: string) => {
    setParticipants((prev) => prev.map((p) => (p.id === id ? { ...p, providerId, model } : p)));
  };

  const submit = () => {
    if (busy) return;
    void runCouncil();
  };

  const busyPhaseLabel =
    phase === "answers"
      ? "As IAs estão respondendo…"
      : phase === "refine"
        ? "As IAs estão refinando as respostas…"
        : phase === "synthesize"
          ? "Sintetizando a melhor resposta…"
          : "Conselho concluído";

  const synthesizer = participants[0];

  return (
    <div className="council">
      <header className="council-head">
        <div>
          <h2>
            <Users size={20} /> Conselho de IA
          </h2>
          <p>Deixe IAs responderem, criticarem e refinar as respostas antes da síntese final.</p>
        </div>
        <div className="compare-actions">
          {busy ? (
            <button type="button" className="btn ghost" onClick={stopCouncil}>
              <Stop size={15} /> Parar
            </button>
          ) : phase === "done" ? (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setPhase("idle");
                setAnswers([]);
                setFinalAnswer(null);
                setError(null);
              }}
            >
              <Trash size={15} /> Limpar
            </button>
          ) : (
            <button type="button" className="btn ghost" onClick={() => void runCouncil()} disabled={busy}>
              <Send size={15} /> Iniciar conselho
            </button>
          )}
        </div>
      </header>

      <div className="council-body">
        <div className="council-results" ref={resultsRef} onScroll={handleResultsScroll} tabIndex={0} onKeyDown={handleResultsKeyDown}>
          {(phase !== "idle" || history.length > 0) ? (
            <div className="messages">
              {phase !== "idle" && (
                <div className="council-phase">
                  <span className="council-phase-dot" />
                  {busyPhaseLabel}
                </div>
              )}

              {history.map((h) => {
                if (h.kind === "question") {
                  return (
                    <section key={h.id} className="lane">
                      <div className="lane-head">
                        <span className="provider-dot" data-provider="" />
                        <strong>Pergunta</strong>
                        <span className="lane-stat">pedido do conselho</span>
                      </div>
                      <div className="lane-body">
                        {h.content ? <Markdown content={h.content} /> : null}
                      </div>
                    </section>
                  );
                }

                if (h.kind === "final") {
                  return (
                    <section key={h.id} className="lane council-final">
                      <div className="lane-head">
                        <span className="provider-dot" data-provider={h.providerId ?? ""} />
                        <strong>Síntese final</strong>
                        <span className="model-chip" title={h.model}>
                          {h.providerId ?? "?"}/{h.model ?? "?"}
                        </span>
                        {h.status === "done" && h.elapsedMs != null && (
                          <span className="lane-stat">{(h.elapsedMs / 1000).toFixed(1)}s</span>
                        )}
                        {h.status === "done" && formatTokens(h.usage?.output) && (
                          <span className="lane-stat">{formatTokens(h.usage?.output)} tok</span>
                        )}
                      </div>
                      <div className="lane-body">
                        {h.content ? <Markdown content={h.content} /> : h.status === "streaming" ? <div className="thinking">…</div> : null}
                      </div>
                    </section>
                  );
                }

                const roundLabel = h.round === 1 ? "Resposta" : "Resposta refinada";
                return (
                  <section key={h.id} className="lane">
                    <div className="lane-head">
                      <span className="provider-dot" data-provider={h.providerId ?? ""} />
                      <strong>{roundLabel}</strong>
                      <span className="model-chip" title={h.model}>
                        {h.providerId ?? "?"}/{h.model ?? "?"}
                      </span>
                      <span className="lane-stat">rodada {h.round}</span>
                      {h.status === "done" && h.elapsedMs != null && <span className="lane-stat">{(h.elapsedMs / 1000).toFixed(1)}s</span>}
                      {h.status === "done" && formatTokens(h.usage?.output) && <span className="lane-stat">{formatTokens(h.usage?.output)} tok</span>}
                      <div className="lane-tools">
                        {h.content && (
                          <button
                            type="button"
                            className="icon-btn tiny"
                            title="Copiar"
                            onClick={async () => {
                              await window.epaminondas?.copyText(h.content);
                              setCopiedId(h.id);
                              window.setTimeout(() => setCopiedId(null), 1500);
                            }}
                          >
                            {copiedId === h.id ? <Check size={14} /> : <Copy size={14} />}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="lane-body">
                      {h.content ? <Markdown content={h.content} /> : h.status === "streaming" ? <div className="thinking">…</div> : null}
                      {h.error && <div className="msg-error">{h.error}</div>}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="council-empty">
              <Users size={34} />
              <h3>Conselho de IA</h3>
              <p>Conteúdo de várias inteligências artificiais, em conversa entre si, para chegar a uma resposta melhor.</p>
              <p className="council-empty-sub">Configure as IAs participantes e envie o pedido do conselho.</p>
            </div>
          )}
          {error && phase === "idle" && <div className="msg-error council-error">{error}</div>}
        </div>

        <div className="council-composer">
          <div className="composer-wrap">
            <Composer
              value={prompt}
              onChange={setPrompt}
              onSubmit={submit}
              onStop={stopCouncil}
              streaming={busy}
              placeholder="Pergunte ao conselho de IAs…"
              sendWithEnter={sendWithEnter}
              temperature={temperature}
              onTemperature={setTemperature}
              system={system}
              onSystem={setSystem}
              modelSlot={
                synthesizer ? (
                  <ModelPicker
                    compact
                    providerId={synthesizer.providerId}
                    model={synthesizer.model}
                    providers={providers}
                    keys={keys}
                    models={models}
                    onLoadModels={onLoadModels}
                    onChange={() => undefined}
                    onOpenSettings={onOpenSettings}
                    disabled={busy}
                  />
                ) : (
                  <span />
                )
              }
            />
          </div>
        </div>
      </div>

      <div className="council-participants">
        <div className="council-participants-head">
          <h3>Participantes</h3>
          <button type="button" className="btn small" onClick={addParticipant} disabled={busy || participants.length >= 4}>
            <Plus size={14} /> Adicionar IA
          </button>
        </div>
        <div className="council-participant-list">
          {participants.length === 0 && (
            <p className="council-hint">Nenhum participante ainda. Adicione as IAs que vão conversar entre si (1 a 4 no máximo).</p>
          )}
          {participants.map((p, index) => (
            <div key={p.id} className="council-participant">
              <span className="council-participant-label">IA {index + 1}</span>
              <ModelPicker
                compact
                providerId={p.providerId}
                model={p.model}
                providers={providers}
                keys={keys}
                models={models}
                onLoadModels={onLoadModels}
                onChange={(providerId, model) => setParticipantModel(p.id, providerId, model)}
                onOpenSettings={onOpenSettings}
                disabled={busy}
              />
              {participants.length > 1 && (
                <button type="button" className="icon-btn tiny danger" title="Remover participante" onClick={() => removeParticipant(p.id)}>
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
        <p className="council-hint">A IA do primeiro participante sintetiza a resposta final a partir das respostas e refinamentos dos demais.</p>
      </div>
    </div>
  );
}
