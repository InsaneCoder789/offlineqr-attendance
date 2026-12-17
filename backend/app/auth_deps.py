"""Identity helpers for router modules. They defer to the helpers in main.py at call time, which avoids an import cycle."""
from __future__ import annotations

from uuid import UUID

from fastapi import Request


def student_id(request: Request) -> UUID:
    from .main import _student_id_from_request
    return _student_id_from_request(request)


def faculty_id(request: Request) -> UUID:
    from .main import _faculty_id_from_request
    return _faculty_id_from_request(request)


def ict_admin(request: Request) -> tuple[UUID, dict]:
    from .main import _ict_admin_from_request
    return _ict_admin_from_request(request)
