#!/usr/bin/env python3
"""Scan recent attendance sessions for anomalies that a human should review.

Dry run by default: it prints what it would record and writes nothing. Add --apply to write
anomalies and the small negative evidence that goes with them. Nothing is ever rejected.

Examples
  PYTHONPATH=. DATABASE_URL=postgresql://localhost/offlineqr .venv/bin/python scripts/anomaly_scan.py
  PYTHONPATH=. DATABASE_URL=... .venv/bin/python scripts/anomaly_scan.py --since 30 --apply
  PYTHONPATH=. DATABASE_URL=... .venv/bin/python scripts/anomaly_scan.py --session <session-uuid> --apply

Scheduling
  The scan is idempotent (each finding has a dedupe key), so running it often is safe.
  cron, every 15 minutes on the API host:
    */15 * * * * cd /srv/offlineqr && PYTHONPATH=. .venv/bin/python scripts/anomaly_scan.py --apply --since 7 >> /var/log/offlineqr/anomaly_scan.log 2>&1
  Staging compose: run it as a one-off or add a service that loops:
    docker compose run --rm api python scripts/anomaly_scan.py --apply --since 7
  It also times out expired spot checks, so it should run at least every few minutes while classes are on.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.app.anomaly_service import run_scan  # noqa: E402
from backend.app.db import connect  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="write anomalies and evidence (default is a dry run)")
    parser.add_argument("--since", type=int, default=14, metavar="DAYS", help="look at sessions started in the last DAYS (default 14)")
    parser.add_argument("--session", action="append", type=UUID, metavar="UUID", help="only this session (repeatable)")
    args = parser.parse_args(argv)

    with connect() as conn:
        result = run_scan(conn, since_days=args.since, session_ids=args.session, apply=args.apply)

    mode = "APPLIED" if args.apply else "dry run, nothing written"
    print(f"Anomaly scan ({mode})")
    print(f"  sessions examined: {result['sessions_scanned']}, scans: {result['scans_examined']}, evidence rows: {result['evidence_rows']}")
    print(f"  findings: {len(result['findings'])} ({result['new']} new, {result['already_known']} already known)")
    print(f"  spot check targets that timed out: {result['spot_check_no_response']}")
    for item in result["findings"]:
        status = "new" if item["new"] else "known"
        penalties = ", ".join(f"-{p}" for p in item["students"].values()) or "no score change"
        print(f"\n[{item['kind']}] severity {item['severity']} ({status}; score effect {penalties})")
        print(f"  {item['summary']}")
    if not args.apply and result["new"]:
        print("\nRun again with --apply to record these for review.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
