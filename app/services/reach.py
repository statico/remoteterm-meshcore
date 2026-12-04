"""Opt-in lookup of who else on the internet-connected mesh heard a packet.

Queries public packet collectors (MeshCore Analyzer and/or a CoreScope
instance) by packet hash. Nothing but the hash leaves this server.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any

import httpx

from app.models import PacketReach
from app.services.ollama_summary import OllamaConfigError, normalize_ollama_base_url

logger = logging.getLogger(__name__)

ANALYZER_URL = "https://meshcore-analyzer.eu/api/packets"
REACH_TIMEOUT_SECONDS = 15.0
_HEADERS = {"User-Agent": "RemoteTerm-MeshCore/Reach"}

# One observation: (observer id, IATA region code, hop count).
Observation = tuple[str, str, int]


def normalize_corescope_url(url: str | None) -> str:
    """Empty stays empty (off); a bare host gets https://."""
    cleaned = (url or "").strip().rstrip("/")
    if not cleaned:
        return ""
    if "://" not in cleaned:
        cleaned = f"https://{cleaned}"
    try:
        return normalize_ollama_base_url(cleaned)
    except OllamaConfigError as exc:
        raise ValueError(str(exc).replace("Ollama", "CoreScope")) from exc


def analyzer_observations(body: Any) -> list[Observation]:
    out: list[Observation] = []
    for packet in (body or {}).get("packets") or []:
        for path in packet.get("paths") or []:
            hops = len(path.get("hops") or [])
            for obs in path.get("observers") or []:
                out.append((str(obs.get("observer") or ""), str(obs.get("iata") or ""), hops))
    return out


def corescope_observations(body: Any) -> list[Observation]:
    out: list[Observation] = []
    for obs in (body or {}).get("observations") or []:
        try:
            hops = len(json.loads(obs.get("path_json") or "[]"))
        except (TypeError, ValueError):
            hops = 0
        out.append((str(obs.get("observer_id") or ""), str(obs.get("observer_iata") or ""), hops))
    return out


def merge_observations(observations: list[Observation]) -> dict[str, Any]:
    observers = {oid.strip().lower() for oid, _, _ in observations if oid.strip()}
    regions = sorted({iata.strip().upper() for _, iata, _ in observations if iata.strip()})
    max_hops = max((hops for _, _, hops in observations), default=0)
    return {"observer_count": len(observers), "regions": regions, "max_hops": max_hops}


async def _fetch(client: httpx.AsyncClient, url: str, params: dict | None = None) -> Any:
    response = await client.get(url, params=params)
    if response.status_code == 404:
        return {}
    response.raise_for_status()
    return response.json()


async def check_reach(packet_hash: str, *, analyzer: bool, corescope_url: str) -> PacketReach:
    """Query each enabled source; one failing source becomes a warning, all failing raises."""
    h = packet_hash.lower()
    sources: dict[str, tuple[str, dict | None, Any]] = {}
    if analyzer:
        sources["MeshCore Analyzer"] = (
            ANALYZER_URL,
            {"hash": h, "expand": "paths"},
            analyzer_observations,
        )
    if corescope_url:
        sources["CoreScope"] = (f"{corescope_url}/api/packets/{h}", None, corescope_observations)
    if not sources:
        raise ValueError("No reach sources are enabled")

    async with httpx.AsyncClient(
        timeout=REACH_TIMEOUT_SECONDS, headers=_HEADERS, follow_redirects=True
    ) as client:
        results = await asyncio.gather(
            *(_fetch(client, url, params) for url, params, _ in sources.values()),
            return_exceptions=True,
        )

    observations: list[Observation] = []
    ok: list[str] = []
    warnings: list[str] = []
    for (name, (_, _, parse)), result in zip(sources.items(), results, strict=True):
        if isinstance(result, BaseException):
            logger.warning("Reach lookup via %s failed: %s", name, result)
            warnings.append(f"{name} unavailable")
            continue
        try:
            observations += parse(result)
        except (AttributeError, TypeError) as exc:
            logger.warning("Reach lookup via %s returned unexpected data: %s", name, exc)
            warnings.append(f"{name} returned unexpected data")
            continue
        ok.append(name)
    if not ok:
        raise RuntimeError("; ".join(warnings))

    return PacketReach(
        packet_hash=h,
        sources=ok,
        warnings=warnings,
        checked_at=int(time.time()),
        **merge_observations(observations),
    )
