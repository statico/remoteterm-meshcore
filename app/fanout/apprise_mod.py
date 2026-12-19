"""Fanout module for Apprise push notifications."""

from __future__ import annotations

import asyncio
import logging
import re
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit

from app.fanout.base import FanoutModule, get_fanout_message_text
from app.path_utils import split_path_hex

logger = logging.getLogger(__name__)

_MAX_SEND_ATTEMPTS = 3
_RETRY_DELAY_S = 2

DEFAULT_BODY_FORMAT_DM = "**DM:** {sender_name}: {text} **via:** [{hops_backticked}]"
DEFAULT_BODY_FORMAT_CHANNEL = (
    "**{channel_name}:** {sender_name}: {text} **via:** [{hops_backticked}]"
)
_DEFAULT_BODY_FORMAT_DM_NO_PATH = "**DM:** {sender_name}: {text}"
_DEFAULT_BODY_FORMAT_CHANNEL_NO_PATH = "**{channel_name}:** {sender_name}: {text}"

# Plain-text variants (no markdown formatting)
DEFAULT_BODY_FORMAT_DM_PLAIN = "DM: {sender_name}: {text} via: [{hops}]"
DEFAULT_BODY_FORMAT_CHANNEL_PLAIN = "{channel_name}: {sender_name}: {text} via: [{hops}]"
_DEFAULT_BODY_FORMAT_DM_NO_PATH_PLAIN = "DM: {sender_name}: {text}"
_DEFAULT_BODY_FORMAT_CHANNEL_NO_PATH_PLAIN = "{channel_name}: {sender_name}: {text}"

# Variables available for user format strings
FORMAT_VARIABLES = (
    "type",
    "text",
    "sender_name",
    "sender_key",
    "channel_name",
    "conversation_key",
    "hops",
    "hops_backticked",
    "hop_count",
    "rssi",
    "snr",
)


def _parse_urls(raw: str) -> list[str]:
    """Split multi-line URL string into individual URLs."""
    return [line.strip() for line in raw.splitlines() if line.strip()]


def _normalize_discord_url(url: str) -> str:
    """Add avatar=no to Discord URLs to suppress identity override."""
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    host = parts.netloc.lower()

    is_discord = scheme in ("discord", "discords") or (
        scheme in ("http", "https")
        and host in ("discord.com", "discordapp.com")
        and parts.path.lower().startswith("/api/webhooks/")
    )
    if not is_discord:
        return url

    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query["avatar"] = "no"
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def _compute_hops(data: dict) -> tuple[str, str, int]:
    """Extract hop info from message data. Returns (hops, hops_backticked, hop_count)."""
    paths = data.get("paths")
    if paths and isinstance(paths, list) and len(paths) > 0:
        first_path = paths[0] if isinstance(paths[0], dict) else {}
        path_str = first_path.get("path", "")
        path_len = first_path.get("path_len")
    else:
        path_str = None
        path_len = None

    if path_str is None or path_str.strip() == "":
        return ("direct", "`direct`", 0)

    path_str = path_str.strip().lower()
    hop_count = path_len if isinstance(path_len, int) else len(path_str) // 2
    hops = split_path_hex(path_str, hop_count)
    if not hops:
        return ("direct", "`direct`", 0)

    return (
        ", ".join(hops),
        ", ".join(f"`{h}`" for h in hops),
        len(hops),
    )


def _build_template_vars(data: dict) -> dict[str, str]:
    """Build the variable dict for format string substitution."""
    hops_raw, hops_bt, hop_count = _compute_hops(data)

    paths = data.get("paths")
    rssi = ""
    snr = ""
    if paths and isinstance(paths, list) and len(paths) > 0:
        first_path = paths[0] if isinstance(paths[0], dict) else {}
        rssi_val = first_path.get("rssi")
        snr_val = first_path.get("snr")
        if rssi_val is not None:
            rssi = str(rssi_val)
        if snr_val is not None:
            snr = str(snr_val)

    return {
        "type": data.get("type", ""),
        "text": get_fanout_message_text(data),
        "sender_name": data.get("sender_name") or "Unknown",
        "sender_key": data.get("sender_key") or "",
        "channel_name": data.get("channel_name") or data.get("conversation_key", "channel"),
        "conversation_key": data.get("conversation_key", ""),
        "hops": hops_raw,
        "hops_backticked": hops_bt,
        "hop_count": str(hop_count),
        "rssi": rssi,
        "snr": snr,
    }


