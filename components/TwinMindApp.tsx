"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildChatMessagesForApi,
  buildSuggestionContext,
  buildTranscriptForPrompt,
  DEFAULT_SETTINGS,
  type AppSettings,
  STORAGE_KEY,
} from "@/lib/default-settings";
import { newId } from "@/lib/ids";
import {
  fetchSuggestions,
  streamChatCompletion,
  transcribeChunk,
} from "@/lib/client-api";
import type {
  ChatMessage,
  SuggestionBatch,
  SuggestionItem,
  SuggestionKind,
  TranscriptChunk,
} from "@/lib/types";

const KIND_LABEL: Record<SuggestionKind, string> = {
  question: "Question",
  talking_point: "Talking point",
  answer: "Answer",
  fact_check: "Fact-check",
  clarify: "Clarify",
};

function loadSettings(): AppSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  for (const t of candidates) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return undefined;
}

export function TwinMindApp() {
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    settingsRef.current = loadSettings();
  }, []);

  useEffect(() => {
    const onFocus = () => {
      settingsRef.current = loadSettings();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const [micStatus, setMicStatus] = useState<"idle" | "recording">("idle");
  const [transcriptChunks, setTranscriptChunks] = useState<TranscriptChunk[]>(
    [],
  );
  const transcriptRef = useRef<TranscriptChunk[]>([]);

  const [batches, setBatches] = useState<SuggestionBatch[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const chatRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    chatRef.current = chatMessages;
  }, [chatMessages]);

  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  /** Audio → transcript → suggestions pipeline (excludes chat streaming). */
  const [pipeline, setPipeline] = useState<
    "transcribing" | "suggesting" | null
  >(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [countdown, setCountdown] = useState(30);
  const [chatInput, setChatInput] = useState("");

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const pipelineRef = useRef(Promise.resolve());
  const transientErrorTimerRef = useRef<number | null>(null);

  const nextRefreshAtRef = useRef<number | null>(null);
  const bumpSchedule = useCallback(() => {
    nextRefreshAtRef.current = Date.now() + 30_000;
  }, []);

  useEffect(() => {
    if (micStatus !== "recording") return;
    const id = window.setInterval(() => {
      const t = nextRefreshAtRef.current;
      if (!t) return;
      const left = Math.max(0, Math.ceil((t - Date.now()) / 1000));
      setCountdown(left);
    }, 250);
    return () => window.clearInterval(id);
  }, [micStatus]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ block: "end" });
  }, [transcriptChunks]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: "end" });
  }, [chatMessages]);

  useEffect(() => {
    return () => {
      if (transientErrorTimerRef.current) {
        window.clearTimeout(transientErrorTimerRef.current);
      }
    };
  }, []);

  const setTransientError = useCallback((message: string, ms = 5500) => {
    setWarning(message);
    if (transientErrorTimerRef.current) {
      window.clearTimeout(transientErrorTimerRef.current);
    }
    transientErrorTimerRef.current = window.setTimeout(() => {
      setWarning((current) => (current === message ? null : current));
      transientErrorTimerRef.current = null;
    }, ms);
  }, []);

  const enqueue = useCallback((fn: () => Promise<void>) => {
    pipelineRef.current = pipelineRef.current
      .then(fn)
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : "Unexpected error");
      });
    return pipelineRef.current;
  }, []);

  const pushTranscript = useCallback((text: string) => {
    if (!text.trim()) return transcriptRef.current;
    const chunk: TranscriptChunk = {
      id: newId(),
      text: text.trim(),
      createdAt: new Date().toISOString(),
    };
    transcriptRef.current = [...transcriptRef.current, chunk];
    setTranscriptChunks(transcriptRef.current);
    return transcriptRef.current;
  }, []);

  const runSuggestions = useCallback(async (chunks: TranscriptChunk[]) => {
    const s = settingsRef.current;
    if (!s.groqApiKey) {
      setError("Add your Groq API key in Settings.");
      return;
    }
    const { prioritySnippet, recentWindow } = buildSuggestionContext(
      chunks,
      s.liveContextChars,
    );
    const maxTok =
      typeof s.maxSuggestionTokens === "number"
        ? s.maxSuggestionTokens
        : DEFAULT_SETTINGS.maxSuggestionTokens;
    const items = await fetchSuggestions(s.groqApiKey, {
      systemPrompt: s.liveSuggestionPrompt,
      recentTranscript: recentWindow,
      prioritySnippet,
      temperature: s.suggestionTemperature,
      max_tokens: maxTok,
    });
    const batch: SuggestionBatch = {
      id: newId(),
      createdAt: new Date().toISOString(),
      suggestions: items,
    };
    setBatches((prev) => [batch, ...prev]);
  }, []);

  const processBlob = useCallback(
    async (blob: Blob) => {
      const s = settingsRef.current;
      if (!s.groqApiKey) {
        setError("Add your Groq API key in Settings.");
        return;
      }
      setPipeline("transcribing");
      try {
        let chunks = transcriptRef.current;
        try {
          const text = await transcribeChunk(s.groqApiKey, blob);
          chunks = pushTranscript(text);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (msg === "TRANSCRIBE_MEDIA_INVALID") {
            setTransientError(
              "One audio chunk could not be transcribed (container issue). Continuing with existing transcript.",
            );
            chunks = transcriptRef.current;
          } else {
            throw e;
          }
        }
        setPipeline("suggesting");
        await runSuggestions(chunks);
      } finally {
        setPipeline(null);
      }
    },
    [pushTranscript, runSuggestions, setTransientError],
  );

  const startMic = useCallback(async () => {
    setError(null);
    const s = settingsRef.current;
    if (!s.groqApiKey.trim()) {
      setError("Paste your Groq API key in Settings first.");
      return;
    }
    if (typeof navigator === "undefined") {
      setError("Microphone is only available in a browser runtime.");
      return;
    }
    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setError(
        "Microphone API unavailable. Use a modern browser over HTTPS (or localhost) and allow mic permission.",
      );
      return;
    }
    if (!window.isSecureContext) {
      setError(
        "Microphone access requires a secure context (HTTPS or localhost).",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = pickMime();
      const mr = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      const activeMime = mime || mr.mimeType || "";
      const acceptable =
        /audio\/(webm|ogg)/i.test(activeMime) || activeMime.length === 0;
      if (!acceptable) {
        stream.getTracks().forEach((t) => t.stop());
        setError(
          `Unsupported recording MIME for Groq Whisper chunks: ${activeMime}. Use a browser that supports audio/webm or audio/ogg recording.`,
        );
        return;
      }
      mr.ondataavailable = (e) => {
        if (e.data.size === 0) return;
        void enqueue(async () => {
          await processBlob(e.data);
          bumpSchedule();
          setCountdown(30);
        });
      };
      mr.start(30_000);
      recorderRef.current = mr;
      setMicStatus("recording");
      bumpSchedule();
      setCountdown(30);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not access microphone");
    }
  }, [bumpSchedule, enqueue, processBlob]);

  const stopMic = useCallback(() => {
    const mr = recorderRef.current;
    const stream = streamRef.current;
    recorderRef.current = null;
    streamRef.current = null;
    if (mr && mr.state !== "inactive") {
      mr.stop();
    }
    stream?.getTracks().forEach((t) => t.stop());
    setMicStatus("idle");
    nextRefreshAtRef.current = null;
  }, []);

  const manualReload = useCallback(() => {
    setError(null);
    void enqueue(async () => {
      const mr = recorderRef.current;
      if (mr && mr.state === "recording") {
        const mic = mr;
        const blob = await new Promise<Blob>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            mic.removeEventListener("dataavailable", onData);
            reject(new Error("Timed out waiting for audio flush"));
          }, 8000);
          function onData(e: BlobEvent) {
            window.clearTimeout(timer);
            mic.removeEventListener("dataavailable", onData);
            resolve(e.data);
          }
          mic.addEventListener("dataavailable", onData);
          mic.requestData();
        }).catch(() => null);
        if (blob && blob.size > 0) {
          try {
            await processBlob(blob);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (/could not process file|valid media file/i.test(msg)) {
              setTransientError(
                "Latest partial audio flush could not be transcribed; showing refreshed suggestions from existing transcript.",
              );
              setPipeline("suggesting");
              try {
                await runSuggestions(transcriptRef.current);
              } finally {
                setPipeline(null);
              }
            } else {
              throw e;
            }
          }
        } else {
          setPipeline("suggesting");
          try {
            await runSuggestions(transcriptRef.current);
          } finally {
            setPipeline(null);
          }
        }
      } else {
        setPipeline("suggesting");
        try {
          await runSuggestions(transcriptRef.current);
        } finally {
          setPipeline(null);
        }
      }
      bumpSchedule();
      setCountdown(30);
    });
  }, [bumpSchedule, enqueue, processBlob, runSuggestions, setTransientError]);

  const onSuggestionClick = useCallback(
    async (s: SuggestionItem) => {
      const apiKey = settingsRef.current.groqApiKey;
      if (!apiKey) {
        setError("Add your Groq API key in Settings.");
        return;
      }
      setError(null);
      const userContent = `Suggestion:\nTitle: ${s.title}\nPreview: ${s.preview}\nTranscript anchor: ${s.anchor}`;
      const userMsg: ChatMessage = {
        id: newId(),
        role: "user",
        content: userContent,
        createdAt: new Date().toISOString(),
      };
      const assistantId = newId();
      const assistantMsg: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        createdAt: new Date().toISOString(),
      };
      const prior = chatRef.current;
      setChatMessages([...prior, userMsg, assistantMsg]);

      const sset = settingsRef.current;
      const fullTranscript = buildTranscriptForPrompt(
        transcriptRef.current,
        sset.detailContextChars,
      );
      const messages = buildChatMessagesForApi({
        systemPrompt: sset.detailedAnswerPrompt,
        fullTranscript,
        chatHistory: prior,
        userContent,
      });

      let acc = "";
      setChatBusy(true);
      try {
        await streamChatCompletion(
          apiKey,
          {
            messages,
            temperature: sset.chatTemperature,
            max_tokens: sset.maxChatReplyTokens,
          },
          (d) => {
            acc += d;
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: acc } : m,
              ),
            );
          },
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Chat failed");
      } finally {
        setChatBusy(false);
      }
    },
    [],
  );

  const sendChat = useCallback(async () => {
    const text = chatInput.trim();
    if (!text) return;
    const apiKey = settingsRef.current.groqApiKey;
    if (!apiKey) {
      setError("Add your Groq API key in Settings.");
      return;
    }
    setChatInput("");
    setError(null);
    const userMsg: ChatMessage = {
      id: newId(),
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    const assistantId = newId();
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
    };
    const prior = chatRef.current;
    setChatMessages([...prior, userMsg, assistantMsg]);

    const sset = settingsRef.current;
    const fullTranscript = buildTranscriptForPrompt(
      transcriptRef.current,
      sset.chatContextChars,
    );
    const messages = buildChatMessagesForApi({
      systemPrompt: sset.chatPrompt,
      fullTranscript,
      chatHistory: prior,
      userContent: text,
    });

    let acc = "";
    setChatBusy(true);
    try {
      await streamChatCompletion(
        apiKey,
        {
          messages,
          temperature: sset.chatTemperature,
          max_tokens: sset.maxChatReplyTokens,
        },
        (d) => {
          acc += d;
          setChatMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: acc } : m)),
          );
        },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Chat failed");
    } finally {
      setChatBusy(false);
    }
  }, [chatInput]);

  const exportSession = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      transcript: transcriptRef.current.map((c) => ({
        at: c.createdAt,
        text: c.text,
      })),
      suggestionBatches: batches.map((b) => ({
        at: b.createdAt,
        suggestions: b.suggestions,
      })),
      chat: chatMessages.map((m) => ({
        at: m.createdAt,
        role: m.role,
        content: m.content,
        sourceSuggestionId: m.sourceSuggestionId,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `twinmind-session-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [batches, chatMessages]);

  const headerRight =
    "3-column layout · Transcript · Live Suggestions · Chat";

  const pipelineBusy = pipeline !== null;
  const uiLocked = pipelineBusy || chatBusy;

  return (
    <div className="min-h-screen flex flex-col">
      <header
        className="border-b shrink-0 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: "var(--border)", background: "var(--panel)" }}
      >
        <div>
          <div className="text-sm font-semibold tracking-tight">
            TwinMind - Live Suggestions Web App
          </div>
          <div className="text-xs mt-0.5" style={{ color: "var(--muted)" }}>
            {headerRight}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportSession}
            className="text-xs px-3 py-1.5 rounded-md border"
            style={{ borderColor: "var(--border)" }}
          >
            Export session
          </button>
          <Link
            href="/settings"
            className="text-xs px-3 py-1.5 rounded-md border"
            style={{
              borderColor: "var(--border)",
              background: "var(--accent-dim)",
            }}
          >
            Settings
          </Link>
        </div>
      </header>

      {error && (
        <div
          className="mx-4 mt-3 text-sm px-3 py-2 rounded-md border border-red-900/60 bg-red-950/40 text-red-100"
          role="alert"
        >
          {error}
        </div>
      )}
      {warning && (
        <div
          className="mx-4 mt-2 text-sm px-3 py-2 rounded-md border border-amber-700/60 bg-amber-950/35 text-amber-100"
          role="status"
        >
          {warning}
        </div>
      )}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-3 min-h-0 divide-y lg:divide-y-0 lg:divide-x" style={{ borderColor: "var(--border)" }}>
        <section
          className="flex flex-col min-h-[320px] lg:min-h-0"
          style={{ borderColor: "var(--border)" }}
        >
          <div
            className="px-3 py-2 flex items-center justify-between border-b text-xs"
            style={{ borderColor: "var(--border)" }}
          >
            <span className="font-medium">1. MIC &amp; TRANSCRIPT</span>
            <span
              className="px-2 py-0.5 rounded-full border"
              style={{
                borderColor: "var(--border)",
                color:
                  pipeline === "transcribing"
                    ? "#fbbf24"
                    : "var(--muted)",
              }}
            >
              {pipeline === "transcribing"
                ? "TRANSCRIBING"
                : micStatus === "recording"
                  ? "RECORDING"
                  : "IDLE"}
            </span>
          </div>
          <div className="p-3 space-y-3 flex-1 flex flex-col min-h-0">
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label={micStatus === "recording" ? "Stop mic" : "Start mic"}
                onClick={() =>
                  micStatus === "recording" ? stopMic() : void startMic()
                }
                className={`h-12 w-12 rounded-full shrink-0 transition-transform active:scale-95 ${
                  micStatus === "recording" ? "tm-mic-live" : ""
                }`}
                style={{
                  background:
                    micStatus === "recording" ? "#dc2626" : "var(--accent)",
                }}
              />
              <p className="text-xs leading-snug" style={{ color: "var(--muted)" }}>
                Click mic to start. Transcript appends every ~30s.
              </p>
            </div>
            <div
              className="text-[11px] leading-relaxed px-2 py-2 rounded-md border"
              style={{
                borderColor: "var(--accent)",
                background: "rgba(59,130,246,0.08)",
              }}
            >
              While recording, audio is chunked ~30s, transcribed with Whisper
              Large V3, and appended. Use Export to download the full session JSON
              for reviewers.
            </div>
            <div
              className="tm-scroll flex-1 rounded-md border p-2 text-sm min-h-[180px]"
              style={{
                borderColor: "var(--border)",
                background: "#0a0c10",
              }}
            >
              {transcriptChunks.length === 0 ? (
                <span style={{ color: "var(--muted)" }}>
                  No transcript yet - start the mic.
                </span>
              ) : (
                transcriptChunks.map((c) => (
                  <p key={c.id} className="mb-2 last:mb-0 whitespace-pre-wrap">
                    {c.text}
                  </p>
                ))
              )}
              <div ref={transcriptEndRef} />
            </div>
          </div>
        </section>

        <section className="flex flex-col min-h-[320px] lg:min-h-0">
          <div
            className="px-3 py-2 flex items-center justify-between border-b text-xs"
            style={{ borderColor: "var(--border)" }}
          >
            <span className="font-medium">2. LIVE SUGGESTIONS</span>
            <span
              style={{
                color: pipeline === "suggesting" ? "#fbbf24" : "var(--muted)",
              }}
            >
              {pipeline === "suggesting"
                ? "GENERATING…"
                : `${batches.length} BATCHES`}
            </span>
          </div>
          <div className="p-3 space-y-3 flex-1 flex flex-col min-h-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => manualReload()}
                disabled={pipelineBusy}
                className="text-xs px-3 py-1.5 rounded-md border disabled:opacity-40 disabled:pointer-events-none"
                style={{ borderColor: "var(--border)" }}
              >
                Reload suggestions
              </button>
              <span className="text-xs" style={{ color: "var(--muted)" }}>
                auto refresh in {micStatus === "recording" ? `${countdown}s` : "-"}
              </span>
            </div>
            <div
              className="text-[11px] leading-relaxed px-2 py-2 rounded-md border"
              style={{
                borderColor: "var(--accent)",
                background: "rgba(59,130,246,0.08)",
              }}
            >
              Each refresh yields 3 cards (varied types). New batches stack on
              top; older batches fade. Previews should be useful without
              clicking.
            </div>
            <div className="tm-scroll flex-1 space-y-4 pr-1 min-h-[200px]">
              {pipeline === "suggesting" && (
                <div className="space-y-2" aria-busy="true">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={`sk-${i}`}
                      className="rounded-lg border p-3 space-y-2"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="tm-skeleton h-3 rounded w-[40%]" />
                      <div className="tm-skeleton h-3 rounded w-full" />
                      <div className="tm-skeleton h-3 rounded w-[85%]" />
                    </div>
                  ))}
                </div>
              )}
              {batches.length === 0 && pipeline !== "suggesting" ? (
                <span className="text-sm" style={{ color: "var(--muted)" }}>
                  Suggestions appear here once recording starts.
                </span>
              ) : (
                batches.map((batch, bi) => {
                  const fade = Math.min(0.55, bi * 0.12);
                  return (
                    <div
                      key={batch.id}
                      style={{ opacity: 1 - fade }}
                      className="space-y-2"
                    >
                      <div
                        className="text-[10px] uppercase tracking-wide"
                        style={{ color: "var(--muted)" }}
                      >
                        {new Date(batch.createdAt).toLocaleTimeString()} · batch
                      </div>
                      <div className="space-y-2">
                        {batch.suggestions.map((s, si) => (
                          <button
                            key={`${batch.id}-${si}`}
                            type="button"
                            disabled={uiLocked}
                            onClick={() => void onSuggestionClick(s)}
                            className="w-full text-left rounded-lg border p-3 transition hover:border-blue-500/50 disabled:opacity-45 disabled:pointer-events-none"
                            style={{
                              borderColor: "var(--border)",
                              background: "var(--panel)",
                            }}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-medium">
                                {s.title}
                              </span>
                              <span
                                className="text-[10px] px-1.5 py-0.5 rounded border"
                                style={{
                                  borderColor: "var(--border)",
                                  color: "var(--muted)",
                                }}
                              >
                                {KIND_LABEL[s.kind]}
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
                              {s.preview}
                            </p>
                            {s.anchor && s.anchor !== "-" && (
                              <p
                                className="text-[10px] mt-2 pt-2 border-t leading-snug font-mono"
                                style={{
                                  borderColor: "var(--border)",
                                  color: "#64748b",
                                }}
                                title="Verbatim phrase from the transcript this card reacts to"
                              >
                                “{s.anchor}”
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>

        <section className="flex flex-col min-h-[320px] lg:min-h-0">
          <div
            className="px-3 py-2 flex items-center justify-between border-b text-xs"
            style={{ borderColor: "var(--border)" }}
          >
            <span className="font-medium">3. CHAT (DETAILED ANSWERS)</span>
            <span
              style={{
                color: chatBusy ? "#34d399" : "var(--muted)",
              }}
            >
              {chatBusy ? "STREAMING…" : "SESSION-ONLY"}
            </span>
          </div>
          <div className="p-3 flex-1 flex flex-col min-h-0 gap-2">
            <div
              className="text-[11px] leading-relaxed px-2 py-2 rounded-md border mb-1"
              style={{
                borderColor: "var(--accent)",
                background: "rgba(59,130,246,0.08)",
              }}
            >
              Click a suggestion for a streamed detailed answer, or type below.
              One thread per page load - nothing is persisted.
            </div>
            <div
              className="tm-scroll flex-1 rounded-md border p-2 text-sm space-y-3 min-h-[200px]"
              style={{
                borderColor: "var(--border)",
                background: "#0a0c10",
              }}
            >
              {chatMessages.length === 0 ? (
                <span style={{ color: "var(--muted)" }}>
                  Click a suggestion or type a question below.
                </span>
              ) : (
                chatMessages.map((m) => (
                  <div key={m.id} className="space-y-1">
                    <div
                      className="text-[10px] uppercase tracking-wide"
                      style={{ color: "var(--muted)" }}
                    >
                      {m.role} · {new Date(m.createdAt).toLocaleTimeString()}
                    </div>
                    <div className="whitespace-pre-wrap text-sm leading-relaxed">
                      {m.content || (m.role === "assistant" ? "…" : "")}
                    </div>
                  </div>
                ))
              )}
              <div ref={chatEndRef} />
            </div>
            <div className="flex gap-2 pt-1">
              <input
                className="flex-1 rounded-md border px-2 py-2 text-sm bg-transparent outline-none focus:ring-1 focus:ring-blue-500/40 disabled:opacity-45"
                style={{ borderColor: "var(--border)" }}
                placeholder="Ask anything"
                value={chatInput}
                disabled={chatBusy}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !chatBusy) {
                    e.preventDefault();
                    void sendChat();
                  }
                }}
              />
              <button
                type="button"
                onClick={() => void sendChat()}
                disabled={chatBusy}
                className="text-xs px-4 py-2 rounded-md font-medium disabled:opacity-45"
                style={{ background: "var(--accent)", color: "#fff" }}
              >
                Send
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
