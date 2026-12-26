"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioWaveform,
  Bot,
  Cpu,
  ExternalLink,
  Eye,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { AssistantMessage, AssistantMode, TtsVoice } from "@/lib/types";
import { TTS_VOICE_OPTIONS, playHudChime } from "@/lib/voice";

interface AssistantPanelProps {
  messages: AssistantMessage[];
  busy: boolean;
  speaking: boolean;
  speechFinishTick: number;
  mode: AssistantMode;
  autoSpeak: boolean;
  ttsVoice: TtsVoice;
  sfxEnabled: boolean;
  activeTargetName: string | null;
  activeOrganization: string | null;
  onModeChange: (m: AssistantMode) => void;
  onToggleAutoSpeak: () => void;
  onVoiceChange: (v: TtsVoice) => void;
  onToggleSfx: () => void;
  onSpeakMessage: (text: string) => void;
  onStopSpeaking: () => void;
  onClearHistory: () => void;
  onSend: (text: string, overrideMode?: AssistantMode) => Promise<void>;
  onVoiceScan?: (targetName: string) => void;
}

const MODE_OPTIONS: Array<{ id: AssistantMode; label: string; hint: string }> = [
  { id: "auto", label: "AUTO ROUTE", hint: "Smart router across Answer, Contents, Finance & Research" },
  { id: "fast", label: "FAST ANSWER", hint: "Instant live cited Answer API" },
  { id: "deep", label: "DEEP RESEARCH", hint: "Multi-step cited synthesis" },
  { id: "finance", label: "FINANCE / MKT", hint: "Live tickers + Finance Research API" },
];

