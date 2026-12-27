"""Unit and API tests for E.D.I.T.H. backend orchestrator, schemas, and fallback paths."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.main import app, client, orchestrator, store
from backend.schemas import DOSSIER_OUTPUT_SCHEMA, FINANCE_OUTPUT_SCHEMA


def test_output_schemas_follow_you_strict_rules():
    def check_node(node: dict):
        if node.get("type") == "object":
            assert node.get("additionalProperties") is False
            props = node.get("properties", {})
            assert set(node.get("required", [])) == set(props.keys())
            for v in props.values():
                check_node(v)
        elif node.get("type") == "array":
            check_node(node.get("items", {}))

    check_node(DOSSIER_OUTPUT_SCHEMA)
    check_node(FINANCE_OUTPUT_SCHEMA)


def test_health_and_target_enrollment_crud():
    with TestClient(app) as c:
        h = c.get("/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"

        listed = c.get("/api/targets")
        assert listed.status_code == 200
        assert len(listed.json()["targets"]) >= 4

        created = c.post(
            "/api/targets",
            json={
                "name": "Demo Volunteer",
                "organization": "Acme Robotics",
                "role_hint": "Founder",
                "descriptor": [0.1] * 128,
            },
        )
        assert created.status_code == 200
        tid = created.json()["target"]["id"]

        deleted = c.delete(f"/api/targets/{tid}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] == tid


def test_full_five_api_pipeline_mocked(monkeypatch):
    async def fake_search(query, count=6, extraction_mode="highlights", knowledge=None, freshness=None):
        return (
            {
                "results": {
                    "web": [
                        {
                            "title": "Ada Lovelace Bio",
                            "url": "https://example.org/ada",
                            "page_age": "2026-10-01T00:00:00",
                            "contents": {"highlights": ["Pioneer of analytical computing."]},
                        }
                    ],
                    "news": [],
                },
                "knowledge": {"ticker": "ACME", "price": "142.50"},
            },
            120.0,
            {"estimated_cost_usd": 0.005},
        )

    async def fake_contents(urls, formats=None):
        return (
            [{"url": urls[0], "title": "Ada Lovelace Bio", "markdown": "# Ada\nAnalytical Engine leader."}],
            210.0,
            {"estimated_cost_usd": 0.002},
        )

    async def fake_research(prompt, effort="standard", output_schema=None):
        assert effort == "standard"
        assert output_schema is DOSSIER_OUTPUT_SCHEMA
        return (
            {
                "output": {
                    "content": {
                        "full_name": "Ada Lovelace",
                        "headline_role": "Chief Architect",
                        "organization": "Analytical Engines",
                        "location_or_affiliation": "London",
                        "executive_summary": "Computing pioneer.",
                        "verified_profiles": [{"platform": "Web", "handle_or_title": "Ada Bio", "url": "https://example.org/ada"}],
                        "recent_moves": [{"date_or_period": "2026-10", "headline": "Keynote", "summary": "Delivered keynote.", "source_url": "https://example.org/ada"}],
                        "conversation_starters": ["Ask about symbolic computation."],
                        "credibility_signals": [{"signal_type": "verified", "assessment": "Confirmed primary bio.", "source_url": "https://example.org/ada"}],
                    },
                    "sources": [{"title": "Ada Bio", "url": "https://example.org/ada"}],
                }
            },
            850.0,
            {"estimated_cost_usd": 0.01},
        )

    async def fake_finance(prompt, effort="lite", output_schema=None):
        return (
            {
                "output": {
                    "content": {
                        "company_name": "Analytical Engines",
                        "ticker_or_stage": "ACME (Public)",
                        "market_summary": "Strong compute demand.",
                        "key_catalysts": ["Next-gen engine launch"],
                        "risk_factors": ["Supply constraints"],
                    },
                    "sources": [{"title": "Market Report", "url": "https://example.org/finance"}],
                }
            },
            640.0,
            {"estimated_cost_usd": 0.01},
        )

    async def fake_answer(query, freshness="month"):
        return (
            {"answer": "She published the first algorithm[[1]].", "citations": [{"source": "Ada Bio", "url": "https://example.org/ada", "excerpts": ["first algorithm"]}]},
            180.0,
            {"estimated_cost_usd": 0.004},
        )

    monkeypatch.setattr(client, "api_key", "ydc-test-key")
    monkeypatch.setattr(client, "web_search", fake_search)
    monkeypatch.setattr(client, "contents", fake_contents)
    monkeypatch.setattr(client, "research", fake_research)
    monkeypatch.setattr(client, "finance_research", fake_finance)
    monkeypatch.setattr(client, "answer", fake_answer)

    with TestClient(app) as c:
        res = c.post(
            "/api/scan",
            json={
                "target_name": "Ada Lovelace",
                "organization": "Analytical Engines",
                "recognition_mode": "face_match",
                "match_confidence": 0.96,
                "force_refresh": True,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["mode"] == "full_live"
        assert body["dossier"]["full_name"] == "Ada Lovelace"
        assert body["finance"]["ticker_or_stage"] == "ACME (Public)"
        assert len(body["knowledge_cards"]) >= 1
        assert {s["api"] for s in body["steps"]} == {
            "Web Search API",
            "Contents API",
            "Research API (JSON)",
            "Finance Research API",
        }

        fu = c.post(
            "/api/followup",
            json={"target_name": "Ada Lovelace", "organization": "Analytical Engines", "question": "What did she publish?"},
        )
        assert fu.status_code == 200
        assert "first algorithm" in fu.json()["answer"]

        vc = c.post(
            "/api/verify-claim",
            json={"target_name": "Ada Lovelace", "claim": "Published the first algorithm"},
        )
        assert vc.status_code == 200
        assert "citations" in vc.json()


def test_visual_lookup_and_disambiguation_guard(monkeypatch):
    from backend.visual_client import parse_lens_matches

    parsed = parse_lens_matches(
        {
            "knowledge_graph": [{"title": "Jensen Huang", "subtitle": "CEO of NVIDIA", "link": "https://en.wikipedia.org/wiki/Jensen_Huang"}],
            "visual_matches": [{"title": "Jensen Huang - NVIDIA Newsroom", "link": "https://nvidianews.nvidia.com/jensen", "source": "NVIDIA"}],
        }
    )
    assert parsed["candidates"][0]["name"] == "Jensen Huang"
    assert parsed["candidates"][1]["link"] == "https://nvidianews.nvidia.com/jensen"

    async def fake_lens(image_base64: str, api_key=None):
        return (
            {
                "image_id": "img-123",
                "latency_ms": 420.0,
                "candidates": parsed["candidates"],
                "google_lens_url": "https://lens.google.com/demo",
            },
            420.0,
        )

    monkeypatch.setattr("backend.main.run_google_lens_lookup", fake_lens)
    with TestClient(app) as c:
        r = c.post("/api/visual-lookup", json={"image_base64": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ=="})
        assert r.status_code == 200
        assert r.json()["image_id"] == "img-123"
        assert r.json()["candidates"][0]["name"] == "Jensen Huang"


def test_assistant_chat_routing(monkeypatch):
    seen_queries: list[str] = []

    async def fake_search(query, count=6, extraction_mode="highlights", knowledge=None, freshness=None):
        seen_queries.append(f"search:{query}")
        return (
            {
                "results": {
                    "web": [
                        {
                            "title": "NVDA Quote",
                            "url": "https://example.org/nvda",
                            "contents": {"highlights": ["NVIDIA trading strong."]},
                        }
                    ],
                    "news": [],
                },
                "knowledge": {"ticker": "NVDA", "price": "188.20"},
            },
            95.0,
            {"estimated_cost_usd": 0.005},
        )

    async def fake_contents(urls, formats=None):
        seen_queries.append(f"contents:{urls[0]}")
        return (
            [{"url": urls[0], "title": "Example Brief", "markdown": "# Page\nKey architectural highlights."}],
            130.0,
            {"estimated_cost_usd": 0.002},
        )

    async def fake_research(prompt, effort="standard", output_schema=None):
        seen_queries.append(f"research:{prompt}")
        return (
            {
                "output": {
                    "content": "Comparison summary from Research API.",
                    "sources": [{"title": "Arch Benchmark", "url": "https://example.org/arch"}],
                }
            },
            410.0,
            {"estimated_cost_usd": 0.01},
        )

    async def fake_finance(prompt, effort="lite", output_schema=None):
        seen_queries.append(f"finance:{prompt}")
        return (
            {
                "output": {
                    "content": "NVDA revenue growth led by Blackwell demand.",
                    "sources": [{"title": "Earnings Wire", "url": "https://example.org/earnings"}],
                }
            },
            320.0,
            {"estimated_cost_usd": 0.008},
        )

    async def fake_answer(query, freshness="month"):
        seen_queries.append(f"answer:{query}")
        return (
            {
                "answer": "Live Answer API response[[1]].",
                "citations": [{"source": "Live Source", "url": "https://example.org/live", "excerpts": ["verified fact"]}],
            },
            115.0,
            {"estimated_cost_usd": 0.004},
        )

    monkeypatch.setattr(client, "api_key", "ydc-test-key")
    monkeypatch.setattr(client, "web_search", fake_search)
    monkeypatch.setattr(client, "contents", fake_contents)
    monkeypatch.setattr(client, "research", fake_research)
    monkeypatch.setattr(client, "finance_research", fake_finance)
    monkeypatch.setattr(client, "answer", fake_answer)

    with TestClient(app) as c:
        fast = c.post(
            "/api/assistant",
            json={
                "message": "What is this person working on?",
                "active_target_name": "Divyanshu Jha",
                "active_organization": "Manav Rachna University",
                "active_summary": "AI/ML student building vision systems. " * 20,
                "mode": "auto",
            },
        )
        assert fast.status_code == 200
        assert fast.json()["route"] == "Answer API (fast)"
        answer_calls = [q for q in seen_queries if q.startswith("answer:")]
        assert any("Active E.D.I.T.H. Visual Lock Context: Divyanshu Jha" in q for q in answer_calls)
        assert all(len(q.removeprefix("answer:")) <= 400 for q in answer_calls)

        url_res = c.post(
            "/api/assistant",
            json={"message": "Summarize https://example.org/docs", "mode": "auto"},
        )
        assert url_res.status_code == 200
        assert url_res.json()["route"] == "Contents + Answer API"

        fin_res = c.post(
            "/api/assistant",
            json={"message": "What is NVDA stock price and earnings outlook?", "mode": "auto"},
        )
        assert fin_res.status_code == 200
        fin_body = fin_res.json()
        assert fin_body["route"] == "Search Knowledge + Finance Research"
        assert fin_body["knowledge"]["ticker"] == "NVDA"

        deep_res = c.post(
            "/api/assistant",
            json={"message": "Compare Cloudflare Workers vs AWS Lambda", "mode": "auto"},
        )
        assert deep_res.status_code == 200
        assert deep_res.json()["route"] == "Research API (standard)"


def test_tts_endpoint_and_text_cleanup(monkeypatch):
    captured: dict[str, str] = {}

    async def fake_synth(text: str, voice: str = "en-GB-SoniaNeural", rate: str = "+6%") -> bytes:
        captured["text"] = text
        captured["voice"] = voice
        return b"ID3FAKEAUDIO"

    monkeypatch.setattr("backend.main.synthesize_tts_audio", fake_synth)
    with TestClient(app) as c:
        res = c.post(
            "/api/tts",
            json={
                "text": "## Status Update [[1]] Check https://example.com for details!",
                "voice": "en-GB-RyanNeural",
            },
        )
        assert res.status_code == 200
        assert res.headers["content-type"].startswith("audio/mpeg")
        assert res.content == b"ID3FAKEAUDIO"
        assert "Status Update Check for details!" == captured["text"]
        assert captured["voice"] == "en-GB-RyanNeural"


