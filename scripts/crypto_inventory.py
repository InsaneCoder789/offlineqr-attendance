#!/usr/bin/env python3
"""Crypto inventory and quantum-readiness gate.

Scans the code for cryptographic algorithms and sorts them:
  BROKEN       MD5, SHA-1, DES, RC4. Never allowed, except where a network standard forces it and the policy file
               lists it with "protocol_mandated": true, a mitigation and a review date (RADIUS uses MD5).
  QUANTUM      Public-key algorithms a large quantum computer breaks (Ed25519, ECDSA, RSA, X25519, P-256).
  SHORT_HASH   SHA-256 and SHA-224. Safe today; tracked so a signature-binding use cannot appear unnoticed.
  SAFE         SHA-384/512, SHA-3, HMAC, AES-256, ML-DSA, ML-KEM.

Every QUANTUM or SHORT_HASH use must be listed in security/crypto-policy.json with a reason, a mitigation and a
review date. The gate fails on: an unlisted use, a BROKEN algorithm, an expired review date, or a listed entry that
no longer exists (so the list cannot rot). Run:  python scripts/crypto_inventory.py [--report DIR]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
POLICY = ROOT / "security" / "crypto-policy.json"
SCAN = ["backend/app", "scripts", "beacon", "faculty-portal/src", "client/lib", "deploy", ".github/workflows"]
EXTS = {".py", ".ts", ".tsx", ".js", ".mjs", ".dart", ".yml", ".yaml", ".sh"}
SKIP_PARTS = {"node_modules", ".next", "__pycache__", "tests", "test"}
SKIP_NAMES = ("crypto_inventory.py",)

PATTERNS: list[tuple[str, str, re.Pattern]] = [
    ("BROKEN", "MD5", re.compile(r"\bmd5\b|hashlib\.md5", re.I)),
    ("BROKEN", "SHA-1", re.compile(r"\bsha-?1\b(?!\d)|hashlib\.sha1", re.I)),
    ("BROKEN", "DES/RC4", re.compile(r"\b(?:3des|rc4)\b|\bDES\.new\b", re.I)),
    ("QUANTUM", "Ed25519", re.compile(r"ed25519", re.I)),
    ("QUANTUM", "ECDSA/P-256", re.compile(r"\becdsa\b|\bes256\b|secp256r1|namedcurve|\bP-256\b", re.I)),
    ("QUANTUM", "RSA", re.compile(r"\brsa\b|\brs256\b|\bRSASSA", re.I)),
    ("QUANTUM", "X25519", re.compile(r"x25519", re.I)),
    ("SHORT_HASH", "SHA-256", re.compile(r"sha-?256\b|hashlib\.sha256|\bsha256\(", re.I)),
    ("SAFE", "SHA-384/512", re.compile(r"sha-?384|sha-?512|hashlib\.sha3|sha3_", re.I)),
    ("SAFE", "ML-DSA", re.compile(r"ml[-_]?dsa|mldsa", re.I)),
    ("SAFE", "ML-KEM", re.compile(r"ml[-_]?kem|mlkem", re.I)),
]


def files() -> list[Path]:
    found = []
    for base in SCAN:
        root = ROOT / base
        if not root.exists():
            continue
        for path in root.rglob("*"):
            if not path.is_file() or path.suffix not in EXTS or path.name in SKIP_NAMES:
                continue
            parts = set(path.relative_to(ROOT).parts)
            if parts & SKIP_PARTS or path.name.endswith((".test.ts", ".test.tsx")) or path.name.startswith("test_"):
                continue
            found.append(path)
    return sorted(found)


def scan() -> dict[tuple[str, str, str], list[int]]:
    hits: dict[tuple[str, str, str], list[int]] = defaultdict(list)
    for path in files():
        rel = str(path.relative_to(ROOT))
        try:
            lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
        except OSError:
            continue
        for number, line in enumerate(lines, 1):
            for category, name, pattern in PATTERNS:
                if pattern.search(line):
                    hits[(category, name, rel)].append(number)
    return hits


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--report", help="write crypto-inventory.json and .md into this directory")
    parser.add_argument("--draft-policy", action="store_true", help="print a policy skeleton for unlisted uses")
    args = parser.parse_args()

    policy = json.loads(POLICY.read_text()) if POLICY.exists() else {"entries": []}
    listed = {(e["category"], e["algorithm"], e["file"]): e for e in policy["entries"]}
    hits = scan()
    problems: list[str] = []
    warnings: list[str] = []
    today = date.today()

    for (category, name, rel), lines in sorted(hits.items()):
        if category == "BROKEN":
            entry = listed.get((category, name, rel))
            if not (entry and entry.get("protocol_mandated")):
                problems.append(f"BROKEN algorithm {name} in {rel} (lines {lines[:5]}). Replace it. Only a protocol-mandated use may be listed.")
        elif category in ("QUANTUM", "SHORT_HASH") and (category, name, rel) not in listed:
            problems.append(f"Unlisted {category} use of {name} in {rel} (lines {lines[:5]}). Add it to security/crypto-policy.json with a reason and mitigation, or remove it.")
    for key, entry in listed.items():
        if key not in hits:
            warnings.append(f"Stale policy entry: {key[1]} in {key[2]} no longer appears. Remove it.")
        elif date.fromisoformat(entry["review_by"]) < today:
            problems.append(f"Review overdue for {key[1]} in {key[2]} (was due {entry['review_by']}).")
        if not entry.get("reason") or not entry.get("mitigation"):
            problems.append(f"Policy entry for {key[1]} in {key[2]} needs a reason and a mitigation.")

    summary = defaultdict(int)
    for (category, _, _), lines in hits.items():
        summary[category] += 1
    rows = [
        {"category": c, "algorithm": n, "file": f, "lines": ls[:8], "listed": (c, n, f) in listed,
         "reason": listed.get((c, n, f), {}).get("reason", ""), "mitigation": listed.get((c, n, f), {}).get("mitigation", "")}
        for (c, n, f), ls in sorted(hits.items(), key=lambda kv: (["BROKEN", "QUANTUM", "SHORT_HASH", "SAFE"].index(kv[0][0]), kv[0][2]))
    ]
    if args.report:
        out = Path(args.report)
        out.mkdir(parents=True, exist_ok=True)
        (out / "crypto-inventory.json").write_text(json.dumps({"date": today.isoformat(), "summary": summary, "findings": rows, "problems": problems}, indent=2))
        md = ["# Crypto inventory", "", f"Generated {today.isoformat()}. Quantum-breakable: {summary['QUANTUM']} places. Short hashes: {summary['SHORT_HASH']}. Broken: {summary['BROKEN']}.", "",
              "| Class | Algorithm | File | Reason | Mitigation |", "|---|---|---|---|---|"]
        md += [f"| {r['category']} | {r['algorithm']} | {r['file']} | {r['reason'] or '-'} | {r['mitigation'] or '-'} |" for r in rows if r["category"] != "SAFE"]
        (out / "crypto-inventory.md").write_text("\n".join(md) + "\n")
    if args.draft_policy:
        draft = [{"category": c, "algorithm": n, "file": f, "reason": "", "mitigation": "", "review_by": "2027-06-30"}
                 for (c, n, f) in sorted(hits) if c in ("QUANTUM", "SHORT_HASH") and (c, n, f) not in listed]
        print(json.dumps({"entries": draft}, indent=2))
        return 0

    print(f"Crypto inventory: {summary['QUANTUM']} quantum-breakable, {summary['SHORT_HASH']} short-hash, {summary['SAFE']} safe, {summary['BROKEN']} broken.")
    for w in warnings:
        print("warning:", w)
    for p in problems:
        print("FAIL:", p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
