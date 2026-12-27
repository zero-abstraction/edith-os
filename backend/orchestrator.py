"""Multi-API You.com intelligence pipeline for the E.D.I.T.H. AR HUD."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any, AsyncGenerator
from urllib.parse import urlparse

from .schemas import (
    AssistantRequest,
    DOSSIER_OUTPUT_SCHEMA,
    FINANCE_OUTPUT_SCHEMA,
    FollowUpRequest,
    ScanRequest,
    VerifyClaimRequest,
)
from .store import EdithStore
from .you_client import YouApiError, YouClient


_AUTH_WALLED_HOSTS = {"linkedin.com", "www.linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com"}


def _org_variants(org: str | None) -> list[str]:
    if not org:
        return []
    clean = " ".join(org.strip().split())
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", clean).strip("-").lower()
    compact = re.sub(r"[^a-zA-Z0-9]+", "", clean).lower()
    out = [clean.lower()]
    if slug and slug not in out:
        out.append(slug)
    if compact and compact not in out:
        out.append(compact)
    return out


def _hit_matches_disambiguator(hit: dict[str, Any], org: str | None, hint: str | None) -> bool:
    vars_list = _org_variants(org) + ([hint.strip().lower()] if hint and hint.strip() else [])
    if not vars_list:
        return True
    blob = " ".join([
        str(hit.get("title") or ""),
        str(hit.get("url") or ""),
        " ".join(str(x) for x in (hit.get("highlights") or [])),
    ]).lower()
    return any(v in blob for v in vars_list if len(v) >= 3)


def _pick_extractable_urls(
    search_hits: list[dict[str, Any]],
    limit: int = 2,
    org: str | None = None,
    hint: str | None = None,
) -> list[str]:
    preferred: list[str] = []
    fallback: list[str] = []
    filtered_hits = [h for h in search_hits if _hit_matches_disambiguator(h, org, hint)]
    pool = filtered_hits if filtered_hits else ([] if (org or hint) else search_hits)
    for hit in pool:
        u = str(hit.get("url") or "").strip()
        if not u.startswith(("http://", "https://")):
            continue
        host = (urlparse(u).hostname or "").lower()
        if host in _AUTH_WALLED_HOSTS or host.endswith(".linkedin.com"):
            fallback.append(u)
        else:
            preferred.append(u)
    return (preferred + fallback)[:limit]


def _normalize_search_hits(data: dict[str, Any]) -> list[dict[str, Any]]:
    results = data.get("results") if isinstance(data.get("results"), dict) else data
    web = results.get("web") if isinstance(results, dict) else None
    news = results.get("news") if isinstance(results, dict) else None
    hits: list[dict[str, Any]] = []
    for bucket, kind in ((web or [], "web"), (news or [], "news")):
        if not isinstance(bucket, list):
            continue
        for item in bucket:
            if not isinstance(item, dict):
                continue
            contents = item.get("contents") or {}
            highlights = contents.get("highlights") if isinstance(contents, dict) else None
            snippets = highlights or item.get("snippets") or ([item["description"]] if item.get("description") else [])
            hits.append(
                {
                    "kind": kind,
                    "title": item.get("title") or item.get("url") or "Untitled source",
                    "url": item.get("url") or "",
                    "page_age": item.get("page_age"),
                    "favicon_url": item.get("favicon_url"),
                    "highlights": [str(s) for s in (snippets or [])[:3]],
                }
            )
    return hits


def _extract_mcp_hits(mcp_payload: dict[str, Any]) -> list[dict[str, Any]]:
    result = mcp_payload.get("result") or {}
    if result.get("isError"):
        msg = " ".join(
            str(b.get("text") or "") for b in (result.get("content") or []) if isinstance(b, dict)
        ).strip()
        raise YouApiError("api.you.com/mcp/free", 429, msg or "MCP tool returned error")
    content = result.get("content") or []
    hits: list[dict[str, Any]] = []
    for block in content:
        if not isinstance(block, dict):
            continue
        txt = block.get("text")
        if not isinstance(txt, str):
            continue
        if txt.strip().startswith("Error: Rate limited"):
            raise YouApiError("api.you.com/mcp/free", 429, txt.strip())
        try:
            parsed = json.loads(txt)
            if isinstance(parsed, dict):
                hits.extend(_normalize_search_hits(parsed))
                continue
        except json.JSONDecodeError:
            pass
        if txt.strip():
            hits.append(
                {
                    "kind": "web",
                    "title": "You.com Free MCP Search Result",
                    "url": "https://you.com",
                    "page_age": None,
                    "favicon_url": None,
                    "highlights": [txt.strip()[:600]],
                }
            )
    return hits


class EdithOrchestrator:
    """Runs Search + Knowledge, Contents, Research (JSON schema), Finance Research, and Answer APIs."""

    def __init__(self, store: EdithStore, client: YouClient, cache_ttl_seconds: int = 3600) -> None:
        self.store = store
        self.client = client
        self.cache_ttl_seconds = cache_ttl_seconds

    async def stream_scan(self, req: ScanRequest) -> AsyncGenerator[dict[str, Any], None]:
        """Yield live HUD progress frames ending in a final `complete` dossier event."""
        target = req.target_name.strip()
        org = req.organization.strip() if req.organization else None
        cache_key = self.store.make_cache_key(
            target,
            org,
            req.research_effort,
            req.include_finance,
            self.client.has_key,
            context_hint=req.context_hint,
            seed_url=req.seed_url,
        )

        if not req.force_refresh:
            cached = self.store.get_cached_dossier(cache_key, self.cache_ttl_seconds)
            if cached:
                yield {"event": "stage", "api": "cache", "status": "hit", "label": "Loaded cached You.com dossier"}
                yield {"event": "complete", "payload": {**cached, "cached": True}}
                return

        steps: list[dict[str, Any]] = []
        raw_traces: dict[str, Any] = {}
        citations: list[dict[str, Any]] = []

        # Mode A: Zero-Key Free MCP Profile fallback (real live You.com search without API key)
        if not self.client.has_key:
            yield {"event": "stage", "api": "mcp_free", "status": "running", "label": "Querying You.com Free MCP (you-search)..."}
            q = f"{target} {org or ''} {req.context_hint or ''} bio news recent".strip()
            hits: list[dict[str, Any]] = []
            try:
                mcp_data, ms = await self.client.mcp_free_search(q, count=6)
                raw_traces["mcp_free"] = mcp_data
                hits = _extract_mcp_hits(mcp_data)
                steps.append({"api": "Free MCP (you-search)", "endpoint": "api.you.com/mcp?profile=free", "status": "fallback_mcp", "latency_ms": ms})
                self.store.record_usage("mcp_free", None)
                yield {"event": "stage", "api": "mcp_free", "status": "done", "latency_ms": ms, "count": len(hits)}
            except Exception as exc:
                steps.append({"api": "Free MCP (you-search)", "endpoint": "api.you.com/mcp?profile=free", "status": "error", "latency_ms": 0.0, "detail": str(exc)})
                yield {"event": "stage", "api": "mcp_free", "status": "error", "detail": str(exc)}

            for step_name, ep in (
                ("Contents API", "ydc-index.io/v1/contents"),
                ("Research API (JSON)", "api.you.com/v1/research"),
                ("Finance Research API", "api.you.com/v1/finance_research"),
            ):
                steps.append({"api": step_name, "endpoint": ep, "status": "skipped", "latency_ms": 0.0, "detail": "Set YDC_API_KEY in backend/.env to unlock"})

            dossier = {
                "full_name": target,
                "headline_role": org or "Public Subject (Limited MCP Preview)",
                "organization": org or "Unknown",
                "location_or_affiliation": "Add YDC_API_KEY for full Research JSON synthesis",
                "executive_summary": (
                    " ".join(hits[0]["highlights"][:2]) if hits and hits[0]["highlights"]
                    else "Live You.com Free MCP returned source links. Add YDC_API_KEY for structured Research & Finance synthesis."
                ),
                "verified_profiles": [
                    {"platform": urlparse(h["url"]).hostname or "web", "handle_or_title": h["title"], "url": h["url"]}
                    for h in hits[:4] if h.get("url")
                ],
                "recent_moves": [
                    {
                        "date_or_period": (h.get("page_age") or "Recent")[:10],
                        "headline": h["title"],
                        "summary": " ".join(h["highlights"][:2]) or "Source discovered via You.com Free MCP.",
                        "source_url": h["url"],
                    }
                    for h in hits[:4] if h.get("url")
                ],
                "conversation_starters": [
                    f"Reference public profile highlights discovered for {target}.",
                    "Configure YDC_API_KEY ($10 starter credit) to unlock deep cited conversation hooks.",
                ],
                "credibility_signals": [
                    {
                        "signal_type": "live_mcp_fallback",
                        "assessment": "Running on free MCP profile (you-search only). No YDC_API_KEY configured yet.",
                        "source_url": "https://you.com/platform",
                    }
                ],
            }
            payload = {
                "mode": "free_mcp",
                "target_name": target,
                "organization": org,
                "recognition_mode": req.recognition_mode,
                "match_confidence": req.match_confidence,
                "dossier": dossier,
                "finance": None,
                "knowledge_cards": [],
                "search_hits": hits,
                "extracted_pages": [],
                "citations": [{"title": h["title"], "url": h["url"], "snippet": " ".join(h["highlights"][:1])} for h in hits if h.get("url")],
                "steps": steps,
                "usage_summary": self.store.usage_summary(),
                "raw_traces": raw_traces,
                "cached": False,
            }
            self.store.put_cached_dossier(cache_key, payload)
            yield {"event": "complete", "payload": payload}
            return

        # Mode B: Full 5-API You.com Pipeline
        org_vars = _org_variants(org)
        if org:
            alt_slug = org_vars[1] if len(org_vars) > 1 and org_vars[1] != org.lower() else ""
            search_q = f'"{target}" ("{org}"' + (f' OR "{alt_slug}"' if alt_slug else "") + f') {req.context_hint or ""}'.strip()
        else:
            search_q = f'"{target}" {req.context_hint or "biography role recent"}'.strip()
        yield {"event": "stage", "api": "search", "status": "running", "label": f"Searching You.com for {target}" + (f" @ {org}" if org else "") + "..."}

        search_hits: list[dict[str, Any]] = []
        knowledge_cards: list[dict[str, Any]] = []

        async def _do_search():
            return await self.client.web_search(search_q, count=6, extraction_mode="highlights", knowledge="core")

        async def _do_company_knowledge():
            if not org:
                return None
            return await self.client.web_search(f"{org} stock market valuation latest news", count=3, extraction_mode="highlights", knowledge="core")

        search_res, company_k_res = await asyncio.gather(_do_search(), _do_company_knowledge(), return_exceptions=True)

        if isinstance(search_res, BaseException):
            steps.append({"api": "Web Search API", "endpoint": "ydc-index.io/v1/search", "status": "error", "latency_ms": 0.0, "detail": str(search_res)})
            yield {"event": "stage", "api": "search", "status": "error", "detail": str(search_res)}
        else:
            s_data, s_ms, s_usage = search_res
            raw_traces["search"] = s_data
            search_hits = _normalize_search_hits(s_data)
            if isinstance(s_data.get("knowledge"), dict):
                knowledge_cards.append(s_data["knowledge"])
            steps.append({"api": "Web Search API", "endpoint": "ydc-index.io/v1/search", "status": "ok", "latency_ms": s_ms, "usage": s_usage})
            self.store.record_usage("search", s_usage)
            matched_hits = [h for h in search_hits if _hit_matches_disambiguator(h, org, req.context_hint)]
            yield {
                "event": "stage",
                "api": "search",
                "status": "done",
                "latency_ms": s_ms,
                "count": len(search_hits),
                "preview_hits": (matched_hits or search_hits)[:4],
            }

        if isinstance(company_k_res, tuple):
            ck_data, ck_ms, ck_usage = company_k_res
            raw_traces["search_knowledge"] = ck_data
            if isinstance(ck_data.get("knowledge"), dict):
                knowledge_cards.append(ck_data["knowledge"])
            self.store.record_usage("search_knowledge", ck_usage)

        # Stage 2: Contents API on top readable public URLs matching target disambiguator (+ optional visual seed_url)
        extract_urls = _pick_extractable_urls(search_hits, limit=2, org=org, hint=req.context_hint)
        if req.seed_url and req.seed_url.startswith(("http://", "https://")) and req.seed_url not in extract_urls:
            extract_urls = [req.seed_url, *extract_urls][:2]
        extracted_pages: list[dict[str, Any]] = []
        if extract_urls:
            yield {"event": "stage", "api": "contents", "status": "running", "label": f"Extracting clean Markdown via Contents API ({len(extract_urls)} sources)..."}
            try:
                c_items, c_ms, c_usage = await self.client.contents(extract_urls, formats=["markdown", "metadata"])
                raw_traces["contents"] = c_items
                for item in c_items:
                    md = str(item.get("markdown") or "")
                    extracted_pages.append(
                        {
                            "url": item.get("url") or "",
                            "title": item.get("title") or item.get("url") or "",
                            "markdown_excerpt": md[:1800],
                            "char_count": len(md),
                        }
                    )
                steps.append({"api": "Contents API", "endpoint": "ydc-index.io/v1/contents", "status": "ok", "latency_ms": c_ms, "usage": c_usage})
                self.store.record_usage("contents", c_usage)
                yield {"event": "stage", "api": "contents", "status": "done", "latency_ms": c_ms, "count": len(extracted_pages)}
            except Exception as exc:
                steps.append({"api": "Contents API", "endpoint": "ydc-index.io/v1/contents", "status": "error", "latency_ms": 0.0, "detail": str(exc)})
                yield {"event": "stage", "api": "contents", "status": "error", "detail": str(exc)}
        else:
            detail_msg = (
                f"No non-walled URLs matched affiliation '{org}'"
                if org and search_hits
                else "No candidate URLs from Search"
            )
            steps.append({"api": "Contents API", "endpoint": "ydc-index.io/v1/contents", "status": "skipped", "latency_ms": 0.0, "detail": detail_msg})

        # Stage 3: Research API (structured JSON schema) + Finance Research API concurrently
        relevant_hits = [h for h in search_hits if _hit_matches_disambiguator(h, org, req.context_hint)]
        context_snippets = "\n".join(
            f"- {p['title']} ({p['url']}): {p['markdown_excerpt'][:500]}"
            for p in extracted_pages
        ) or "\n".join(
            f"- {h['title']} ({h['url']}): {' '.join(h['highlights'][:2])}"
            for h in (relevant_hits[:4] if relevant_hits else [])
        )
        disambig_note = ""
        if org or req.context_hint:
            disambig_note = (
                f" STRICT DISAMBIGUATION RULE: Multiple people share the name '{target}'. "
                f"ONLY return facts verified for the specific '{target}' affiliated with '{org or req.context_hint}' "
                f"(also matching handles/slugs like {', '.join(_org_variants(org)) or req.context_hint}). "
                f"NEVER substitute or merge facts from a different namesake at a different university or company. "
                f"If no verified public sources match this exact affiliation, explicitly state in executive_summary that "
                f"no verified public footprint matched '{target}' + '{org or req.context_hint}', and leave recent_moves/profiles empty rather than guessing a namesake."
            )
        research_prompt = (
            f"Build an accurate, strictly cited public executive OSINT dossier for '{target}'"
            + (f" (specifically affiliated with '{org}')" if org else "")
            + (f". Context hint: {req.context_hint}." if req.context_hint else ".")
            + disambig_note
            + " Focus strictly on publicly available professional roles, verified public links, dated 2025-2026 milestones/news, smart meeting conversation starters, and any public credibility signals.\n\n"
            + (f"Verified affiliation source excerpts:\n{context_snippets}" if context_snippets else "No pre-verified excerpts matched the exact affiliation; verify strictly via search before reporting.")
        )

        yield {"event": "stage", "api": "research", "status": "running", "label": "Synthesizing cited JSON dossier via Research & Finance APIs..."}

        async def _do_research():
            return await self.client.research(research_prompt, effort=req.research_effort, output_schema=DOSSIER_OUTPUT_SCHEMA)

        async def _do_finance():
            if not req.include_finance or not org:
                return None
            fin_prompt = (
                f"Provide concise live financial, valuation, recent earnings/funding catalysts, and risk factors for '{org}' "
                f"(context: leadership/executive brief on {target})."
            )
            return await self.client.finance_research(fin_prompt, effort="lite", output_schema=FINANCE_OUTPUT_SCHEMA)

        res_out, fin_out = await asyncio.gather(_do_research(), _do_finance(), return_exceptions=True)

        dossier: dict[str, Any] = {
            "full_name": target,
            "headline_role": org or "Public Subject",
            "organization": org or "Unknown",
            "location_or_affiliation": "See live citations",
            "executive_summary": "",
            "verified_profiles": [],
            "recent_moves": [],
            "conversation_starters": [],
            "credibility_signals": [],
        }
        if isinstance(res_out, BaseException):
            steps.append({"api": "Research API (JSON)", "endpoint": "api.you.com/v1/research", "status": "error", "latency_ms": 0.0, "detail": str(res_out)})
            yield {"event": "stage", "api": "research", "status": "error", "detail": str(res_out)}
        else:
            r_data, r_ms, r_usage = res_out
            raw_traces["research"] = r_data
            output_obj = r_data.get("output") or {}
            content = output_obj.get("content")
            if isinstance(content, dict):
                dossier = content
            elif isinstance(content, str):
                try:
                    dossier = json.loads(content)
                except json.JSONDecodeError:
                    dossier["executive_summary"] = content
            for src in output_obj.get("sources") or []:
                if isinstance(src, dict) and src.get("url"):
                    citations.append({"title": src.get("title") or src["url"], "url": src["url"], "snippet": src.get("snippet") or ""})
            steps.append({"api": "Research API (JSON)", "endpoint": "api.you.com/v1/research", "status": "ok", "latency_ms": r_ms, "usage": r_usage})
            self.store.record_usage("research", r_usage)
            yield {"event": "stage", "api": "research", "status": "done", "latency_ms": r_ms}

        finance_data: dict[str, Any] | None = None
        if fin_out is None:
            steps.append({"api": "Finance Research API", "endpoint": "api.you.com/v1/finance_research", "status": "skipped", "latency_ms": 0.0, "detail": "No organization specified or finance disabled"})
        elif isinstance(fin_out, BaseException):
            steps.append({"api": "Finance Research API", "endpoint": "api.you.com/v1/finance_research", "status": "error", "latency_ms": 0.0, "detail": str(fin_out)})
            yield {"event": "stage", "api": "finance_research", "status": "error", "detail": str(fin_out)}
        else:
            f_data, f_ms, f_usage = fin_out
            raw_traces["finance_research"] = f_data
            f_out = f_data.get("output") or {}
            f_content = f_out.get("content")
            if isinstance(f_content, dict):
                finance_data = f_content
            for src in f_out.get("sources") or []:
                if isinstance(src, dict) and src.get("url"):
                    citations.append({"title": src.get("title") or src["url"], "url": src["url"], "snippet": src.get("snippet") or ""})
            steps.append({"api": "Finance Research API", "endpoint": "api.you.com/v1/finance_research", "status": "ok", "latency_ms": f_ms, "usage": f_usage})
            self.store.record_usage("finance_research", f_usage)
            yield {"event": "stage", "api": "finance_research", "status": "done", "latency_ms": f_ms}

        # Deduplicate citations cleanly across Search + Research + Finance
        seen_urls = {c["url"] for c in citations if c.get("url")}
        for h in search_hits:
            if h.get("url") and h["url"] not in seen_urls:
                seen_urls.add(h["url"])
                citations.append({"title": h["title"], "url": h["url"], "snippet": " ".join(h["highlights"][:1])})

        # Check if returned dossier actually matches requested organization / disambiguator
        disambiguation_warning: str | None = None
        if org:
            dossier_blob = json.dumps(dossier).lower()
            if not any(v in dossier_blob for v in _org_variants(org) if len(v) >= 3):
                disambiguation_warning = (
                    f"Namesake warning: returned web data does not verify affiliation with '{org}'. "
                    f"Add a GitHub handle, website, or city in Context Hint to disambiguate common names."
                )

        payload = {
            "mode": "full_live",
            "target_name": target,
            "organization": org,
            "disambiguation_warning": disambiguation_warning,
            "recognition_mode": req.recognition_mode,
            "match_confidence": req.match_confidence,
            "dossier": dossier,
            "finance": finance_data,
            "knowledge_cards": knowledge_cards,
            "search_hits": search_hits,
            "extracted_pages": extracted_pages,
            "citations": citations,
            "steps": steps,
            "usage_summary": self.store.usage_summary(),
            "raw_traces": raw_traces,
            "cached": False,
        }
        self.store.put_cached_dossier(cache_key, payload)
        yield {"event": "complete", "payload": payload}

    async def run_scan(self, req: ScanRequest) -> dict[str, Any]:
        final_payload: dict[str, Any] | None = None
        async for ev in self.stream_scan(req):
            if ev.get("event") == "complete":
                final_payload = ev["payload"]
        return final_payload or {"error": "No scan result generated"}

    async def ask_followup(self, req: FollowUpRequest) -> dict[str, Any]:
        full_q = f"Regarding {req.target_name}" + (f" ({req.organization})" if req.organization else "") + f": {req.question}"
        if not self.client.has_key:
            mcp_data, ms = await self.client.mcp_free_search(full_q, count=5)
            hits = _extract_mcp_hits(mcp_data)
            self.store.record_usage("mcp_free", None)
            return {
                "mode": "free_mcp",
                "answer": " ".join(hits[0]["highlights"][:2]) if hits and hits[0]["highlights"] else "No highlights returned.",
                "citations": [{"title": h["title"], "url": h["url"], "excerpts": h["highlights"]} for h in hits],
                "latency_ms": ms,
                "usage_summary": self.store.usage_summary(),
            }
        try:
            ans, ms, usage = await self.client.answer(full_q, freshness="year")
            self.store.record_usage("answer", usage)
            return {
                "mode": "answer_api",
                "answer": ans.get("answer") or "",
                "citations": ans.get("citations") or [],
                "latency_ms": ms,
                "usage": usage,
                "usage_summary": self.store.usage_summary(),
            }
        except YouApiError as exc:
            return {"mode": "error", "error": str(exc), "answer": "", "citations": [], "latency_ms": 0.0}

    async def verify_claim(self, req: VerifyClaimRequest) -> dict[str, Any]:
        q = (f"Fact-check this claim about {req.target_name}: " if req.target_name else "Fact-check this claim: ") + f'"{req.claim}". State whether live evidence supports, disputes, or contradicts it, citing dates and sources.'
        if not self.client.has_key:
            mcp_data, ms = await self.client.mcp_free_search(f"{req.target_name or ''} {req.claim}".strip(), count=5)
            hits = _extract_mcp_hits(mcp_data)
            return {
                "mode": "free_mcp",
                "verdict": "Evidence Retrieved (Add YDC_API_KEY for Answer synthesis)",
                "analysis": " ".join(hits[0]["highlights"][:2]) if hits and hits[0]["highlights"] else "Search results gathered below.",
                "citations": [{"title": h["title"], "url": h["url"], "excerpts": h["highlights"]} for h in hits],
                "latency_ms": ms,
            }
        ans, ms, usage = await self.client.answer(q, freshness="year")
        self.store.record_usage("answer_verify", usage)
        text = str(ans.get("answer") or "")
        low = text.lower()
        verdict = "VERIFIED" if any(k in low for k in ("confirmed", "supported", "accurate", "true")) else ("DISPUTED" if any(k in low for k in ("false", "misleading", "contradict", "no evidence", "incorrect")) else "MIXED / CONTEXT NEEDED")
        return {
            "mode": "answer_api",
            "verdict": verdict,
            "analysis": text,
            "citations": ans.get("citations") or [],
            "latency_ms": ms,
            "usage": usage,
            "usage_summary": self.store.usage_summary(),
        }

    async def assistant_chat(self, req: AssistantRequest) -> dict[str, Any]:
        """Full personal digital assistant mode routing general, URL, finance, and vision-context queries."""
        msg = req.message.strip()
        low = msg.lower()
        urls = re.findall(r"https?://[^\s<>()\"']+", msg)

        # Inject active optical target context if the user refers to the locked subject or asks "what do you think / about them"
        refers_to_subject = bool(
            req.active_target_name
            and (
                re.search(r"\b(?:this person|they|them|their|he|him|his|she|her|locked target|this guy|company)\b", low)
                or req.active_target_name.lower() in low
            )
        )
        ctx_prefix = ""
        if refers_to_subject and req.active_target_name:
            ctx_prefix = (
                f"[Active E.D.I.T.H. Visual Lock Context: {req.active_target_name}"
                + (f" ({req.active_organization})" if req.active_organization else "")
                + (f" — {req.active_summary[:240]}" if req.active_summary else "")
                + "] "
            )
        elif req.history:
            last_turn = req.history[-1]
            ctx_prefix = f"[Prior context: {last_turn.role}: {last_turn.content[:140]}] "

        def _answer_query(extra: str = "") -> str:
            q_part = " ".join(msg.split())
            if len(q_part) >= 395:
                return q_part[:395]
            budget = 395 - len(q_part) - 1
            head = " ".join(f"{ctx_prefix}{extra}".split())
            if head and budget > 16:
                return f"{head[:budget]} {q_part}"
            return q_part

        if not self.client.has_key:
            mcp_data, ms = await self.client.mcp_free_search(f"{req.active_target_name or ''} {msg}".strip() if refers_to_subject else msg, count=5)
            hits = _extract_mcp_hits(mcp_data)
            self.store.record_usage("mcp_free", None)
            return {
                "route": "Free MCP (you-search)",
                "answer": " ".join(hits[0]["highlights"][:2]) if hits and hits[0]["highlights"] else "No live highlights returned.",
                "citations": [{"title": h["title"], "url": h["url"], "excerpts": h["highlights"]} for h in hits],
                "knowledge": None,
                "latency_ms": ms,
                "usage_summary": self.store.usage_summary(),
            }

        # Route 1: URL inspection -> Contents API + Answer API
        if urls and req.mode in ("auto", "fast"):
            try:
                c_items, c_ms, c_usage = await self.client.contents(urls[:2], formats=["markdown", "metadata"])
                self.store.record_usage("assistant_contents", c_usage)
                extracted = "\n".join(
                    f"Source {it.get('url')}: {str(it.get('markdown') or '')[:220]}"
                    for it in c_items
                )
                ans, a_ms, a_usage = await self.client.answer(
                    _answer_query(f"Page context: {extracted}"),
                    freshness="month",
                )
                self.store.record_usage("assistant_answer", a_usage)
                cits = list(ans.get("citations") or [])
                for it in c_items:
                    if it.get("url"):
                        cits.insert(0, {"source": it.get("title") or it["url"], "url": it["url"], "excerpts": [str(it.get("markdown") or "")[:240]]})
                return {
                    "route": "Contents + Answer API",
                    "answer": ans.get("answer") or "",
                    "citations": cits[:8],
                    "knowledge": None,
                    "latency_ms": round(c_ms + a_ms, 1),
                    "usage_summary": self.store.usage_summary(),
                }
            except Exception:
                pass

        # Route 2: Finance / Stock / Market / Crypto / Earnings -> Search(knowledge="core") + Finance Research
        is_finance = req.mode == "finance" or (
            req.mode == "auto"
            and bool(re.search(r"\b(?:stock|ticker|share price|market cap|valuation|earnings|revenue|crypto|bitcoin|nasdaq|nyse|funding|ipo|forecast)\b", low))
        )
        if is_finance:
            s_task = self.client.web_search(msg, count=4, extraction_mode="highlights", knowledge="core")
            f_task = self.client.finance_research(f"{ctx_prefix}{msg}", effort="lite")
            s_res, f_res = await asyncio.gather(s_task, f_task, return_exceptions=True)
            knowledge_obj = None
            total_ms = 0.0
            cits: list[dict[str, Any]] = []
            if isinstance(s_res, tuple):
                s_data, s_ms, s_usage = s_res
                total_ms += s_ms
                self.store.record_usage("assistant_search", s_usage)
                if isinstance(s_data.get("knowledge"), dict):
                    knowledge_obj = s_data["knowledge"]
                for h in _normalize_search_hits(s_data)[:4]:
                    if h.get("url"):
                        cits.append({"source": h["title"], "url": h["url"], "excerpts": h["highlights"]})
            answer_txt = ""
            if isinstance(f_res, tuple):
                f_data, f_ms, f_usage = f_res
                total_ms += f_ms
                self.store.record_usage("assistant_finance", f_usage)
                out = f_data.get("output") or {}
                c = out.get("content")
                answer_txt = c if isinstance(c, str) else json.dumps(c, indent=2)
                for src in out.get("sources") or []:
                    if isinstance(src, dict) and src.get("url"):
                        cits.insert(0, {"source": src.get("title") or src["url"], "url": src["url"], "excerpts": []})
            if not answer_txt:
                ans, a_ms, a_usage = await self.client.answer(_answer_query(), freshness="week")
                total_ms += a_ms
                self.store.record_usage("assistant_answer", a_usage)
                answer_txt = str(ans.get("answer") or "")
                cits = (ans.get("citations") or []) + cits
            return {
                "route": "Search Knowledge + Finance Research",
                "answer": answer_txt,
                "citations": cits[:10],
                "knowledge": knowledge_obj,
                "latency_ms": round(total_ms, 1),
                "usage_summary": self.store.usage_summary(),
            }

        # Route 3: Deep multi-step research / comparison
        is_deep = req.mode == "deep" or (
            req.mode == "auto"
            and bool(re.search(r"\b(?:compare|versus|vs\.?|deep dive|comprehensive|pros and cons|architecture|timeline|analyze)\b", low))
        )
        if is_deep:
            r_data, r_ms, r_usage = await self.client.research(f"{ctx_prefix}{msg}", effort="standard")
            self.store.record_usage("assistant_research", r_usage)
            out = r_data.get("output") or {}
            cits = [
                {"source": src.get("title") or src["url"], "url": src["url"], "excerpts": []}
                for src in (out.get("sources") or [])
                if isinstance(src, dict) and src.get("url")
            ]
            content = out.get("content")
            return {
                "route": "Research API (standard)",
                "answer": content if isinstance(content, str) else json.dumps(content, indent=2),
                "citations": cits[:10],
                "knowledge": None,
                "latency_ms": r_ms,
                "usage_summary": self.store.usage_summary(),
            }

        # Route 4: Fast Jarvis/EDITH conversational Answer API
        ans, a_ms, a_usage = await self.client.answer(_answer_query(), freshness="month")
        self.store.record_usage("assistant_answer", a_usage)
        return {
            "route": "Answer API (fast)",
            "answer": str(ans.get("answer") or ""),
            "citations": ans.get("citations") or [],
            "knowledge": None,
            "latency_ms": a_ms,
            "usage_summary": self.store.usage_summary(),
        }
