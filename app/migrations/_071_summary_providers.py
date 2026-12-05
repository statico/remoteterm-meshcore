import aiosqlite


async def migrate(conn: aiosqlite.Connection) -> None:
    """Add the unread-summary provider and API key to app_settings."""
    tables_cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    if "app_settings" not in {row[0] for row in await tables_cursor.fetchall()}:
        await conn.commit()
        return

    col_cursor = await conn.execute("PRAGMA table_info(app_settings)")
    columns = {row[1] for row in await col_cursor.fetchall()}
    # 'ollama' keeps existing installs working unchanged.
    for name, ddl in (
        ("llm_provider", "TEXT NOT NULL DEFAULT 'ollama'"),
        ("llm_api_key", "TEXT NOT NULL DEFAULT ''"),
    ):
        if name not in columns:
            await conn.execute(f"ALTER TABLE app_settings ADD COLUMN {name} {ddl}")
    await conn.commit()