_TEMPLATE_VAR_RE = re.compile(r"\{(\w+)\}")


def _apply_format(fmt: str, variables: dict[str, str]) -> str:
    """Apply template variables in a single pass to avoid re-expanding substituted values."""
    return _TEMPLATE_VAR_RE.sub(lambda m: variables.get(m.group(1), m.group(0)), fmt)


def _format_body(
    data: dict,
    *,
    body_format_dm: str | None = None,
    body_format_channel: str | None = None,
    markdown: bool = True,
) -> str:
    """Build a notification body from message data using format strings."""
    if body_format_dm is None:
        body_format_dm = DEFAULT_BODY_FORMAT_DM if markdown else DEFAULT_BODY_FORMAT_DM_PLAIN
    if body_format_channel is None:
        body_format_channel = (
            DEFAULT_BODY_FORMAT_CHANNEL if markdown else DEFAULT_BODY_FORMAT_CHANNEL_PLAIN
        )
    variables = _build_template_vars(data)
    msg_type = data.get("type", "")
    fmt = body_format_dm if msg_type == "PRIV" else body_format_channel
    try:
        return _apply_format(fmt, variables)
    except Exception:
        logger.warning("Apprise format string error, falling back to default")
        if markdown:
            default = DEFAULT_BODY_FORMAT_DM if msg_type == "PRIV" else DEFAULT_BODY_FORMAT_CHANNEL
        else:
            default = (
                DEFAULT_BODY_FORMAT_DM_PLAIN
                if msg_type == "PRIV"
                else DEFAULT_BODY_FORMAT_CHANNEL_PLAIN
            )
        return _apply_format(default, variables)


def _send_sync(urls_raw: str, body: str, *, preserve_identity: bool, markdown: bool = True) -> bool:
    """Send notification synchronously via Apprise. Returns True on success."""
    import apprise as apprise_lib
    from apprise import NotifyFormat

    urls = _parse_urls(urls_raw)
    if not urls:
        return False

    notifier = apprise_lib.Apprise()
    for url in urls:
        if preserve_identity:
            url = _normalize_discord_url(url)
        notifier.add(url)

    body_fmt = NotifyFormat.MARKDOWN if markdown else NotifyFormat.TEXT
    return bool(notifier.notify(title="", body=body, body_format=body_fmt))


def _mentions_radio(text: str) -> bool:
    """True if text has an @[name] mention of this radio (same match as the Mentions pane)."""
    from app.routers.messages import current_radio_name

    name = current_radio_name()
    return bool(name) and f"@[{name}]".lower() in text.lower()


