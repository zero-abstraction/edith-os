"use client";

import React, { useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Volume2,
} from "lucide-react";
import type {
  FollowUpResponse,
  ScanResponse,
  SearchHitPreview,
  VerifyClaimResponse,
} from "@/lib/types";

interface DossierPanelProps {
  scan: ScanResponse | null;
  scanning: boolean;
  stageNotes: string[];
  previewHits: SearchHitPreview[];
  onRefresh: () => void;
  onFollowUp: (question: string) => Promise<FollowUpResponse>;
  onVerifyClaim: (claim: string) => Promise<VerifyClaimResponse>;
}

export function DossierPanel({
  scan,
  scanning,
  stageNotes,
  previewHits,
  onRefresh,
  onFollowUp,
  onVerifyClaim,
}: DossierPanelProps) {
  const [tab, setTab] = useState<"hud" | "inspector">("hud");
  const [question, setQuestion] = useState("");
  const [answering, setAnswering] = useState(false);
  const [followUpRes, setFollowUpRes] = useState<FollowUpResponse | null>(null);

  const [claimText, setClaimText] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [claimRes, setClaimRes] = useState<VerifyClaimResponse | null>(null);

  const speakBrief = () => {
    if (!scan || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const text = `${scan.dossier.full_name}, ${scan.dossier.headline_role}. ${scan.dossier.executive_summary}`;
    const utt = new SpeechSynthesisUtterance(text);
    utt.rate = 1.04;
    utt.pitch = 0.96;
    window.speechSynthesis.speak(utt);
  };

  const submitFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || !scan) return;
    setAnswering(true);
    try {
      const r = await onFollowUp(question.trim());
      setFollowUpRes(r);
      setQuestion("");
    } finally {
      setAnswering(false);
    }
  };

  const submitVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimText.trim()) return;
    setVerifying(true);
    try {
      const r = await onVerifyClaim(claimText.trim());
      setClaimRes(r);
    } finally {
      setVerifying(false);
    }
  };

  if (scanning) {
    return (
      <div className="hud-glass flex h-full min-h-[540px] flex-col justify-between rounded-2xl p-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-500/10">
              <Activity className="h-5 w-5 animate-pulse text-cyan-300" />
            </div>
            <div>
              <h3 className="font-mono text-sm font-semibold tracking-wider text-cyan-300">
                ACQUIRING LIVE YOU.COM INTELLIGENCE...
              </h3>
              <p className="font-mono text-[11px] text-slate-400">
                Streaming Web Search hits immediately while Research + Finance synthesize
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-1.5 font-mono text-xs">
            {stageNotes.map((note, idx) => (
              <div
                key={idx}
                className="flex items-center gap-2 rounded-lg border border-cyan-500/20 bg-slate-950/70 px-3 py-1.5 text-slate-200"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                <span>{note}</span>
              </div>
            ))}
          </div>

          {previewHits.length > 0 && (
            <div className="mt-4 rounded-xl border border-cyan-500/25 bg-slate-950/70 p-3.5">
              <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                LIVE YOU.COM WEB SEARCH MATCHES ({previewHits.length})
              </div>
              <div className="space-y-2">
                {previewHits.map((h, i) => (
                  <a
                    key={i}
                    href={h.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-lg border border-slate-800 bg-slate-900/60 p-2.5 hover:border-cyan-400/50"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-cyan-200">
                      <span className="truncate">{h.title}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </div>
                    {h.highlights?.[0] && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                        {h.highlights[0]}
                      </p>
                    )}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!scan) {
    return (
      <div className="hud-glass flex h-full min-h-[540px] flex-col justify-center rounded-2xl p-8 text-center">
        <Sparkles className="mx-auto h-9 w-9 text-cyan-300/80" />
        <h3 className="mt-4 font-mono text-sm font-semibold tracking-wider text-cyan-200">
          E.D.I.T.H. TACTICAL BRIEF READY
        </h3>
        <p className="mx-auto mt-2 max-w-sm text-sm text-slate-400">
          Lock onto an enrolled face, scan a name badge with OCR, pick a preset target, or speak a command to generate a live cited dossier via You.com APIs.
        </p>
      </div>
    );
  }

  const { dossier, finance, citations, steps } = scan;

  return (
    <div className="hud-glass flex h-full flex-col overflow-hidden rounded-2xl">
      {/* Header bar + tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 bg-slate-950/75 px-4 py-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold tracking-tight text-white">{dossier.full_name}</h2>
            <span className="rounded-full border border-cyan-400/40 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
              {scan.recognition_mode.toUpperCase()} {(scan.match_confidence * 100).toFixed(0)}%
            </span>
            {scan.cached && (
              <span className="rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                CACHED
              </span>
            )}
          </div>
          <p className="text-xs text-cyan-200/90">
            {dossier.headline_role} {dossier.organization ? `· ${dossier.organization}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-[11px]">
          <button
            type="button"
            onClick={speakBrief}
            title="Speak E.D.I.T.H. summary"
            className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-1.5 text-cyan-200 hover:bg-cyan-500/20"
          >
            <Volume2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            title="Force live You.com re-scan"
            className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <div className="ml-1 flex rounded-lg border border-slate-700 bg-slate-900/90 p-0.5">
            <button
              type="button"
              onClick={() => setTab("hud")}
              className={`rounded-md px-2.5 py-1 ${
                tab === "hud" ? "bg-cyan-400 font-semibold text-slate-950" : "text-slate-300"
              }`}
            >
              TACTICAL HUD
            </button>
            <button
              type="button"
              onClick={() => setTab("inspector")}
              className={`rounded-md px-2.5 py-1 ${
                tab === "inspector" ? "bg-cyan-400 font-semibold text-slate-950" : "text-slate-300"
              }`}
            >
              API & CITATIONS ({citations.length})
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="hud-scrollbar flex-1 space-y-4 overflow-y-auto p-4">
        {scan.disambiguation_warning && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/50 bg-amber-950/40 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase text-amber-300">
                IDENTITY DISAMBIGUATION ALERT
              </div>
              <p className="mt-0.5">{scan.disambiguation_warning}</p>
            </div>
          </div>
        )}
        {tab === "hud" ? (
          <>
            {/* Executive brief */}
            <div className="rounded-xl border border-cyan-500/20 bg-slate-950/60 p-3.5">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                <span>IDENTIFICATION BRIEF</span>
                <span className="text-slate-400">{dossier.location_or_affiliation}</span>
              </div>
              <p className="text-sm leading-relaxed text-slate-200">{dossier.executive_summary}</p>
              {dossier.verified_profiles.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {dossier.verified_profiles.map((p, idx) => (
                    <a
                      key={idx}
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-cyan-500/25 bg-cyan-500/10 px-2 py-1 font-mono text-[11px] text-cyan-200 hover:bg-cyan-500/20"
                    >
                      <Globe className="h-3 w-3" />
                      {p.platform}: {p.handle_or_title.slice(0, 28)}
                      <ExternalLink className="h-2.5 w-2.5 opacity-75" />
                    </a>
                  ))}
                </div>
              )}
            </div>

            {/* Finance Pulse (You.com Finance Research + Knowledge Core) */}
            {(finance || scan.knowledge_cards.length > 0) && (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-3.5">
                <div className="mb-2 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-emerald-300">
                  <span className="flex items-center gap-1.5">
                    <TrendingUp className="h-3.5 w-3.5" />
                    MARKET & FINANCE INTEL
                  </span>
                  {finance && (
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-200">
                      {finance.ticker_or_stage}
                    </span>
                  )}
                </div>
                {finance && (
                  <>
                    <p className="text-xs leading-relaxed text-slate-200">{finance.market_summary}</p>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                      <div>
                        <div className="font-mono text-[10px] uppercase text-emerald-300">Catalysts</div>
                        <ul className="mt-1 space-y-1 text-xs text-slate-300">
                          {finance.key_catalysts.slice(0, 3).map((c, i) => (
                            <li key={i}>• {c}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <div className="font-mono text-[10px] uppercase text-amber-300">Risks</div>
                        <ul className="mt-1 space-y-1 text-xs text-slate-300">
                          {finance.risk_factors.slice(0, 3).map((r, i) => (
                            <li key={i}>• {r}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Recent Moves */}
            {dossier.recent_moves.length > 0 && (
              <div className="rounded-xl border border-slate-700/70 bg-slate-950/55 p-3.5">
                <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                  LIVE RECENT INTELLIGENCE
                </div>
                <div className="space-y-2.5">
                  {dossier.recent_moves.map((m, i) => (
                    <div key={i} className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-white">{m.headline}</span>
                        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                          {m.date_or_period}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-300">{m.summary}</p>
                      {m.source_url && (
                        <a
                          href={m.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 font-mono text-[10px] text-cyan-300 hover:underline"
                        >
                          Verify source <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Smart Conversation Starters + Credibility Signals */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-cyan-500/20 bg-slate-950/60 p-3.5">
                <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                  GLASSES CONVERSATION HOOKS
                </div>
                <ul className="space-y-1.5 text-xs text-slate-200">
                  {dossier.conversation_starters.map((s, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span className="font-mono text-cyan-400">0{i + 1}</span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl border border-amber-500/25 bg-slate-950/60 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-amber-300">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  CREDIBILITY & RISK SIGNALS
                </div>
                <div className="space-y-2 text-xs">
                  {dossier.credibility_signals.map((sig, i) => (
                    <div key={i} className="rounded border border-slate-800 bg-slate-900/60 p-2">
                      <div className="font-mono text-[10px] uppercase text-amber-300">
                        {sig.signal_type}
                      </div>
                      <p className="mt-0.5 text-slate-300">{sig.assessment}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Interactive Claim Guard + Follow-up Answer API */}
            <div className="grid gap-3 md:grid-cols-2">
              <form
                onSubmit={(e) => void submitFollowUp(e)}
                className="rounded-xl border border-cyan-500/25 bg-slate-950/75 p-3"
              >
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] uppercase text-cyan-300">
                  <MessageSquareText className="h-3.5 w-3.5" />
                  ASK E.D.I.T.H. (ANSWER API)
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="e.g. What did they ship recently?"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={answering}
                    className="rounded-lg bg-cyan-400 px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50"
                  >
                    {answering ? "..." : "ASK"}
                  </button>
                </div>
                {followUpRes && (
                  <div className="mt-2 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 text-xs text-slate-200">
                    <div className="mb-1 font-mono text-[10px] text-cyan-300">
                      {followUpRes.mode.toUpperCase()} · {followUpRes.latency_ms}ms
                    </div>
                    <p>{followUpRes.answer || followUpRes.error}</p>
                    {followUpRes.citations?.slice(0, 3).map((c, idx) => (
                      <a
                        key={idx}
                        href={c.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 block truncate font-mono text-[10px] text-cyan-300 hover:underline"
                      >
                        [{idx + 1}] {c.source || c.title || c.url}
                      </a>
                    ))}
                  </div>
                )}
              </form>

              <form
                onSubmit={(e) => void submitVerify(e)}
                className="rounded-xl border border-amber-500/25 bg-slate-950/75 p-3"
              >
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] uppercase text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  LIVE CLAIM GUARD
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={claimText}
                    onChange={(e) => setClaimText(e.target.value)}
                    placeholder="Fact-check a statement live..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={verifying}
                    className="rounded-lg bg-amber-400 px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
                  >
                    {verifying ? "..." : "VERIFY"}
                  </button>
                </div>
                {claimRes && (
                  <div className="mt-2 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 text-xs text-slate-200">
                    <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
                      <span className="font-semibold text-amber-300">{claimRes.verdict}</span>
                      <span className="text-slate-400">{claimRes.latency_ms}ms</span>
                    </div>
                    <p>{claimRes.analysis}</p>
                  </div>
                )}
              </form>
            </div>
          </>
        ) : (
          /* Judge / API Inspector tab */
          <div className="space-y-4">
            <div className="rounded-xl border border-cyan-500/25 bg-slate-950/75 p-3.5">
              <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                YOU.COM MULTI-API EXECUTION TELEMETRY
              </div>
              <div className="space-y-2">
                {steps.map((st, idx) => (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 font-mono text-xs"
                  >
                    <div>
                      <span className="font-semibold text-white">{st.api}</span>
                      <span className="ml-2 text-[11px] text-slate-400">{st.endpoint}</span>
                      {st.detail && <div className="text-[11px] text-amber-300">{st.detail}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-300">{st.latency_ms}ms</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] ${
                          st.status === "ok"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : st.status === "fallback_mcp"
                            ? "bg-cyan-500/15 text-cyan-300"
                            : st.status === "skipped"
                            ? "bg-slate-700 text-slate-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        {st.status.toUpperCase()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {scan.extracted_pages.length > 0 && (
              <div className="rounded-xl border border-slate-700/70 bg-slate-950/70 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] uppercase text-cyan-300">
                  <FileText className="h-3.5 w-3.5" />
                  CONTENTS API EXTRACTED MARKDOWN
                </div>
                {scan.extracted_pages.map((p, i) => (
                  <div key={i} className="mb-2 rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-cyan-200">
                      <span>{p.title}</span>
                      <span className="font-mono text-[10px] text-slate-400">{p.char_count} chars</span>
                    </div>
                    <pre className="mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-slate-300">
                      {p.markdown_excerpt}
                    </pre>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-slate-700/70 bg-slate-950/70 p-3.5">
              <div className="mb-2 font-mono text-[11px] uppercase text-cyan-300">
                VERIFIED LIVE CITATIONS ({citations.length})
              </div>
              <div className="space-y-2">
                {citations.map((c, idx) => (
                  <a
                    key={idx}
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-lg border border-slate-800 bg-slate-900/60 p-2.5 hover:border-cyan-400/50"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-cyan-200">
                      <span className="truncate">
                        [{idx + 1}] {c.title}
                      </span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </div>
                    {c.snippet && <p className="mt-1 text-[11px] text-slate-400">{c.snippet}</p>}
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
