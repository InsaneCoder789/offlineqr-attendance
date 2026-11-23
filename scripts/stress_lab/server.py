#!/usr/bin/env python3
"""Live feed for the Stress HUD: serves index.html plus /live, /checklist and /status.json.

Read-only against the scratch database (offlineqr_stress). Run:  python scripts/stress_lab/server.py
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import psycopg

HERE = Path(__file__).resolve().parent
STATUS = Path(os.environ.get("STRESS_LAB", "/private/tmp/claude-501/stresslab/status.json"))
CHECKLIST = HERE.parents[1] / "docs" / "BACKEND_TEST_CHECKLIST.md"
DB = os.environ.get("STRESS_DB", "postgresql://127.0.0.1:5440/offlineqr_stress_scale")
API = os.environ.get("STRESS_API", "http://127.0.0.1:8101")
PIDFILE = Path("/tmp/stress_server.pid")
HEADS = Path("/tmp/stress_heads.json")
REDIS_PORT = int(os.environ.get("STRESS_REDIS_PORT", "6390"))
PORT = int(os.environ.get("STRESS_HUD_PORT", "8802"))


_CACHE: dict = {"t": 0.0, "db": None, "classes": [], "dataset": {}, "dbsize": 0}


def db_snapshot() -> None:
    """Counting 30 lakh rows every second would itself load the database: heavy counts refresh every 3 s."""
    if time.time() - _CACHE["t"] < 3:
        return
    _CACHE["t"] = time.time()
    try:
        with psycopg.connect(DB, connect_timeout=1, autocommit=True) as c:
            c.execute("SET statement_timeout = 8000")
            present, absent = c.execute(
                "SELECT count(*) FILTER (WHERE status='PRESENT'), count(*) FILTER (WHERE status='ABSENT') FROM attendance_records").fetchone()
            verified = c.execute("SELECT count(*) FROM attendance_proofs WHERE sync_state='SERVER_VERIFIED'").fetchone()[0]
            claims = c.execute("SELECT reltuples::bigint FROM pg_class WHERE relname='attendance_claims'").fetchone()[0]
            ds = dict(c.execute(
                "SELECT relname, greatest(reltuples,0)::bigint FROM pg_class WHERE relname IN ('students','device_registrations','enrollments','course_offerings','faculty','attendance_sessions','attendance_claims','attendance_proofs','attendance_records','audit_logs') AND relkind='r'").fetchall())
            conns = c.execute("SELECT count(*), count(*) FILTER (WHERE state='active') FROM pg_stat_activity WHERE datname=current_database()").fetchone()
            sample = c.execute(
                """SELECT (SELECT count(*) FROM attendance_records ar WHERE ar.attendance_session_id=s.id AND ar.status='PRESENT'),
                          (SELECT count(*) FROM enrollments e WHERE e.course_offering_id=s.course_offering_id)
                   FROM (SELECT id, course_offering_id FROM attendance_sessions ORDER BY started_at, id LIMIT 600) s""").fetchall()
            events = c.execute("SELECT event_type, count(*) FROM audit_logs WHERE occurred_at > now() - interval '60 seconds' GROUP BY 1 ORDER BY 2 DESC LIMIT 6").fetchall()
            dbsize = c.execute("SELECT pg_database_size(current_database())").fetchone()[0]
            total_students = ds.get("students", 0)
            total_sessions = ds.get("attendance_sessions", 0)
        _CACHE.update(db={"present": present, "absent": absent, "verified": verified, "claims": claims, "enrolled": ds.get("enrollments", 0),
                          "conns": conns[0], "active": conns[1], "sessions": total_sessions, "events": events, "students": total_students},
                      classes=[[int(p), int(r)] for p, r in sample], dataset=ds, dbsize=dbsize)
    except Exception:
        pass


def system_health() -> dict:
    out: dict = {}
    try:
        vm = subprocess.run(["vm_stat"], capture_output=True, text=True).stdout
        page = int(re.search(r"page size of (\d+)", vm).group(1))
        n = lambda k: int(re.search(k + r":\s+(\d+)", vm).group(1)) * page / 1e9  # noqa: E731
        total = int(subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True).stdout) / 1e9
        free = n("Pages free") + n("Pages inactive") + n("Pages speculative")
        out["mem_total_gb"], out["mem_used_gb"] = round(total, 1), round(total - free, 1)
    except Exception:
        pass
    try:
        st = os.statvfs("/")
        out["disk_free_gb"] = round(st.f_bavail * st.f_frsize / 1e9, 1)
    except Exception:
        pass
    out["cpus"] = os.cpu_count()
    out["db_mb"] = round(_CACHE["dbsize"] / 1048576)
    return out


def live() -> dict:
    out: dict = {"t": time.time(), "load": os.getloadavg(), "db": None, "api": {"up": False}, "workers": [], "classes": []}
    db_snapshot()
    out["db"], out["classes"], out["dataset"] = _CACHE["db"], _CACHE["classes"], _CACHE["dataset"]
    out["system"] = system_health()
    heads = []
    try:
        cfg = json.loads(HEADS.read_text()) if HEADS.exists() else {"pids": [int(PIDFILE.read_text())], "urls": [API]}
    except Exception:
        cfg = {"pids": [], "urls": []}
    try:
        ps = [line.split()[:4] for line in subprocess.run(["ps", "-axo", "pid=,ppid=,pcpu=,rss="], capture_output=True, text=True).stdout.splitlines()]
    except Exception:
        ps = []
    for i, (pid, url) in enumerate(zip(cfg["pids"], cfg["urls"])):
        head = {"url": url, "pid": pid, "up": False, "ms": None, "workers": []}
        try:
            t = time.perf_counter()
            urllib.request.urlopen(f"{url}/api/v1/health/live", timeout=4).read()
            head.update(up=True, ms=round((time.perf_counter() - t) * 1000, 1))
        except Exception:
            pass
        for p, pp, cpu, rss in ps:
            if int(pp) == pid:
                head["workers"].append({"pid": int(p), "cpu": float(cpu), "mb": round(int(rss) / 1024, 1)})
        heads.append(head)
        out["workers"] += [{**w, "head": i} for w in head["workers"]]
    out["heads"] = heads
    out["api"] = {"up": any(h["up"] for h in heads), "ms": min([h["ms"] for h in heads if h["up"]] or [0]), "heads_up": sum(h["up"] for h in heads)}
    try:
        import redis as _redis

        r = _redis.Redis(port=REDIS_PORT, socket_timeout=0.5)
        info = r.info()
        out["redis"] = {"up": True, "ops": info.get("instantaneous_ops_per_sec"), "clients": info.get("connected_clients"), "mb": round(info.get("used_memory", 0) / 1048576, 1), "keys": r.dbsize()}
    except Exception:
        out["redis"] = {"up": False}
    log: list[str] = []
    for f in sorted(Path("/tmp").glob("suite_*.log"), key=lambda p: p.stat().st_mtime)[-1:]:
        log += f.read_text().splitlines()[-12:]
    out["log"] = log
    return out


def checklist() -> list[dict]:
    sections: list[dict] = []
    cur = None
    for line in CHECKLIST.read_text().splitlines():
        m = re.match(r"## (.+)", line)
        if m:
            cur = {"title": m.group(1), "items": []}
            sections.append(cur)
            continue
        m = re.match(r"- \[( |x|~)\] (.+)", line)
        if m and cur is not None:
            cur["items"].append({"s": {"x": "done", "~": "part", " ": "todo"}[m.group(1)], "t": m.group(2)})
    return [s for s in sections if s["items"]]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):  # quiet
        pass

    def send(self, body: bytes, ctype: str) -> None:
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        path = self.path.split("?")[0]
        try:
            if path == "/live":
                self.send(json.dumps(live()).encode(), "application/json")
            elif path == "/checklist":
                self.send(json.dumps(checklist()).encode(), "application/json")
            elif path == "/status.json":
                self.send(STATUS.read_bytes() if STATUS.exists() else b'{"phases":{}}', "application/json")
            elif path in ("/", "/index.html"):
                self.send((HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
            else:
                self.send_error(404)
        except Exception as exc:
            self.send_error(500, str(exc))


if __name__ == "__main__":
    print(f"Stress HUD on http://127.0.0.1:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