export function AssistantPanel({
  messages,
  busy,
  speaking,
  speechFinishTick,
  mode,
  autoSpeak,
  ttsVoice,
  sfxEnabled,
  activeTargetName,
  activeOrganization,
  onModeChange,
  onToggleAutoSpeak,
  onVoiceChange,
  onToggleSfx,
  onSpeakMessage,
  onStopSpeaking,
  onClearHistory,
  onSend,
  onVoiceScan,
}: AssistantPanelProps) {
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [convoActive, setConvoActive] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recRef = useRef<any>(null);
  const convoActiveRef = useRef(false);
  const busyRef = useRef(busy);
  const speakingRef = useRef(speaking);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);

  useEffect(() => {
    convoActiveRef.current = convoActive;
  }, [convoActive]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy, liveTranscript]);

  const stopListening = useCallback(() => {
    if (recRef.current) {
      try {
        recRef.current.onresult = null;
        recRef.current.onerror = null;
        recRef.current.onend = null;
        recRef.current.stop();
      } catch {
        // ignore
      }
      recRef.current = null;
    }
    setListening(false);
    setLiveTranscript("");
  }, []);

  useEffect(() => {
    return () => stopListening();
  }, [stopListening]);

  const startListening = useCallback(() => {
    if (typeof window === "undefined") return;
    if (busyRef.current) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError("Live speech-to-text requires Chrome or Edge Web Speech API.");
      setConvoActive(false);
      convoActiveRef.current = false;
      return;
    }

    stopListening();
    setVoiceError(null);
    playHudChime(sfxEnabled, "wake");

    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    recRef.current = rec;
    setListening(true);
    setLiveTranscript("");

    let handledFinal = false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (event: any) => {
      let interim = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const piece = String(event.results[i]?.[0]?.transcript || "");
        if (event.results[i]?.isFinal) {
          finalText += piece;
        } else {
          interim += piece;
        }
      }

      if (interim.trim()) {
        setLiveTranscript(interim.trim());
      }

      const committed = finalText.trim();
      if (committed && !handledFinal) {
        handledFinal = true;
        setLiveTranscript("");
        setListening(false);
        recRef.current = null;

        if (/^(?:stop\s+listening|exit\s+voice|end\s+convo|goodbye\s+e\.?d\.?i\.?t\.?h\.?)$/i.test(committed)) {
          setConvoActive(false);
          convoActiveRef.current = false;
          onStopSpeaking();
          return;
        }

        const scanMatch = committed.match(
          /^(?:hey\s+)?e\.?d\.?i\.?t\.?h\.?\s*(?:scan|lock on|identify|dossier on)\s+(.+)$/i
        );
        if (scanMatch?.[1] && onVoiceScan) {
          onVoiceScan(scanMatch[1].trim());
          return;
        }

        const cleaned = committed.replace(/^(?:hey\s+)?e\.?d\.?i\.?t\.?h\.?\s*,?\s*/i, "").trim();
        if (cleaned) {
          void onSend(cleaned);
        }
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onerror = (ev: any) => {
      const errCode = String(ev?.error || "");
      setListening(false);
      setLiveTranscript("");
      recRef.current = null;
      if (errCode === "not-allowed" || errCode === "service-not-allowed") {
        setConvoActive(false);
        convoActiveRef.current = false;
        setVoiceError("Microphone access denied. Allow mic permissions in Chrome/Edge.");
      } else if (convoActiveRef.current && errCode === "no-speech" && !busyRef.current && !speakingRef.current) {
        setTimeout(() => {
          if (convoActiveRef.current && !busyRef.current && !speakingRef.current) {
            startListening();
          }
        }, 350);
      } else if (errCode && errCode !== "aborted" && errCode !== "no-speech") {
        setVoiceError(`Speech recognition error: ${errCode}`);
      }
    };

    rec.onend = () => {
      setListening(false);
      recRef.current = null;
      if (!handledFinal && convoActiveRef.current && !busyRef.current && !speakingRef.current) {
        setTimeout(() => {
          if (convoActiveRef.current && !busyRef.current && !speakingRef.current) {
            startListening();
          }
        }, 350);
      }
    };

    try {
      rec.start();
    } catch {
      setListening(false);
      setVoiceError("Could not start microphone stream.");
    }
  }, [onSend, onStopSpeaking, onVoiceScan, sfxEnabled, stopListening]);

  // Hands-free loop: automatically re-arm mic when E.D.I.T.H. finishes speaking
  useEffect(() => {
    if (speechFinishTick === 0) return;
    if (!convoActiveRef.current || busyRef.current || speakingRef.current) return;
    const timer = setTimeout(() => {
      if (convoActiveRef.current && !busyRef.current && !speakingRef.current) {
        startListening();
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [speechFinishTick, startListening]);

  const toggleLiveConvo = () => {
    if (convoActive) {
      setConvoActive(false);
      convoActiveRef.current = false;
      stopListening();
      onStopSpeaking();
    } else {
      if (!autoSpeak) onToggleAutoSpeak();
      setConvoActive(true);
      convoActiveRef.current = true;
      onStopSpeaking();
      startListening();
    }
  };

  const handleBargeIn = () => {
    onStopSpeaking();
    if (convoActiveRef.current && !busyRef.current) {
      setTimeout(() => startListening(), 120);
    }
  };

  const starterPrompts = [
    ...(activeTargetName
      ? [`What recent projects or public updates are tied to ${activeTargetName}?`]
      : []),
    "What happened in AI news today?",
    "NVDA stock price, earnings catalyst and key risks?",
    "Compare Cloudflare Workers vs AWS Lambda for edge APIs",
  ];

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = input.trim();
    if (!q || busy) return;
    setInput("");
    setVoiceError(null);
    playHudChime(sfxEnabled, "wake");
    await onSend(q);
  };

  return (
    <div className="hud-glass flex h-full min-h-[600px] flex-col rounded-2xl p-4">
      {/* Assistant HUD Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-300">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-mono text-sm font-bold tracking-wider text-cyan-200">
              E.D.I.T.H. PERSONAL ASSISTANT
            </h2>
            <p className="font-mono text-[10px] text-slate-400">
              NEURAL VOICE + LIVE SPEECH-TO-TEXT · CITED YOU.COM Q&A
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          <button
            type="button"
            onClick={toggleLiveConvo}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-bold transition ${
              convoActive
                ? "animate-pulse border-emerald-400 bg-emerald-500/25 text-emerald-200 shadow-[0_0_15px_rgba(16,185,129,0.3)]"
                : "border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
            }`}
            title="Continuous two-way voice conversation: listen -> answer -> speak -> listen again"
          >
            {convoActive ? <PhoneOff className="h-3 w-3" /> : <PhoneCall className="h-3 w-3" />}
            {convoActive ? "LIVE CONVO: ON" : "LIVE CONVO"}
          </button>

          <select
            value={ttsVoice}
            onChange={(e) => onVoiceChange(e.target.value as TtsVoice)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-cyan-200 focus:border-cyan-400 focus:outline-none"
            title="Choose E.D.I.T.H. neural voice"
          >
            {TTS_VOICE_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleAutoSpeak}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 ${
              autoSpeak
                ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-200"
                : "border-slate-700 bg-slate-900/70 text-slate-400"
            }`}
            title="Auto-speak every E.D.I.T.H. reply"
          >
            {autoSpeak ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
            {autoSpeak ? "TTS: ON" : "TTS: OFF"}
          </button>

          {speaking && (
            <button
              type="button"
              onClick={handleBargeIn}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-400/60 bg-rose-500/20 px-2 py-1 text-rose-200"
              title="Interrupt speech now"
            >
              <Square className="h-2.5 w-2.5" />
              BARGE IN
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSfx}
            className={`rounded-lg border px-2 py-1 ${
              sfxEnabled
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-slate-700 bg-slate-900/70 text-slate-400"
            }`}
            title="HUD Web Audio chimes"
          >
            SFX: {sfxEnabled ? "ON" : "OFF"}
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-1 text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
              title="Clear chat log"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Optical Lock Awareness + Routing Mode Strip */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {MODE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onModeChange(opt.id)}
              title={opt.hint}
              className={`rounded-lg border px-2.5 py-1 font-mono text-[10px] font-semibold transition ${
                mode === opt.id
                  ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                  : "border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-600"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {activeTargetName && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] text-emerald-300">
            <Eye className="h-3 w-3" />
            OPTICAL LOCK LINKED: {activeTargetName}
            {activeOrganization ? ` (${activeOrganization})` : ""}
          </span>
        )}
      </div>

      {/* Conversation Thread */}
      <div className="flex-1 space-y-3 overflow-y-auto pr-1">
        {messages.length === 0 ? (
          <div className="rounded-xl border border-cyan-500/20 bg-slate-950/55 p-4">
            <div className="mb-2 flex items-center gap-2 font-mono text-xs font-semibold text-cyan-300">
              <Sparkles className="h-4 w-4" />
              E.D.I.T.H. ONLINE — CLICK &ldquo;LIVE CONVO&rdquo; TO TALK HANDS-FREE
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-300">
              Toggle <strong>LIVE CONVO</strong> for a continuous Jarvis-style voice dialogue (live speech-to-text captions → cited You.com intelligence → natural neural voice reply → auto-rearms mic), or type / paste any URL below.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {starterPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void onSend(p)}
                  className="rounded-lg border border-cyan-500/25 bg-slate-900/80 px-3 py-2 text-left text-xs text-slate-200 transition hover:border-cyan-400/60 hover:bg-cyan-950/40"
                >
                  <span className="mr-1.5 font-mono text-cyan-400">&gt;</span>
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-xl border p-3.5 ${
                m.role === "user"
                  ? "ml-8 border-cyan-500/35 bg-cyan-950/25 text-slate-100"
                  : "mr-4 border-slate-700/80 bg-slate-950/75 text-slate-100"
              }`}
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                <span className={m.role === "user" ? "text-cyan-300" : "text-emerald-300"}>
                  {m.role === "user" ? "OPERATOR" : "E.D.I.T.H."} · {m.timestamp}
                </span>
                {m.role === "assistant" && (
                  <div className="flex items-center gap-1.5">
                    {m.route && (
                      <span className="inline-flex items-center gap-1 rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-200">
                        <Cpu className="h-2.5 w-2.5" />
                        {m.route}
                      </span>
                    )}
                    {typeof m.latency_ms === "number" && (
                      <span className="text-slate-400">{m.latency_ms.toFixed(0)}ms</span>
                    )}
                    <button
                      type="button"
                      onClick={() => onSpeakMessage(m.content)}
                      className="rounded border border-slate-700 px-1.5 py-0.5 text-slate-300 hover:border-cyan-400"
                      title="Play neural voice reply"
                    >
                      <Volume2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>

              <div className="whitespace-pre-wrap text-xs leading-relaxed text-slate-100">
                {m.content}
              </div>

              {m.knowledge && Object.keys(m.knowledge).length > 0 && (
                <div className="mt-2.5 rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-2 font-mono text-[10px] text-emerald-200">
                  <div className="mb-1 font-semibold uppercase tracking-wider text-emerald-300">
                    YOU.COM KNOWLEDGE CORE
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {Object.entries(m.knowledge)
                      .slice(0, 6)
                      .map(([k, v]) => (
                        <span key={k}>
                          <span className="text-slate-400">{k}:</span>{" "}
                          <span>{typeof v === "string" ? v : JSON.stringify(v)}</span>
                        </span>
                      ))}
                  </div>
                </div>
              )}

              {m.citations && m.citations.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {m.citations.slice(0, 6).map((c, idx) => (
                    <a
                      key={`${c.url}-${idx}`}
                      href={c.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex max-w-[260px] items-center gap-1 rounded-md border border-cyan-500/30 bg-slate-900/90 px-2 py-0.5 font-mono text-[10px] text-cyan-200 hover:border-cyan-400"
                    >
                      <span className="text-cyan-400">[{idx + 1}]</span>
                      <span className="truncate">{c.source || c.title || c.url}</span>
                      <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))
        )}

        {busy && (
          <div className="mr-4 rounded-xl border border-cyan-500/30 bg-slate-950/70 p-3 font-mono text-xs text-cyan-300">
            ROUTING LIVE YOU.COM INTELLIGENCE ({mode.toUpperCase()})...
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Live Voice Transceiver Strip (Interim STT Captions & Speaking Indicator) */}
      {(listening || speaking || convoActive || liveTranscript) && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-cyan-500/30 bg-slate-950/85 px-3 py-2 font-mono text-[11px]">
          <div className="flex min-w-0 items-center gap-2">
            <AudioWaveform
              className={`h-4 w-4 shrink-0 ${
                listening
                  ? "animate-pulse text-rose-400"
                  : speaking
                  ? "animate-pulse text-emerald-400"
                  : "text-cyan-400"
              }`}
            />
            <span className="truncate text-slate-200">
              {listening
                ? liveTranscript
                  ? `HEARING: "${liveTranscript}"`
                  : "MIC LIVE — SPEAK NOW (AUTO-SENDS WHEN YOU PAUSE)..."
                : speaking
                ? "E.D.I.T.H. SPEAKING NEURAL AUDIO..."
                : busy
                ? "SYNTHESIZING RESPONSE..."
                : "LIVE CONVO STANDBY"}
            </span>
          </div>
          {speaking && (
            <button
              type="button"
              onClick={handleBargeIn}
              className="shrink-0 rounded border border-rose-400/50 bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-200 hover:bg-rose-500/25"
            >
              INTERRUPT
            </button>
          )}
        </div>
      )}

      {voiceError && (
        <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 font-mono text-[10px] text-amber-200">
          {voiceError}
        </div>
      )}

      {/* Command Prompt Bar */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="mt-3 flex items-center gap-2 border-t border-cyan-500/20 pt-3"
      >
        <button
          type="button"
          onClick={() => (listening ? stopListening() : startListening())}
          disabled={busy}
          className={`flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 font-mono text-xs font-semibold transition ${
            listening
              ? "animate-pulse border-rose-400 bg-rose-500/20 text-rose-200"
              : "border-cyan-400/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20"
          }`}
          title="Push-to-talk speech-to-text (one turn)"
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          {listening ? "STOP MIC" : "SPEAK"}
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            activeTargetName
              ? `Ask E.D.I.T.H. anything (or ask about ${activeTargetName})...`
              : "Type or click LIVE CONVO / SPEAK to converse with E.D.I.T.H...."
          }
          className="h-10 flex-1 rounded-xl border border-slate-700 bg-slate-950/90 px-3 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
        />

        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-cyan-400 px-4 font-mono text-xs font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          SEND
        </button>
      </form>
    </div>
  );
}
