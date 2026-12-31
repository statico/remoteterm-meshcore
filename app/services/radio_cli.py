"""Run CLI commands on the locally connected companion radio.

Commands and replies can carry secrets (``get wifi.pwd``, ``set pin``), so
nothing here may log their text: ``GET /api/debug`` returns recent log lines.
"""

import asyncio
import logging

from meshcore.packets import PacketType

logger = logging.getLogger(__name__)

# Companion firmware 1.18.0 reports version code 14.
FIRMWARE_VER_LOCAL_CLI = 14
CMD_RUN_CLI_COMMAND = 66
RESP_CODE_CLI_REPLY = 29

# Firmware copies the arguments of "set radio " (10 bytes) into a 132-byte
# buffer without a length check, so anything longer can corrupt its memory.
MAX_CLI_COMMAND_BYTES = 141
CLI_REPLY_TIMEOUT_S = 10.0

# These take effect before the firmware can answer.
_NO_REPLY_COMMANDS = frozenset({"reboot", "poweroff", "shutdown"})


class LocalCliRejectedError(RuntimeError):
    """The radio answered the CLI frame with an error."""


def firmware_supports_local_cli(fw_ver: int | None) -> bool:
    return fw_ver is not None and fw_ver >= FIRMWARE_VER_LOCAL_CLI


def _strip_prefix(command: str) -> str:
    """Drop leading spaces and the optional ``xx|`` tag, as the firmware does."""
    command = command.lstrip(" ")
    return command[3:] if len(command) > 4 and command[2] == "|" else command


def changes_settings(command: str) -> bool:
    return _strip_prefix(command).startswith("set ")


async def run_local_cli_command(mc, command: str) -> str | None:
    """Send *command* to the connected radio and return its reply.

    Returns None when no reply came. The caller must hold the radio operation
    lock, so an error frame seen while waiting belongs to this command.
    """
    frame = bytes([CMD_RUN_CLI_COMMAND]) + command.encode("utf-8")
    logger.info("Running a CLI command on the local radio")

    if _strip_prefix(command) in _NO_REPLY_COMMANDS:
        await mc.commands.send(frame)
        return None

    # ponytail: the pinned meshcore 2.3.7 drops reply code 29, so catch it here.
    # Use mc.commands.run_cli_command() once the pin moves to 2.3.9 or later.
    reader = mc._reader
    original_handle_rx = reader.handle_rx
    reply: asyncio.Future[str] = asyncio.get_running_loop().create_future()

    async def handle_rx(data: bytearray) -> None:
        if data and data[0] == RESP_CODE_CLI_REPLY:
            if not reply.done():
                reply.set_result(bytes(data[1:]).decode("utf-8", "replace"))
            return
        if data and data[0] == PacketType.ERROR.value and not reply.done():
            reply.set_exception(LocalCliRejectedError("The radio rejected the command"))
        await original_handle_rx(data)

    reader.handle_rx = handle_rx
    try:
        await mc.commands.send(frame)
        return await asyncio.wait_for(reply, CLI_REPLY_TIMEOUT_S)
    except TimeoutError:
        return None
    finally:
        reader.handle_rx = original_handle_rx
