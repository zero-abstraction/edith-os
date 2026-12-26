"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bot,
  Cpu,
  FileSearch,
  Mic,
  MicOff,
  Search,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import { AssistantPanel } from "@/components/AssistantPanel";
import { DossierPanel } from "@/components/DossierPanel";
import { EnrollModal } from "@/components/EnrollModal";
import { HudViewport, type HudViewportHandle } from "@/components/HudViewport";
import { playHudChime, speakNeuralOrBrowser, stopAllSpeech } from "@/lib/voice";
import type {
  AssistantMessage,
  AssistantMode,
  AssistantResponse,
  EffortTier,
  FollowUpResponse,
  RecognitionMode,
  ScanResponse,
  SearchHitPreview,
  TargetProfile,
  TtsVoice,
  VerifyClaimResponse,
  VisualLensCandidate,
} from "@/lib/types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8000";

export default function HomePage() {
  const viewportRef = useRef<HudViewportHandle | null>(null);

  const [targets, setTargets] = useState<TargetProfile[]>([]);
  const [backendMode, setBackendMode] = useState<"full_live" | "free_mcp" | "offline">("offline");
  const [hasSerpApiKey, setHasSerpApiKey] = useState(false);
  const [usage, setUsage] = useState<{ total_calls: number; estimated_spent_usd: number }>({
    total_calls: 0,
    estimated_spent_usd: 0,
  });

  const [effort, setEffort] = useState<EffortTier>("standard");
  const [autoLock, setAutoLock] = useState(true);
  const [includeFinance, setIncludeFinance] = useState(true);

  const [manualName, setManualName] = useState("");
  const [manualOrg, setManualOrg] = useState("");
  const [manualHint, setManualHint] = useState("");
  const [scanning, setScanning] = useState(false);
  const [lensBusy, setLensBusy] = useState(false);
  const [lensCandidates, setLensCandidates] = useState<VisualLensCandidate[]>([]);
  const [stageNotes, setStageNotes] = useState<string[]>([]);
  const [previewHits, setPreviewHits] = useState<SearchHitPreview[]>([]);
  const [scanResult, setScanResult] = useState<ScanResponse | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollSnapshot, setEnrollSnapshot] = useState<{
    descriptor: number[];
    avatarDataUrl: string | null;
  }>({ descriptor: [], avatarDataUrl: null });

  const [ocrCandidates, setOcrCandidates] = useState<string[]>([]);
  const [listening, setListening] = useState(false);

  const [rightMode, setRightMode] = useState<"assistant" | "dossier">("assistant");
  const [assistantMessages, setAssistantMessages] = useState<AssistantMessage[]>([]);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantRouteMode, setAssistantRouteMode] = useState<AssistantMode>("auto");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [ttsVoice, setTtsVoice] = useState<TtsVoice>("en-GB-SoniaNeural");
  const [speaking, setSpeaking] = useState(false);
  const [speechFinishTick, setSpeechFinishTick] = useState(0);
  const [sfxEnabled, setSfxEnabled] = useState(true);

  const speakReply = useCallback(
    (text: string) => {
      void speakNeuralOrBrowser(text, {
        apiBase: API_BASE,
        voice: ttsVoice,
        onStart: () => setSpeaking(true),
        onEnd: () => {
          setSpeaking(false);
          setSpeechFinishTick((n) => n + 1);
        },
      });
    },
    [ttsVoice]
  );

  const handleStopSpeaking = useCallback(() => {
    stopAllSpeech();
    setSpeaking(false);
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const [hRes, tRes] = await Promise.all([
        fetch(`${API_BASE}/health`),
        fetch(`${API_BASE}/api/targets`),
      ]);
      if (hRes.ok) {
        const h = await hRes.json();
        setBackendMode(h.mode || "free_mcp");
        setHasSerpApiKey(Boolean(h.has_serpapi_key));
        if (h.usage) setUsage(h.usage);
      }
      if (tRes.ok) {
        const t = await tRes.json();
        setTargets(t.targets || []);
      }
    } catch {
      setBackendMode("offline");
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const runScan = useCallback(
    async (opts: {
      name: string;
      org?: string | null;
      hint?: string | null;
      seedUrl?: string | null;
      mode: RecognitionMode;
      confidence: number;
      forceRefresh?: boolean;
    }) => {
      setScanning(true);
      setRightMode("dossier");
      setErrorBanner(null);
      setPreviewHits([]);
      setStageNotes([`Target locked: ${opts.name} (${opts.mode})`]);
      try {
        const resp = await fetch(`${API_BASE}/api/scan/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target_name: opts.name,
            organization: opts.org || null,
            context_hint: opts.hint || null,
            seed_url: opts.seedUrl || null,
            recognition_mode: opts.mode,
            match_confidence: opts.confidence,
            research_effort: effort,
            include_finance: includeFinance,
            force_refresh: Boolean(opts.forceRefresh),
          }),
        });
        if (!resp.ok || !resp.body) {
          throw new Error(`Scan HTTP ${resp.status}`);
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() || "";
          for (const frame of frames) {
            const line = frame
              .split("\n")
              .find((l) => l.startsWith("data:"));
            if (!line) continue;
            try {
              const ev = JSON.parse(line.slice(5).trim());
              if (ev.event === "stage") {
                if (Array.isArray(ev.preview_hits) && ev.preview_hits.length > 0) {
                  setPreviewHits(ev.preview_hits);
                }
                const msg =
                  ev.label ||
                  `${String(ev.api).toUpperCase()}: ${ev.status}${
                    ev.latency_ms ? ` (${ev.latency_ms}ms)` : ""
                  }`;
                setStageNotes((prev) => [...prev.slice(-6), msg]);
              } else if (ev.event === "complete") {
                setScanResult(ev.payload);
                playHudChime(sfxEnabled, "lock");
                if (ev.payload?.usage_summary) {
                  setUsage(ev.payload.usage_summary);
                }
              }
            } catch {
              // Ignore partial chunk JSON
            }
          }
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Failed to reach E.D.I.T.H. backend");
      } finally {
        setScanning(false);
      }
    },
    [effort, includeFinance, sfxEnabled]
  );

  const sendAssistantMessage = useCallback(
    async (text: string, overrideMode?: AssistantMode) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const nowLabel = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const userMsg: AssistantMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        content: trimmed,
        timestamp: nowLabel,
      };
      const priorHistory = assistantMessages.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));
      setAssistantMessages((prev) => [...prev, userMsg]);
      setAssistantBusy(true);
      setErrorBanner(null);
      try {
        const resp = await fetch(`${API_BASE}/api/assistant`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: trimmed,
            history: priorHistory,
            active_target_name: scanResult?.target_name || null,
            active_organization: scanResult?.organization || null,
            active_summary: scanResult?.dossier.executive_summary || null,
            mode: overrideMode || assistantRouteMode,
          }),
        });
        if (!resp.ok) {
          throw new Error(`Assistant HTTP ${resp.status}`);
        }
        const data: AssistantResponse = await resp.json();
        if (data.usage_summary) {
          setUsage(data.usage_summary);
        }
        const botMsg: AssistantMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: data.answer || "No live synthesis returned.",
          route: data.route,
          citations: data.citations || [],
          knowledge: data.knowledge || null,
          latency_ms: data.latency_ms,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        };
        setAssistantMessages((prev) => [...prev, botMsg]);
        if (autoSpeak && botMsg.content) {
          speakReply(botMsg.content);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Assistant request failed");
      } finally {
        setAssistantBusy(false);
      }
    },
    [assistantMessages, assistantRouteMode, autoSpeak, scanResult, speakReply]
  );

  const handleVisualLookup = useCallback(
    async (imageDataUrl: string) => {
      setLensBusy(true);
      setErrorBanner(null);
      try {
        const resp = await fetch(`${API_BASE}/api/visual-lookup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image_base64: imageDataUrl }),
        });
        if (!resp.ok) {
          const errJson = await resp.json().catch(() => ({}));
          throw new Error(errJson.detail || `Lens HTTP ${resp.status}`);
        }
        const data = await resp.json();
        const cands: VisualLensCandidate[] = data.candidates || [];
        setLensCandidates(cands);
        if (cands.length > 0) {
          const top = cands[0];
          setManualName(top.name);
          if (top.organization) setManualOrg(top.organization);
          void runScan({
            name: top.name,
            org: top.organization,
            seedUrl: top.link,
            mode: "visual_lens",
            confidence: 0.92,
          });
        } else {
          setErrorBanner("Google Lens found no public visual face matches for that frame.");
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Google Lens lookup failed");
      } finally {
        setLensBusy(false);
      }
    },
    [runScan]
  );

  const handleOpticalLock = useCallback(
    (target: TargetProfile, confidence: number) => {
      void runScan({
        name: target.name,
        org: target.organization,
        hint: target.role_hint,
        mode: "face_match",
        confidence,
      });
    },
    [runScan]
  );

  const handleOpenEnroll = async () => {
    const cap = viewportRef.current
      ? await viewportRef.current.captureFaceForEnroll()
      : { descriptor: [], avatarDataUrl: null };
    setEnrollSnapshot(cap);
    setEnrollOpen(true);
  };

  const handleSaveTarget = async (form: {
    name: string;
    organization: string;
    role_hint: string;
  }) => {
    const resp = await fetch(`${API_BASE}/api/targets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.name,
        organization: form.organization || null,
        role_hint: form.role_hint || null,
        descriptor: enrollSnapshot.descriptor,
        avatar_data_url: enrollSnapshot.avatarDataUrl,
      }),
    });
    if (!resp.ok) throw new Error(`Enroll failed (${resp.status})`);
    const data = await resp.json();
    setTargets((prev) => [data.target, ...prev]);
    void runScan({
      name: form.name,
      org: form.organization || null,
      hint: form.role_hint || null,
      mode: enrollSnapshot.descriptor.length ? "face_match" : "manual",
      confidence: enrollSnapshot.descriptor.length ? 0.99 : 1.0,
    });
  };

  const handleDeleteTarget = async (id: string) => {
    await fetch(`${API_BASE}/api/targets/${id}`, { method: "DELETE" });
    setTargets((prev) => prev.filter((t) => t.id !== id));
  };

  const toggleVoiceCommand = () => {
    if (typeof window === "undefined") return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorBanner("Voice commands require Chrome/Edge Web Speech API.");
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.interimResults = false;
    setListening(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (event: any) => {
      const transcript = String(event.results?.[0]?.[0]?.transcript || "").trim();
      setListening(false);
      if (!transcript) return;
      const scanMatch = transcript.match(/^(?:hey\s+)?e\.?d\.?i\.?t\.?h\.?\s*(?:scan|lock on|identify|who is|dossier on)\s+(.+)$/i);
      if (scanMatch?.[1]) {
        const target = scanMatch[1].trim();
        setManualName(target);
        void runScan({ name: target, org: manualOrg || null, mode: "voice", confidence: 1.0 });
        return;
      }
      const cleaned = transcript.replace(/^(?:hey\s+)?e\.?d\.?i\.?t\.?h\.?\s*,?\s*/i, "").trim();
      if (cleaned) {
        setRightMode("assistant");
        void sendAssistantMessage(cleaned);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  const handleFollowUp = async (q: string): Promise<FollowUpResponse> => {
    const resp = await fetch(`${API_BASE}/api/followup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_name: scanResult?.target_name || manualName,
        organization: scanResult?.organization || null,
        question: q,
      }),
    });
    return resp.json();
  };

  const handleVerifyClaim = async (claim: string): Promise<VerifyClaimResponse> => {
    const resp = await fetch(`${API_BASE}/api/verify-claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_name: scanResult?.target_name || null,
        claim,
      }),
    });
    return resp.json();
  };

  return (
    <main className="hud-grid min-h-screen bg-[#040814] px-4 py-3 text-slate-100 lg:px-6">
      {/* Top Smart-Glasses Telemetry Bar */}
      <header className="hud-glass mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.25)]">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-mono text-base font-bold tracking-widest text-cyan-300">
                E.D.I.T.H. OS
              </h1>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  backendMode === "full_live"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : backendMode === "free_mcp"
                    ? "bg-cyan-500/20 text-cyan-200"
                    : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {backendMode === "full_live"
                  ? "5-API LIVE"
                  : backendMode === "free_mcp"
                  ? "FREE YOU.COM MCP LIVE"
                  : "BACKEND OFFLINE"}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  hasSerpApiKey
                    ? "bg-violet-500/20 text-violet-200"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {hasSerpApiKey ? "LENS VISUAL ID ON" : "LENS: ADD SERPAPI_KEY"}
              </span>
            </div>
            <p className="font-mono text-[10px] text-slate-400">
              OPTICAL LOCK + CITED OSINT · POWERED BY YOU.COM APIS
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            PUBLIC CITATIONS ONLY · LOCAL BIOMETRICS
          </span>

          <label className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1 text-slate-300">
            <input
              type="checkbox"
              checked={autoLock}
              onChange={(e) => setAutoLock(e.target.checked)}
              className="accent-cyan-400"
            />
            AUTO-LOCK
          </label>

          <label className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1 text-slate-300">
            <input
              type="checkbox"
              checked={includeFinance}
              onChange={(e) => setIncludeFinance(e.target.checked)}
              className="accent-emerald-400"
            />
            FINANCE
          </label>

          <select
            value={effort}
            onChange={(e) => setEffort(e.target.value as EffortTier)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-cyan-200 focus:border-cyan-400 focus:outline-none"
          >
            <option value="lite">EFFORT: LITE</option>
            <option value="standard">EFFORT: STANDARD</option>
            <option value="deep">EFFORT: DEEP</option>
          </select>

          <div className="rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-slate-300">
            API CALLS: <strong className="text-cyan-300">{usage.total_calls}</strong> · SPENT $
            {usage.estimated_spent_usd.toFixed(4)}
          </div>
        </div>
      </header>

      {errorBanner && (
        <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-2 font-mono text-xs text-rose-200">
          ALERT: {errorBanner}
        </div>
      )}

      {/* Main AR Split Grid */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left column: Optical Lens + Target Controls + Gallery */}
        <section className="space-y-3 lg:col-span-5">
          <HudViewport
            ref={viewportRef}
            targets={targets}
            autoLock={autoLock}
            scanning={scanning}
            lensBusy={lensBusy}
            activeTargetName={scanResult?.target_name || null}
            onOpticalLock={handleOpticalLock}
            onOpenEnroll={() => void handleOpenEnroll()}
            onVisualLookup={(img) => void handleVisualLookup(img)}
            onOcrResult={(lines) => setOcrCandidates(lines)}
          />

          {/* Google Lens Visual Reverse-Face Matches */}
          {lensCandidates.length > 0 && (
            <div className="hud-glass rounded-xl border-violet-500/35 p-3">
              <div className="mb-2 flex items-center justify-between font-mono text-[11px] text-violet-200">
                <span>GOOGLE LENS FACE MATCHES — CLICK TO SWITCH TARGET</span>
                <button
                  type="button"
                  onClick={() => setLensCandidates([])}
                  className="text-slate-400 hover:text-slate-200"
                >
                  CLEAR
                </button>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {lensCandidates.slice(0, 6).map((c, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      void runScan({
                        name: c.name,
                        org: c.organization,
                        seedUrl: c.link,
                        mode: "visual_lens",
                        confidence: Math.max(0.65, 0.95 - idx * 0.05),
                      })
                    }
                    className="flex items-center gap-2 rounded-lg border border-violet-400/30 bg-violet-950/30 p-1.5 text-left hover:border-violet-300"
                  >
                    {c.thumbnail && (
                      <img
                        src={c.thumbnail}
                        alt={c.name}
                        className="h-9 w-9 shrink-0 rounded object-cover"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">{c.name}</div>
                      <div className="truncate font-mono text-[10px] text-violet-300">
                        {c.source || c.kind}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* OCR Badge Extracted Lines */}
          {ocrCandidates.length > 0 && (
            <div className="hud-glass rounded-xl p-3">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] text-amber-300">
                <span>OCR DETECTED TEXT — CLICK TO LOCK TARGET</span>
                <button
                  type="button"
                  onClick={() => setOcrCandidates([])}
                  className="text-slate-400 hover:text-slate-200"
                >
                  CLEAR
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ocrCandidates.map((line, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() =>
                      void runScan({ name: line, mode: "ocr_badge", confidence: 0.9 })
                    }
                    className="rounded-md border border-amber-400/40 bg-amber-500/10 px-2 py-1 font-mono text-xs text-amber-200 hover:bg-amber-500/25"
                  >
                    {line}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Voice + Manual Command Dock */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualName.trim()) return;
              void runScan({
                name: manualName.trim(),
                org: manualOrg.trim() || null,
                hint: manualHint.trim() || null,
                mode: "manual",
                confidence: 1.0,
              });
            }}
            className="hud-glass rounded-2xl p-3"
          >
            <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-cyan-300">
              VOICE / MANUAL TARGET LOCK
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Person name (e.g. Jensen Huang)"
                className="min-w-[140px] flex-1 rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <input
                value={manualOrg}
                onChange={(e) => setManualOrg(e.target.value)}
                placeholder="Company / Handle"
                className="w-32 rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <input
                value={manualHint}
                onChange={(e) => setManualHint(e.target.value)}
                placeholder="Hint (city/site)"
                className="w-28 rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={toggleVoiceCommand}
                className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs ${
                  listening
                    ? "animate-pulse border-rose-400 bg-rose-500/20 text-rose-200"
                    : "border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20"
                }`}
                title="Say: EDITH scan <Name>"
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="submit"
                disabled={scanning || !manualName.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-400 px-3.5 py-1.5 font-mono text-xs font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                SCAN
              </button>
            </div>
          </form>

          {/* Enrolled VIPs & Live Demo Presets */}
          <div className="hud-glass rounded-2xl p-3">
            <div className="mb-2 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-cyan-300">
              <span>ENROLLED FACES & DEMO PRESETS</span>
              <span className="text-slate-400">{targets.length} LOADED</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {targets.map((t) => (
                <div
                  key={t.id}
                  className="group flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-2 hover:border-cyan-400/50"
                >
                  <button
                    type="button"
                    onClick={() =>
                      void runScan({
                        name: t.name,
                        org: t.organization,
                        hint: t.role_hint,
                        mode: t.is_preset ? "preset" : "face_match",
                        confidence: 1.0,
                      })
                    }
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    {t.avatar_data_url ? (
                      <img
                        src={t.avatar_data_url}
                        alt={t.name}
                        className="h-9 w-9 shrink-0 rounded-lg border border-cyan-400/40 object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                        <Zap className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">{t.name}</div>
                      <div className="truncate font-mono text-[10px] text-slate-400">
                        {t.organization || t.role_hint || "Enrolled Face"}
                        {t.descriptor?.length ? " · FACE-ID" : ""}
                      </div>
                    </div>
                  </button>
                  {!t.is_preset && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteTarget(t.id)}
                      className="rounded p-1 text-slate-500 opacity-0 hover:text-rose-400 group-hover:opacity-100"
                      title="Delete enrolled target"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Right column: Personal Digital Assistant + Streaming You.com Tactical Brief */}
        <section className="space-y-3 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-cyan-500/30 bg-slate-950/80 p-1 font-mono text-xs">
              <button
                type="button"
                onClick={() => setRightMode("assistant")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-semibold transition ${
                  rightMode === "assistant"
                    ? "bg-cyan-400 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.35)]"
                    : "text-cyan-200 hover:bg-cyan-500/10"
                }`}
              >
                <Bot className="h-3.5 w-3.5" />
                E.D.I.T.H. ASSISTANT
                {assistantMessages.length > 0 && (
                  <span className="rounded bg-slate-950/30 px-1.5 py-0.5 text-[10px]">
                    {assistantMessages.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setRightMode("dossier")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-semibold transition ${
                  rightMode === "dossier"
                    ? "bg-cyan-400 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.35)]"
                    : "text-cyan-200 hover:bg-cyan-500/10"
                }`}
              >
                <FileSearch className="h-3.5 w-3.5" />
                TARGET BRIEF
                {scanResult && (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-200">
                    LOCKED
                  </span>
                )}
              </button>
            </div>

            {scanning && rightMode === "assistant" && (
              <button
                type="button"
                onClick={() => setRightMode("dossier")}
                className="animate-pulse rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-3 py-1 font-mono text-[11px] text-cyan-200"
              >
                TARGET SCAN RUNNING — VIEW BRIEF
              </button>
            )}
          </div>

          {rightMode === "assistant" ? (
            <AssistantPanel
              messages={assistantMessages}
              busy={assistantBusy}
              speaking={speaking}
              speechFinishTick={speechFinishTick}
              mode={assistantRouteMode}
              autoSpeak={autoSpeak}
              ttsVoice={ttsVoice}
              sfxEnabled={sfxEnabled}
              activeTargetName={scanResult?.target_name || null}
              activeOrganization={scanResult?.organization || null}
              onModeChange={setAssistantRouteMode}
              onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
              onVoiceChange={setTtsVoice}
              onToggleSfx={() => setSfxEnabled((v) => !v)}
              onSpeakMessage={speakReply}
              onStopSpeaking={handleStopSpeaking}
              onClearHistory={() => {
                handleStopSpeaking();
                setAssistantMessages([]);
              }}
              onSend={sendAssistantMessage}
              onVoiceScan={(name) =>
                void runScan({ name, org: manualOrg || null, mode: "voice", confidence: 1.0 })
              }
            />
          ) : (
            <DossierPanel
              scan={scanResult}
              scanning={scanning}
              stageNotes={stageNotes}
              previewHits={previewHits}
              onRefresh={() => {
                if (!scanResult) return;
                void runScan({
                  name: scanResult.target_name,
                  org: scanResult.organization,
                  mode: scanResult.recognition_mode,
                  confidence: scanResult.match_confidence,
                  forceRefresh: true,
                });
              }}
              onFollowUp={handleFollowUp}
              onVerifyClaim={handleVerifyClaim}
            />
          )}
        </section>
      </div>

      <EnrollModal
        open={enrollOpen}
        previewAvatar={enrollSnapshot.avatarDataUrl}
        hasDescriptor={enrollSnapshot.descriptor.length > 0}
        onClose={() => setEnrollOpen(false)}
        onSave={handleSaveTarget}
      />
    </main>
  );
}
