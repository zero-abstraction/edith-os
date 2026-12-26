"""SerpAPI Image Upload + Google Lens visual reverse-lookup client for unknown faces."""

from __future__ import annotations

import base64
import os
import re
import time
from typing import Any

import httpx


SERPAPI_IMAGE_URL = "https://serpapi.com/image"
SERPAPI_SEARCH_URL = "https://serpapi.com/search.json"


class VisualLookupError(Exception):
    """Raised when SerpAPI Image Upload or Google Lens lookup fails."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(f"Visual lookup failed ({status_code}): {message}")
        self.status_code = status_code
        self.message = message


def decode_image_bytes(image_base64: str) -> tuple[bytes, str]:
    raw = image_base64.strip()
    mime = "image/jpeg"
    if raw.startswith("data:") and "," in raw:
        header, raw = raw.split(",", 1)
        if "image/png" in header:
            mime = "image/png"
        elif "image/webp" in header:
            mime = "image/webp"
    data = base64.b64decode(raw)
    if len(data) > 500_000:
        raise VisualLookupError(413, f"Image exceeds SerpAPI 500 KB limit ({len(data)} bytes)")
    return data, mime


def _clean_candidate_name(title: str) -> str:
    cleaned = re.split(r"\s+(?:-|–|—|\||·|::)\s+", title.strip())[0]
    cleaned = re.sub(r"\s*\([^)]*\)\s*$", "", cleaned).strip()
    return cleaned[:100]


def parse_lens_matches(payload: dict[str, Any]) -> dict[str, Any]:
    candidates: list[dict[str, Any]] = []
    seen_links: set[str] = set()

    for kg in payload.get("knowledge_graph") or []:
        if not isinstance(kg, dict):
            continue
        title = str(kg.get("title") or "").strip()
        subtitle = str(kg.get("subtitle") or "").strip()
        link = str(kg.get("link") or "").strip()
        if title:
            candidates.append(
                {
                    "kind": "knowledge_graph",
                    "name": _clean_candidate_name(title),
                    "organization": subtitle or None,
                    "title": f"{title} ({subtitle})" if subtitle else title,
                    "source": "Google Knowledge Graph",
                    "link": link,
                    "thumbnail": kg.get("thumbnail"),
                }
            )
            if link:
                seen_links.add(link)

    for bucket_key in ("exact_matches", "visual_matches"):
        for item in payload.get(bucket_key) or []:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or "").strip()
            link = str(item.get("link") or "").strip()
            source = str(item.get("source") or "").strip()
            if not title or (link and link in seen_links):
                continue
            if link:
                seen_links.add(link)
            candidates.append(
                {
                    "kind": bucket_key,
                    "name": _clean_candidate_name(title),
                    "organization": source or None,
                    "title": title,
                    "source": source,
                    "link": link,
                    "thumbnail": item.get("thumbnail"),
                }
            )
            if len(candidates) >= 8:
                break
        if len(candidates) >= 8:
            break

    return {
        "candidates": candidates,
        "google_lens_url": (payload.get("search_metadata") or {}).get("google_lens_url"),
    }


async def run_google_lens_lookup(
    image_base64: str,
    api_key: str | None = None,
) -> tuple[dict[str, Any], float]:
    """Upload JPEG/PNG frame to SerpAPI /image and query engine=google_lens."""
    key = (api_key if api_key is not None else os.getenv("SERPAPI_KEY", "")).strip()
    if not key:
        raise VisualLookupError(400, "SERPAPI_KEY is not configured in backend/.env")

    img_bytes, mime = decode_image_bytes(image_base64)
    ext = "png" if mime == "image/png" else ("webp" if mime == "image/webp" else "jpg")
    t0 = time.perf_counter()

    async with httpx.AsyncClient(timeout=35.0, follow_redirects=True) as client:
        up = await client.post(
            SERPAPI_IMAGE_URL,
            files={"image": (f"frame.{ext}", img_bytes, mime)},
            data={"api_key": key},
        )
        if up.status_code >= 400:
            raise VisualLookupError(up.status_code, f"SerpAPI /image upload failed: {up.text[:300]}")
        up_json = up.json()
        image_id = up_json.get("image_id")
        if not image_id:
            raise VisualLookupError(502, f"SerpAPI /image did not return image_id: {up_json}")

        lens_resp = await client.get(
            SERPAPI_SEARCH_URL,
            params={
                "engine": "google_lens",
                "image_id": image_id,
                "type": "all",
                "hl": "en",
                "api_key": key,
            },
        )
        if lens_resp.status_code >= 400:
            raise VisualLookupError(lens_resp.status_code, f"SerpAPI google_lens failed: {lens_resp.text[:300]}")
        lens_json = lens_resp.json()

    latency_ms = round((time.perf_counter() - t0) * 1000, 1)
    parsed = parse_lens_matches(lens_json)
    return {
        "image_id": image_id,
        "latency_ms": latency_ms,
        **parsed,
    }, latency_ms
