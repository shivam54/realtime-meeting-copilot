"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  DEFAULT_SETTINGS,
  STORAGE_KEY,
  type AppSettings,
} from "@/lib/default-settings";

function load(): AppSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function SettingsPage() {
  const [s, setS] = useState<AppSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    setS(load());
  }, []);

  const save = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    alert("Saved to this browser (localStorage).");
  };

  return (
    <div className="min-h-screen max-w-3xl mx-auto px-4 py-8 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">Settings</h1>
        <Link
          href="/"
          className="text-sm px-3 py-1.5 rounded-md border"
          style={{ borderColor: "var(--border, #252a36)" }}
        >
          ← Back to app
        </Link>
      </div>
      <p className="text-sm" style={{ color: "var(--muted, #9aa3b2)" }}>
        Paste your Groq API key and tune prompts. Keys stay in your browser only
        (sent to this app&apos;s API routes as Bearer tokens, then to Groq).
      </p>

      <label className="block space-y-1">
        <span className="text-xs font-medium uppercase tracking-wide">
          Groq API key
        </span>
        <input
          className="w-full rounded-md border px-3 py-2 text-sm bg-transparent outline-none"
          style={{ borderColor: "var(--border, #252a36)" }}
          type="password"
          autoComplete="off"
          value={s.groqApiKey}
          onChange={(e) => setS({ ...s, groqApiKey: e.target.value })}
          placeholder="gsk_…"
        />
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Num
          label="Live suggestion context (chars)"
          value={s.liveContextChars}
          onChange={(n) => setS({ ...s, liveContextChars: n })}
        />
        <Num
          label="Detailed answer context (chars)"
          value={s.detailContextChars}
          onChange={(n) => setS({ ...s, detailContextChars: n })}
        />
        <Num
          label="Chat context (chars)"
          value={s.chatContextChars}
          onChange={(n) => setS({ ...s, chatContextChars: n })}
        />
        <Num
          label="Max suggestion output tokens"
          value={s.maxSuggestionTokens}
          onChange={(n) => setS({ ...s, maxSuggestionTokens: n })}
        />
        <Num
          label="Max chat reply tokens"
          value={s.maxChatReplyTokens}
          onChange={(n) => setS({ ...s, maxChatReplyTokens: n })}
        />
        <Num
          label="Suggestion temperature"
          value={s.suggestionTemperature}
          onChange={(n) => setS({ ...s, suggestionTemperature: n })}
          step={0.05}
        />
        <Num
          label="Chat temperature"
          value={s.chatTemperature}
          onChange={(n) => setS({ ...s, chatTemperature: n })}
          step={0.05}
        />
      </div>

      <Area
        label="Live suggestion system prompt"
        value={s.liveSuggestionPrompt}
        onChange={(v) => setS({ ...s, liveSuggestionPrompt: v })}
      />
      <Area
        label="Detailed answer system prompt (on suggestion click)"
        value={s.detailedAnswerPrompt}
        onChange={(v) => setS({ ...s, detailedAnswerPrompt: v })}
      />
      <Area
        label="Chat system prompt (typed questions)"
        value={s.chatPrompt}
        onChange={(v) => setS({ ...s, chatPrompt: v })}
      />

      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          className="text-sm px-4 py-2 rounded-md font-medium text-white"
          style={{ background: "#3b82f6" }}
        >
          Save
        </button>
        <button
          type="button"
          onClick={() => setS(DEFAULT_SETTINGS)}
          className="text-sm px-4 py-2 rounded-md border"
          style={{ borderColor: "var(--border, #252a36)" }}
        >
          Reset defaults
        </button>
      </div>
    </div>
  );
}

function Num(props: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  step?: number;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium">{props.label}</span>
      <input
        type="number"
        className="w-full rounded-md border px-3 py-2 text-sm bg-transparent"
        style={{ borderColor: "var(--border, #252a36)" }}
        value={props.value}
        step={props.step ?? 1}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

function Area(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium">{props.label}</span>
      <textarea
        className="w-full min-h-[140px] rounded-md border px-3 py-2 text-sm bg-transparent font-mono leading-relaxed"
        style={{ borderColor: "var(--border, #252a36)" }}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}