class AppriseModule(FanoutModule):
    """Sends push notifications via Apprise for matched messages."""

    service = "Apprise"

    async def on_message(self, data: dict) -> None:
        # Skip outgoing messages by default. Operators can opt in when they
        # want RemoteTerm-originated manual/bot sends mirrored to Apprise.
        if data.get("outgoing") and not self.config.get("include_outgoing", False):
            return

        urls = self.config.get("urls", "")
        if not urls or not urls.strip():
            return

        # DMs and opted-in outgoing messages are not filtered.
        mentions_only = (self.config.get("channel_mentions_only") or {}).get(
            data.get("conversation_key"), self.config.get("mentions_only", False)
        )
        if (
            mentions_only
            and data.get("type") == "CHAN"
            and not data.get("outgoing")
            and not _mentions_radio(data.get("text") or "")
        ):
            return

        preserve_identity = self.config.get("preserve_identity", True)
        markdown = self.config.get("markdown_format", True)

        # Read format strings; treat empty/whitespace as unset (use default).
        # Fall back to legacy include_path for pre-migration configs.
        body_format_dm = (self.config.get("body_format_dm") or "").strip() or None
        body_format_channel = (self.config.get("body_format_channel") or "").strip() or None
        if body_format_dm is None or body_format_channel is None:
            include_path = self.config.get("include_path", True)
            if body_format_dm is None:
                if markdown:
                    body_format_dm = (
                        DEFAULT_BODY_FORMAT_DM if include_path else _DEFAULT_BODY_FORMAT_DM_NO_PATH
                    )
                else:
                    body_format_dm = (
                        DEFAULT_BODY_FORMAT_DM_PLAIN
                        if include_path
                        else _DEFAULT_BODY_FORMAT_DM_NO_PATH_PLAIN
                    )
            if body_format_channel is None:
                if markdown:
                    body_format_channel = (
                        DEFAULT_BODY_FORMAT_CHANNEL
                        if include_path
                        else _DEFAULT_BODY_FORMAT_CHANNEL_NO_PATH
                    )
                else:
                    body_format_channel = (
                        DEFAULT_BODY_FORMAT_CHANNEL_PLAIN
                        if include_path
                        else _DEFAULT_BODY_FORMAT_CHANNEL_NO_PATH_PLAIN
                    )

        body = _format_body(
            data,
            body_format_dm=body_format_dm,
            body_format_channel=body_format_channel,
            markdown=markdown,
        )

        async def send(url: str) -> str | None:
            """Send to one URL; return an error description, or None on success."""
            try:
                success = await asyncio.to_thread(
                    _send_sync,
                    url,
                    body,
                    preserve_identity=preserve_identity,
                    markdown=markdown,
                )
            except Exception as exc:
                return str(exc) or type(exc).__name__
            return None if success else f"{self.service} notify returned failure"

        # Send to each URL separately so a retry never repeats a delivered one.
        pending = _parse_urls(urls)
        errors: list[str] = []
        for attempt in range(_MAX_SEND_ATTEMPTS):
            if attempt:
                await asyncio.sleep(_RETRY_DELAY_S)
            results = await asyncio.gather(*(send(url) for url in pending))
            errors = [error for error in results if error is not None]
            if not errors:
                self._set_last_error(None)
                return
            logger.warning(
                "Apprise notification failed for module %s (attempt %d/%d, %d of %d URLs): %s",
                self.config_id,
                attempt + 1,
                _MAX_SEND_ATTEMPTS,
                len(errors),
                len(pending),
                errors[0],
            )
            pending = [url for url, error in zip(pending, results, strict=True) if error]

        self._set_last_error(errors[0])

    @property
    def status(self) -> str:
        if not self.config.get("urls", "").strip():
            return "disconnected"
        if self.last_error:
            return "error"
        return "connected"


class _SingleServiceModule(AppriseModule):
    """One named service with its own credential fields; Apprise only does the delivery."""

    def __init__(self, config_id: str, config: dict, *, name: str = "") -> None:
        super().__init__(
            config_id,
            {
                **config,
                "urls": self._build_url(config),
                "markdown_format": False,
                "include_path": False,
            },
            name=name,
        )

    @staticmethod
    def _build_url(config: dict) -> str:
        raise NotImplementedError


def _credential(config: dict, field: str) -> str:
    return quote(str(config.get(field) or "").strip(), safe="")


class PushbulletModule(_SingleServiceModule):
    service = "Pushbullet"

    @staticmethod
    def _build_url(config: dict) -> str:
        token = _credential(config, "access_token")
        return f"pbul://{token}" if token else ""


class PushoverModule(_SingleServiceModule):
    service = "Pushover"

    @staticmethod
    def _build_url(config: dict) -> str:
        user, token = _credential(config, "user_key"), _credential(config, "app_token")
        return f"pover://{user}@{token}" if user and token else ""
