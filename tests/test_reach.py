"""Tests for the opt-in Check Reach lookup."""

from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.services.reach import check_reach, normalize_corescope_url

ANALYZER = {
    "packets": [
        {
            "paths": [
                {
                    "hops": ["7dd5", "d64f", "51da"],
                    "observers": [{"observer": "AA", "iata": "bru"}],
                },
                {"hops": None, "observers": [{"observer": "bb", "iata": "LGG"}, {"iata": ""}]},
            ]
        }
    ]
}
CORESCOPE = {
    "observations": [
        {
            "observer_id": "aa ",
            "observer_iata": "BRU",
            "path_json": '["7DD5","D64F","BEC0","CEE7"]',
        },
        {"observer_id": "CC", "observer_iata": "MST", "path_json": "not json"},
    ]
}


async def test_check_reach_merges_and_dedupes_sources():
    with patch("app.services.reach._fetch", AsyncMock(side_effect=[ANALYZER, CORESCOPE])):
        reach = await check_reach("A4E5", analyzer=True, corescope_url="https://cs.example")
    assert reach.packet_hash == "a4e5"
    assert reach.observer_count == 3  # AA/aa deduped, blank id dropped
    assert reach.regions == ["BRU", "LGG", "MST"]
    assert reach.max_hops == 4
    assert reach.sources == ["MeshCore Analyzer", "CoreScope"] and reach.warnings == []


async def test_check_reach_one_failed_source_warns_all_failed_raises():
    boom = httpx.ConnectError("down")
    with patch("app.services.reach._fetch", AsyncMock(side_effect=[boom, {}])):
        reach = await check_reach("ab", analyzer=True, corescope_url="https://cs.example")
    assert reach.observer_count == 0 and reach.warnings == ["MeshCore Analyzer unavailable"]

    with patch("app.services.reach._fetch", AsyncMock(side_effect=[boom])):
        with pytest.raises(RuntimeError):
            await check_reach("ab", analyzer=True, corescope_url="")


def test_normalize_corescope_url():
    assert normalize_corescope_url("  ") == ""
    assert normalize_corescope_url("on8ar.eu/") == "https://on8ar.eu"
    with pytest.raises(ValueError):
        normalize_corescope_url("ftp://x")
