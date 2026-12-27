"""Async HTTP client wrapping all 5 You.com APIs plus the unauthenticated free MCP profile."""

from __future__ import annotations

import json
import os
import time
from typing import Any

import httpx


YDC_INDEX_HOST = "https://ydc-index.io"
YOU_API_HOST = "https://api.you.com"


class YouApiError(Exception):
    """Raised when a You.com endpoint returns an unexpected HTTP or payload failure."""

    def __init__(self, endpoint: str, status_code: int, message: str) -> None:
        super().__init__(f"{endpoint} failed ({status_code}): {message}")
        self.endpoint = endpoint
        self.status_code = status_code
        self.message = message


def _parse_usage_header(headers: httpx.Headers) -> dict[str, Any] | None:
    raw = headers.get("X-YDC-Usage") or headers.get("x-ydc-usage")
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {"raw": parsed}
    except json.JSONDecodeError:
        return {"raw": raw}


class YouClient:
    """Unified async client for Web Search, Contents, Answer, Research, Finance Research, and Free MCP."""

    def __init__(self, api_key: str | None = None) -> None:
        self.api_key = (api_key if api_key is not None else os.getenv("YDC_API_KEY", "")).strip()

    @property
    def has_key(self) -> bool:
        return bool(self.api_key)

    async def _post_json(
        self,
        url: str,
        payload: dict[str, Any],
        timeout: float = 30.0,
        headers_extra: dict[str, str] | None = None,
    ) -> tuple[dict[str, Any] | list[Any], float, dict[str, Any] | None]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["X-API-Key"] = self.api_key
        if headers_extra:
            headers.update(headers_extra)

        t0 = time.perf_counter()
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            resp = await client.post(url, json=payload, headers=headers)
        latency_ms = round((time.perf_counter() - t0) * 1000, 1)
        usage = _parse_usage_header(resp.headers)

        if resp.status_code >= 400:
            raise YouApiError(url, resp.status_code, resp.text[:400])

        try:
            data = resp.json()
        except ValueError as exc:
            raise YouApiError(url, resp.status_code, f"Invalid JSON response: {exc}") from exc
        return data, latency_ms, usage

    async def web_search(
        self,
        query: str,
        count: int = 6,
        extraction_mode: str | None = "highlights",
        knowledge: str | None = None,
        freshness: str | None = None,
    ) -> tuple[dict[str, Any], float, dict[str, Any] | None]:
        payload: dict[str, Any] = {"query": query, "count": count}
        if knowledge:
            payload["knowledge"] = knowledge
        if freshness:
            payload["freshness"] = freshness
        if extraction_mode:
            payload["extraction"] = {"extraction_mode": extraction_mode}
        data, ms, usage = await self._post_json(f"{YDC_INDEX_HOST}/v1/search", payload, timeout=20.0)
        return (data if isinstance(data, dict) else {"raw": data}), ms, usage

    async def contents(
        self,
        urls: list[str],
        formats: list[str] | None = None,
    ) -> tuple[list[dict[str, Any]], float, dict[str, Any] | None]:
        payload = {
            "urls": urls[:5],
            "formats": formats or ["markdown", "metadata"],
        }
        data, ms, usage = await self._post_json(f"{YDC_INDEX_HOST}/v1/contents", payload, timeout=25.0)
        if isinstance(data, list):
            items = [x for x in data if isinstance(x, dict)]
        elif isinstance(data, dict):
            items = [x for x in data.get("results", []) if isinstance(x, dict)]
        else:
            items = []
        return items, ms, usage

    async def answer(
        self,
        query: str,
        freshness: str | None = "month",
    ) -> tuple[dict[str, Any], float, dict[str, Any] | None]:
        # You.com /v1/answer enforces max 400 characters on `query`.
        safe_query = " ".join(query.split())[:395]
        payload: dict[str, Any] = {"query": safe_query, "safesearch": "moderate"}
        if freshness:
            payload["freshness"] = freshness
        data, ms, usage = await self._post_json(f"{YOU_API_HOST}/v1/answer", payload, timeout=25.0)
        return (data if isinstance(data, dict) else {"answer": str(data)}), ms, usage

    async def research(
        self,
        prompt: str,
        effort: str = "standard",
        output_schema: dict[str, Any] | None = None,
    ) -> tuple[dict[str, Any], float, dict[str, Any] | None]:
        # Per You.com docs, output_schema requires at least 'standard' effort on /v1/research.
        effective_effort = "standard" if (output_schema and effort == "lite") else effort
        payload: dict[str, Any] = {
            "input": prompt,
            "research_effort": effective_effort,
        }
        if output_schema:
            payload["output_schema"] = output_schema
        timeout = 95.0 if effective_effort == "standard" else (180.0 if effective_effort == "deep" else 45.0)
        data, ms, usage = await self._post_json(f"{YOU_API_HOST}/v1/research", payload, timeout=timeout)
        return (data if isinstance(data, dict) else {"output": {"content": data}}), ms, usage

    async def finance_research(
        self,
        prompt: str,
        effort: str = "lite",
        output_schema: dict[str, Any] | None = None,
    ) -> tuple[dict[str, Any], float, dict[str, Any] | None]:
        payload: dict[str, Any] = {
            "input": prompt,
            "research_effort": effort,
        }
        if output_schema:
            payload["output_schema"] = output_schema
        data, ms, usage = await self._post_json(f"{YOU_API_HOST}/v1/finance_research", payload, timeout=65.0)
        return (data if isinstance(data, dict) else {"output": {"content": data}}), ms, usage

    async def mcp_free_search(self, query: str, count: int = 5) -> tuple[dict[str, Any], float]:
        """Unauthenticated fallback using You.com's free MCP profile (100 queries/day)."""
        t0 = time.perf_counter()
        url = f"{YOU_API_HOST}/mcp/free"
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        init_payload = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "edith-os", "version": "1.0.0"},
            },
        }
        notif_payload = {
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
        }
        call_payload = {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "you-search",
                "arguments": {"query": query, "count": count},
            },
        }
        async with httpx.AsyncClient(timeout=25.0, follow_redirects=True) as client:
            init_resp = await client.post(url, json=init_payload, headers=headers)
            session_id = init_resp.headers.get("mcp-session-id")
            if session_id:
                headers["mcp-session-id"] = session_id
            await client.post(url, json=notif_payload, headers=headers)
            resp = await client.post(url, json=call_payload, headers=headers)
        ms = round((time.perf_counter() - t0) * 1000, 1)
        if resp.status_code >= 400:
            raise YouApiError(url, resp.status_code, resp.text[:300])

        text = resp.text.strip()
        if not text:
            raise YouApiError(url, resp.status_code, "Empty response body from You.com Free MCP")
        if "data:" in text and not text.startswith("{"):
            events = []
            for line in text.splitlines():
                if line.startswith("data:"):
                    chunk = line[5:].strip()
                    if chunk and chunk != "[DONE]":
                        try:
                            events.append(json.loads(chunk))
                        except json.JSONDecodeError:
                            pass
            data = events[-1] if events else {"raw": text}
        else:
            data = resp.json()
        return data, ms
