"""Pydantic schemas and strict You.com output_schema JSON contracts for E.D.I.T.H."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


RecognitionMode = Literal["face_match", "visual_lens", "ocr_badge", "voice", "manual", "preset"]
EffortTier = Literal["lite", "standard", "deep"]


class ScanRequest(BaseModel):
    target_name: str = Field(..., min_length=1, max_length=140)
    organization: str | None = Field(default=None, max_length=140)
    context_hint: str | None = Field(default=None, max_length=300)
    seed_url: str | None = Field(default=None, max_length=500)
    match_confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    recognition_mode: RecognitionMode = "manual"
    research_effort: EffortTier = "standard"
    include_finance: bool = True
    force_refresh: bool = False


class VisualLookupRequest(BaseModel):
    image_base64: str = Field(..., min_length=20, max_length=800_000)


class FollowUpRequest(BaseModel):
    target_name: str = Field(..., min_length=1, max_length=140)
    organization: str | None = Field(default=None, max_length=140)
    question: str = Field(..., min_length=2, max_length=500)


class VerifyClaimRequest(BaseModel):
    target_name: str | None = Field(default=None, max_length=140)
    claim: str = Field(..., min_length=5, max_length=600)


class AssistantHistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=2500)


class AssistantRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=1200)
    history: list[AssistantHistoryItem] = Field(default_factory=list, max_length=12)
    active_target_name: str | None = Field(default=None, max_length=140)
    active_organization: str | None = Field(default=None, max_length=140)
    active_summary: str | None = Field(default=None, max_length=1500)
    mode: Literal["auto", "fast", "deep", "finance"] = "auto"


TtsVoice = Literal[
    "en-GB-SoniaNeural",
    "en-GB-RyanNeural",
    "en-US-JennyNeural",
    "en-US-GuyNeural",
    "en-IN-NeerjaNeural",
]


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1800)
    voice: TtsVoice = "en-GB-SoniaNeural"
    rate: str = Field(default="+6%", pattern=r"^[+-]\d{1,2}%$")


class TargetEnrollRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    organization: str | None = Field(default=None, max_length=120)
    role_hint: str | None = Field(default=None, max_length=140)
    descriptor: list[float] = Field(default_factory=list)
    avatar_data_url: str | None = Field(default=None, max_length=500_000)


class ApiStepMetric(BaseModel):
    api: str
    endpoint: str
    status: Literal["ok", "skipped", "fallback_mcp", "error"]
    latency_ms: float
    usage: dict[str, Any] | None = None
    detail: str | None = None


# Strict You.com Research API schema (all objects set additionalProperties=False and require all keys)
DOSSIER_OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "full_name": {"type": "string"},
        "headline_role": {"type": "string"},
        "organization": {"type": "string"},
        "location_or_affiliation": {"type": "string"},
        "executive_summary": {"type": "string"},
        "verified_profiles": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "platform": {"type": "string"},
                    "handle_or_title": {"type": "string"},
                    "url": {"type": "string"},
                },
                "required": ["platform", "handle_or_title", "url"],
                "additionalProperties": False,
            },
        },
        "recent_moves": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "date_or_period": {"type": "string"},
                    "headline": {"type": "string"},
                    "summary": {"type": "string"},
                    "source_url": {"type": "string"},
                },
                "required": ["date_or_period", "headline", "summary", "source_url"],
                "additionalProperties": False,
            },
        },
        "conversation_starters": {
            "type": "array",
            "items": {"type": "string"},
        },
        "credibility_signals": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "signal_type": {"type": "string"},
                    "assessment": {"type": "string"},
                    "source_url": {"type": "string"},
                },
                "required": ["signal_type", "assessment", "source_url"],
                "additionalProperties": False,
            },
        },
    },
    "required": [
        "full_name",
        "headline_role",
        "organization",
        "location_or_affiliation",
        "executive_summary",
        "verified_profiles",
        "recent_moves",
        "conversation_starters",
        "credibility_signals",
    ],
    "additionalProperties": False,
}


FINANCE_OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "company_name": {"type": "string"},
        "ticker_or_stage": {"type": "string"},
        "market_summary": {"type": "string"},
        "key_catalysts": {
            "type": "array",
            "items": {"type": "string"},
        },
        "risk_factors": {
            "type": "array",
            "items": {"type": "string"},
        },
    },
    "required": [
        "company_name",
        "ticker_or_stage",
        "market_summary",
        "key_catalysts",
        "risk_factors",
    ],
    "additionalProperties": False,
}
