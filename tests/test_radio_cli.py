"""Tests for running CLI commands on the locally connected radio."""

import logging
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

from app.models import CommandRequest
from app.radio import radio_manager
from app.routers.radio import send_radio_command
from app.services import radio_cli
from app.services.radio_cli import (
    LocalCliRejectedError,
    changes_settings,
    firmware_supports_local_cli,
    run_local_cli_command,
)


class FakeRadio:
    """Feeds *frames* through the reader, as a connection does, on each send."""

    def __init__(self, *frames: bytes):
        self.seen: list[bytes] = []
        self._reader = MagicMock()
        self._reader.handle_rx = self.library_handle_rx = AsyncMock()
        self.commands = MagicMock()
        self.commands.send_appstart = AsyncMock()
        self.commands.send_device_query = AsyncMock(
            return_value=MagicMock(payload={"path_hash_mode": 2})
        )

        async def send(data):
            self.seen.append(data)
            for frame in frames:
                await self._reader.handle_rx(bytearray(frame))

        self.commands.send = send


@pytest.fixture
def connected(monkeypatch):
    """Route send_radio_command() to a FakeRadio with the given firmware code."""

    def _connect(mc, fw_ver=14):
        @asynccontextmanager
        async def operation(*_args, **_kwargs):
            yield mc

        monkeypatch.setattr(radio_manager, "firmware_ver_code", fw_ver)
        monkeypatch.setattr(radio_manager, "path_hash_mode", 0)
        monkeypatch.setattr(radio_manager, "radio_operation", operation)
        return patch("app.routers.radio.radio_manager.require_connected", return_value=mc)

    return _connect


@pytest.mark.asyncio
async def test_returns_reply_and_passes_other_frames_to_the_library():
    mc = FakeRadio(b"\x88push", b"\x1d> 22")

    assert await run_local_cli_command(mc, "get tx") == "> 22"

    assert mc.seen == [b"\x42get tx"]
    mc.library_handle_rx.assert_awaited_once_with(bytearray(b"\x88push"))
    assert mc._reader.handle_rx is mc.library_handle_rx


@pytest.mark.asyncio
async def test_error_frame_raises_and_restores_reader():
    mc = FakeRadio(b"\x01\x01")

    with pytest.raises(LocalCliRejectedError):
        await run_local_cli_command(mc, "x")

    assert mc._reader.handle_rx is mc.library_handle_rx


@pytest.mark.asyncio
async def test_timeout_returns_none_and_restores_reader(monkeypatch):
    monkeypatch.setattr(radio_cli, "CLI_REPLY_TIMEOUT_S", 0.01)
    mc = FakeRadio()

    assert await run_local_cli_command(mc, "get tx") is None
    assert mc._reader.handle_rx is mc.library_handle_rx


@pytest.mark.asyncio
@pytest.mark.parametrize("command", ["reboot", " poweroff", "ab|shutdown"])
async def test_commands_without_a_reply_do_not_wait(command, monkeypatch):
    monkeypatch.setattr(radio_cli.asyncio, "wait_for", AsyncMock(side_effect=AssertionError))
    mc = FakeRadio()

    assert await run_local_cli_command(mc, command) is None
    assert mc.seen == [b"\x42" + command.encode()]


@pytest.mark.asyncio
async def test_secrets_are_not_logged(caplog, connected):
    caplog.set_level(logging.DEBUG)
    mc = FakeRadio(b"\x1d> hunter2")

    with connected(mc):
        response = await send_radio_command(CommandRequest(command="set wifi.pwd hunter2"))

    assert response.response == "> hunter2"
    assert "hunter2" not in caplog.text


@pytest.mark.asyncio
async def test_set_refreshes_cached_settings_and_get_does_not(connected):
    mc = FakeRadio(b"\x1dOK")

    with connected(mc):
        await send_radio_command(CommandRequest(command="get path.hash.mode"))
        mc.commands.send_appstart.assert_not_awaited()

        await send_radio_command(CommandRequest(command="set path.hash.mode 2"))

    mc.commands.send_appstart.assert_awaited_once()
    assert radio_manager.path_hash_mode == 2


@pytest.mark.asyncio
async def test_failed_refresh_still_returns_the_reply(connected):
    mc = FakeRadio(b"\x1dOK")
    mc.commands.send_appstart.side_effect = RuntimeError("gone")

    with connected(mc):
        response = await send_radio_command(CommandRequest(command="set tx 20"))

    assert response.response == "OK"


@pytest.mark.asyncio
@pytest.mark.parametrize("fw_ver", [None, 13])
async def test_old_firmware_is_refused_without_sending(connected, fw_ver):
    mc = FakeRadio()

    with connected(mc, fw_ver), pytest.raises(HTTPException) as exc:
        await send_radio_command(CommandRequest(command="ver"))

    assert exc.value.status_code == 400
    assert mc.seen == []


@pytest.mark.asyncio
async def test_length_limit_counts_utf8_bytes(connected):
    mc = FakeRadio(b"\x1dOK")

    with connected(mc):
        await send_radio_command(CommandRequest(command="x" * 141))
        with pytest.raises(HTTPException) as exc:
            await send_radio_command(CommandRequest(command="é" * 71))

    assert exc.value.status_code == 422
    assert len(mc.seen) == 1


def test_command_and_firmware_checks():
    assert changes_settings("  set tx 20") and changes_settings("ab|set tx 20")
    assert not changes_settings("get tx")
    assert firmware_supports_local_cli(14)
    assert not firmware_supports_local_cli(13)
