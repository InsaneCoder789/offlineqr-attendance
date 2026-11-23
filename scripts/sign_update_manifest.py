#!/usr/bin/env python3
"""Build and sign the app update manifest that the in-app updater trusts.

    UPDATE_SIGNING_SEED_B64URL=... python scripts/sign_update_manifest.py \
        --version 1.4.0 --build 140 --min-supported-build 120 \
        --base-url https://get.example.edu/android/1.4.0 --apk-dir client/build/app/outputs/flutter-apk \
        --out update-manifest.json
    python scripts/sign_update_manifest.py --verify update-manifest.json --public-key <b64url>

The manifest lists every APK with its SHA-256. It is signed with an Ed25519 key that is separate
from the APK signing key and the attendance signing root, so a leaked web host cannot ship an
update: the app checks this signature, then the APK hash, then Android checks the APK signature.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

from nacl.exceptions import BadSignatureError
from nacl.signing import SigningKey, VerifyKey


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def canonical(payload: dict) -> bytes:
    return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()


def build(args: argparse.Namespace) -> dict:
    apks = []
    for apk in sorted(Path(args.apk_dir).glob("*-release.apk")):
        apks.append({
            "file": apk.name,
            "abi": apk.stem.replace("app-", "").replace("-release", ""),
            "size": apk.stat().st_size,
            "sha256": hashlib.sha256(apk.read_bytes()).hexdigest(),
            "url": f"{args.base_url.rstrip('/')}/{apk.name}",
        })
    if not apks:
        raise SystemExit(f"No *-release.apk files in {args.apk_dir}")
    return {
        "schema": 1,
        "channel": args.channel,
        "version": args.version,
        "build": args.build,
        "min_supported_build": args.min_supported_build,
        "published_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "notes": args.notes,
        "apks": apks,
    }


def args_key_id(key: SigningKey) -> str:
    return hashlib.sha256(bytes(key.verify_key)).hexdigest()[:16]


def verify(path: str, public_key_b64: str) -> int:
    document = json.loads(Path(path).read_text())
    try:
        VerifyKey(unb64(public_key_b64)).verify(canonical(document["payload"]), unb64(document["signature"]))
    except (BadSignatureError, KeyError, ValueError) as exc:
        print(f"INVALID manifest: {exc}", file=sys.stderr)
        return 1
    print(f"valid: version {document['payload']['version']} build {document['payload']['build']}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version")
    parser.add_argument("--build", type=int)
    parser.add_argument("--min-supported-build", type=int, default=0)
    parser.add_argument("--channel", default="stable")
    parser.add_argument("--notes", default="")
    parser.add_argument("--base-url")
    parser.add_argument("--apk-dir")
    parser.add_argument("--out", default="update-manifest.json")
    parser.add_argument("--verify", help="manifest file to check")
    parser.add_argument("--public-key", help="base64url Ed25519 public key for --verify")
    parser.add_argument("--print-public-key", action="store_true")
    args = parser.parse_args()
    seed = os.environ.get("UPDATE_SIGNING_SEED_B64URL", "")
    if args.verify:
        return verify(args.verify, args.public_key or "")
    if not seed:
        raise SystemExit("Set UPDATE_SIGNING_SEED_B64URL (32-byte Ed25519 seed, base64url).")
    if args.print_public_key:
        print(b64(bytes(SigningKey(unb64(seed)).verify_key)))
        return 0
    for required in ("version", "build", "base_url", "apk_dir"):
        if getattr(args, required) in (None, ""):
            raise SystemExit(f"--{required.replace('_', '-')} is required")
    key = SigningKey(unb64(seed))
    payload = build(args)
    document = {"payload": payload, "key_id": args_key_id(key), "signature": b64(key.sign(canonical(payload)).signature)}
    Path(args.out).write_text(json.dumps(document, indent=2) + "\n")
    print(f"wrote {args.out}: {len(payload['apks'])} APK(s), version {args.version}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
