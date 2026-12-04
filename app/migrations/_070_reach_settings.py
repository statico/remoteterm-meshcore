import aiosqlite


async def migrate(conn: aiosqlite.Connection) -> None:
    """Add the opt-in community reach lookup settings to app_settings."""
    tables_cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    if "app_settings" not in {row[0] for row in await tables_cursor.fetchall()}:
        await conn.commit()
        return

    col_cursor = await conn.execute("PRAGMA table_info(app_settings)")
    columns = {row[1] for row in await col_cursor.fetchall()}
    # Off by default: a reach check sends the packet hash to a third party.
    for name, ddl in (
        ("reach_analyzer", "INTEGER NOT NULL DEFAULT 0"),
        ("reach_corescope_url", "TEXT NOT NULL DEFAULT ''"),
    ):
        if name not in columns:
            await conn.execute(f"ALTER TABLE app_settings ADD COLUMN {name} {ddl}")
    await conn.commit()
