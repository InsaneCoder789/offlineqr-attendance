"""Forward-only schema migrations with a tracking table.

    python -m app.migrate               # apply every pending *.up.sql, in order
    python -m app.migrate --status      # list applied and pending files
    python -m app.migrate --baseline 009   # record 001..009 as applied on a database built by db_reset.sh

Each file runs in its own transaction (except files that add enum values, which Postgres requires to
run outside one), so a failure leaves the database at the last good version.
A Postgres advisory lock stops two deploys from migrating at the same time. Rollback is a restore
from backup (docs/RUNBOOKS.md); the *.down.sql files are for development only.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import re
import sys
from pathlib import Path

import psycopg

MIGRATIONS = Path(os.environ.get("MIGRATIONS_DIR", Path(__file__).resolve().parent.parent / "migrations"))
LOCK_KEY = 7_204_001


def files() -> list[Path]:
    return sorted(MIGRATIONS.glob("*.up.sql"))


def split_statements(sql: str) -> list[str]:
    """Split on top-level semicolons, respecting quotes, comments and $tag$ dollar quoting."""
    out, buf, i, n = [], [], 0, len(sql)
    while i < n:
        ch = sql[i]
        if sql.startswith("--", i):
            j = sql.find("\n", i)
            j = n if j == -1 else j
            buf.append(sql[i:j]); i = j; continue
        if ch == "'":
            j = i + 1
            while j < n:
                if sql[j] == "'" and sql[j + 1:j + 2] == "'":
                    j += 2; continue
                if sql[j] == "'":
                    break
                j += 1
            buf.append(sql[i:j + 1]); i = j + 1; continue
        m = re.match(r"\$[A-Za-z_]*\$", sql[i:])
        if m:
            tag = m.group(0)
            j = sql.find(tag, i + len(tag))
            j = n if j == -1 else j + len(tag)
            buf.append(sql[i:j]); i = j; continue
        if ch == ";":
            statement = "".join(buf).strip()
            if statement:
                out.append(statement)
            buf = []
        else:
            buf.append(ch)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        out.append(tail)
    return out


def checksum(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def ensure_table(conn: psycopg.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            filename text PRIMARY KEY,
            checksum text NOT NULL,
            applied_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )


def applied(conn: psycopg.Connection) -> dict[str, str]:
    return {row[0]: row[1] for row in conn.execute("SELECT filename, checksum FROM schema_migrations")}


def run(database_url: str, *, status_only: bool = False, baseline: str | None = None) -> int:
    with psycopg.connect(database_url, autocommit=True) as conn:
        conn.execute("SELECT pg_advisory_lock(%s)", [LOCK_KEY])
        try:
            ensure_table(conn)
            done = applied(conn)
            if baseline:
                if done:
                    print("Refusing --baseline: schema_migrations already has rows.", file=sys.stderr)
                    return 2
                for path in files():
                    if path.name.split("_", 1)[0] <= baseline:
                        conn.execute("INSERT INTO schema_migrations (filename, checksum) VALUES (%s, %s)", [path.name, checksum(path)])
                        print(f"baselined {path.name}")
                return 0
            for name, recorded in done.items():
                path = MIGRATIONS / name
                if path.exists() and checksum(path) != recorded:
                    print(f"Applied migration {name} was edited after it ran. Add a new migration instead.", file=sys.stderr)
                    return 3
            pending = [path for path in files() if path.name not in done]
            if status_only:
                for path in files():
                    print(("applied  " if path.name in done else "pending  ") + path.name)
                return 0
            for path in pending:
                print(f"applying {path.name} ...", flush=True)
                sql = path.read_text()
                if re.search(r"ADD\s+VALUE", sql, re.IGNORECASE):
                    # Postgres cannot use a new enum value inside the transaction that adds it, so these
                    # files run statement by statement (as psql would). Restore from backup if one fails.
                    for statement in split_statements(sql):
                        conn.execute(statement)
                    conn.execute("INSERT INTO schema_migrations (filename, checksum) VALUES (%s, %s)", [path.name, checksum(path)])
                else:
                    with conn.transaction():
                        conn.execute(sql)
                        conn.execute("INSERT INTO schema_migrations (filename, checksum) VALUES (%s, %s)", [path.name, checksum(path)])
            print(f"{len(pending)} migration(s) applied, {len(done)} already current.")
            return 0
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", [LOCK_KEY])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--baseline", metavar="NNN", help="mark migrations up to this number as already applied")
    args = parser.parse_args()
    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is required.", file=sys.stderr)
        return 2
    return run(url, status_only=args.status, baseline=args.baseline)


if __name__ == "__main__":
    raise SystemExit(main())
