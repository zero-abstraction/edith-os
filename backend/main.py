"""FastAPI server for E.D.I.T.H. — Smart-Glasses Live AR OSINT & You.com Intelligence Engine."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .orchestrator import EdithOrchestrator
from .schemas import (
    AssistantRequest,
    FollowUpRequest,
    ScanRequest,
    TargetEnrollRequest,
    TtsRequest,
    VerifyClaimRequest,
    VisualLookupRequest,
)
from .store import EdithStore
from .visual_client import VisualLookupError, run_google_lens_lookup
from .you_client import YouClient


BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

app = FastAPI(title="E.D.I.T.H. OS Intelligence API", version="1.0.0")

origins = [o.strip() for o in os.getenv("EDITH_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

store = EdithStore(BASE_DIR / "data" / "edith.sqlite3")
client = YouClient(os.getenv("YDC_API_KEY", ""))
orchestrator = EdithOrchestrator(
    store=store,
    client=client,
    cache_ttl_seconds=int(os.getenv("EDITH_CACHE_TTL_SECONDS", "3600")),
)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "has_ydc_api_key": client.has_key,
        "has_serpapi_key": bool(os.getenv("SERPAPI_KEY", "").strip()),
        "mode": "full_live" if client.has_key else "free_mcp",
        "usage": store.usage_summary(),
    }


@app.post("/api/visual-lookup")
async def visual_lookup(req: VisualLookupRequest):
    try:
        res, _ = await run_google_lens_lookup(req.image_base64)
        return res
    except VisualLookupError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


@app.get("/api/targets")
async def list_targets():
    return {"targets": store.list_targets()}


@app.post("/api/targets")
async def enroll_target(req: TargetEnrollRequest):
    saved = store.upsert_target(
        name=req.name,
        organization=req.organization,
        role_hint=req.role_hint,
        descriptor=req.descriptor,
        avatar_data_url=req.avatar_data_url,
    )
    return {"target": saved}


@app.delete("/api/targets/{target_id}")
async def remove_target(target_id: str):
    if not store.delete_target(target_id):
        raise HTTPException(status_code=404, detail="Target not found")
    return {"deleted": target_id}


@app.post("/api/scan")
async def scan_target(req: ScanRequest):
    return await orchestrator.run_scan(req)


@app.post("/api/scan/stream")
async def scan_target_stream(req: ScanRequest):
    async def event_gen():
        async for ev in orchestrator.stream_scan(req):
            yield f"data: {json.dumps(ev)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@app.post("/api/followup")
async def followup_question(req: FollowUpRequest):
    return await orchestrator.ask_followup(req)


@app.post("/api/verify-claim")
async def verify_claim(req: VerifyClaimRequest):
    return await orchestrator.verify_claim(req)


@app.post("/api/assistant")
async def assistant_endpoint(req: AssistantRequest):
    return await orchestrator.assistant_chat(req)


def _clean_tts_text(text: str) -> str:
    cleaned = re.sub(r"\[\[\d+\]\]", "", text)
    cleaned = re.sub(r"https?://\S+", "", cleaned)
    cleaned = re.sub(r"[#*_`>|]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:950]


async def synthesize_tts_audio(text: str, voice: str = "en-GB-SoniaNeural", rate: str = "+6%") -> bytes:
    import edge_tts

    comm = edge_tts.Communicate(text, voice=voice, rate=rate)
    chunks: list[bytes] = []
    async for msg in comm.stream():
        if msg.get("type") == "audio" and msg.get("data"):
            chunks.append(msg["data"])
    return b"".join(chunks)


@app.post("/api/tts")
async def tts_endpoint(req: TtsRequest):
    cleaned = _clean_tts_text(req.text)
    if not cleaned:
        raise HTTPException(status_code=400, detail="No speakable text provided.")
    try:
        audio = await synthesize_tts_audio(cleaned, voice=req.voice, rate=req.rate)
        if not audio:
            raise HTTPException(status_code=503, detail="Empty TTS stream.")
        return Response(content=audio, media_type="audio/mpeg")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Neural TTS unavailable: {exc}") from exc
