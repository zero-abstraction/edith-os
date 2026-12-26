"""SQLite persistence for consent/VIP face targets, dossier caching, and API usage stats."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any


DEFAULT_PRESETS = [
    {
        "id": "preset-richard-socher",
        "name": "Richard Socher",
        "organization": "You.com",
        "role_hint": "CEO & Co-Founder, You.com",
    },
    {
        "id": "preset-jensen-huang",
        "name": "Jensen Huang",
        "organization": "NVIDIA",
        "role_hint": "Co-Founder & CEO, NVIDIA",
    },
    {
        "id": "preset-sam-altman",
        "name": "Sam Altman",
        "organization": "OpenAI",
        "role_hint": "CEO, OpenAI",
    },
    {
        "id": "preset-satya-nadella",
        "name": "Satya Nadella",
        "organization": "Microsoft",
        "role_hint": "Chairman & CEO, Microsoft",
    },
]


class EdithStore:
    """Thread-safe lightweight SQLite store for E.D.I.T.H. state."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()
        self._seed_presets()

    def _init_schema(self) -> None:
        with self.conn:
            self.conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS targets (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    organization TEXT,
                    role_hint TEXT,
                    descriptor_json TEXT NOT NULL,
                    avatar_data_url TEXT,
                    is_preset INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS dossier_cache (
                    cache_key TEXT PRIMARY KEY,
                    response_json TEXT NOT NULL,
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS usage_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    api TEXT NOT NULL,
                    cost_usd REAL NOT NULL DEFAULT 0.0,
                    created_at REAL NOT NULL
                );
                """
            )

    def _seed_presets(self) -> None:
        existing = self.conn.execute("SELECT COUNT(*) FROM targets").fetchone()[0]
        if existing > 0:
            return
        now = time.time()
        with self.conn:
            for item in DEFAULT_PRESETS:
                self.conn.execute(
                    "INSERT INTO targets (id, name, organization, role_hint, descriptor_json, avatar_data_url, is_preset, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
                    (
                        item["id"],
                        item["name"],
                        item["organization"],
                        item["role_hint"],
                        "[]",
                        None,
                        now,
                    ),
                )

    def list_targets(self) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT id, name, organization, role_hint, descriptor_json, avatar_data_url, is_preset, created_at "
            "FROM targets ORDER BY is_preset ASC, created_at DESC"
        ).fetchall()
        out = []
        for r in rows:
            out.append(
                {
                    "id": r["id"],
                    "name": r["name"],
                    "organization": r["organization"],
                    "role_hint": r["role_hint"],
                    "descriptor": json.loads(r["descriptor_json"] or "[]"),
                    "avatar_data_url": r["avatar_data_url"],
                    "is_preset": bool(r["is_preset"]),
                    "created_at": r["created_at"],
                }
            )
        return out

    def upsert_target(
        self,
        name: str,
        organization: str | None,
        role_hint: str | None,
        descriptor: list[float],
        avatar_data_url: str | None,
    ) -> dict[str, Any]:
        tid = f"target-{uuid.uuid4().hex[:10]}"
        now = time.time()
        with self.conn:
            self.conn.execute(
                "INSERT INTO targets (id, name, organization, role_hint, descriptor_json, avatar_data_url, is_preset, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
                (
                    tid,
                    name.strip(),
                    organization.strip() if organization else None,
                    role_hint.strip() if role_hint else None,
                    json.dumps(descriptor),
                    avatar_data_url,
                    now,
                ),
            )
        return {
            "id": tid,
            "name": name.strip(),
            "organization": organization.strip() if organization else None,
            "role_hint": role_hint.strip() if role_hint else None,
            "descriptor": descriptor,
            "avatar_data_url": avatar_data_url,
            "is_preset": False,
            "created_at": now,
        }

    def delete_target(self, target_id: str) -> bool:
        with self.conn:
            cur = self.conn.execute("DELETE FROM targets WHERE id=?", (target_id,))
        return cur.rowcount > 0

    @staticmethod
    def make_cache_key(
        target_name: str,
        organization: str | None,
        research_effort: str,
        include_finance: bool,
        has_api_key: bool,
        context_hint: str | None = None,
        seed_url: str | None = None,
    ) -> str:
        raw = json.dumps(
            [
                "edith-v2",
                target_name.strip().lower(),
                (organization or "").strip().lower(),
                (context_hint or "").strip().lower(),
                (seed_url or "").strip(),
                research_effort,
                include_finance,
                has_api_key,
            ]
        )
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def get_cached_dossier(self, key: str, ttl_seconds: int) -> dict[str, Any] | None:
        row = self.conn.execute(
            "SELECT response_json, created_at FROM dossier_cache WHERE cache_key=?",
            (key,),
        ).fetchone()
        if not row:
            return None
        if time.time() - float(row["created_at"]) > ttl_seconds:
            return None
        try:
            return json.loads(row["response_json"])
        except json.JSONDecodeError:
            return None

    def put_cached_dossier(self, key: str, data: dict[str, Any]) -> None:
        with self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO dossier_cache (cache_key, response_json, created_at) VALUES (?, ?, ?)",
                (key, json.dumps(data), time.time()),
            )

    def record_usage(self, api: str, usage: dict[str, Any] | None) -> None:
        cost = 0.0
        if isinstance(usage, dict):
            for k in ("estimated_cost_usd", "total_cost_usd", "cost_usd", "cost"):
                val = usage.get(k)
                if isinstance(val, (int, float)):
                    cost = float(val)
                    break
        with self.conn:
            self.conn.execute(
                "INSERT INTO usage_log (api, cost_usd, created_at) VALUES (?, ?, ?)",
                (api, cost, time.time()),
            )

    def usage_summary(self) -> dict[str, Any]:
        row = self.conn.execute(
            "SELECT COUNT(*) AS calls, COALESCE(SUM(cost_usd), 0.0) AS total_usd FROM usage_log"
        ).fetchone()
        return {
            "total_calls": int(row["calls"]),
            "estimated_spent_usd": round(float(row["total_usd"]), 6),
        }
