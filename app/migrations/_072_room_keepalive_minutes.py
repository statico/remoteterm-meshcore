import aiosqlite


async def migrate(conn: aiosqlite.Connection) -> None:
    """Add the open-room keep-alive interval to app_settings (0 = off)."""
    tables_cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    if "app_settings" not in {row[0] for row in await tables_cursor.fetchall()}:
        await conn.commit()
        return
    col_cursor = await conn.execute("PRAGMA table_info(app_settings)")
    columns = {row[1] for row in await col_cursor.fetchall()}
    if "room_keepalive_minutes" not in columns:
        await conn.execute(
            "ALTER TABLE app_settings ADD COLUMN room_keepalive_minutes INTEGER NOT NULL DEFAULT 0"
        )
    await conn.commit()
