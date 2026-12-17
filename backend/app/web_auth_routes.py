"""Passkey enrolment and web attendance proofs (WebAuthn agent)."""
from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from . import auth_deps, web_proof_service, webauthn_service
from .security import RedisRateLimitMiddleware

router = APIRouter()


class RegisterVerifyIn(BaseModel):
    challenge_id: UUID
    credential: dict[str, Any]
    label: str | None = Field(default=None, max_length=120)
    pq_public_key: str | None = Field(default=None, max_length=3000)
    pq_enrol_signature: str | None = Field(default=None, max_length=6000)


class ReplacementIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class BatchIn(BaseModel):
    proofs: list[dict[str, Any]] = Field(max_length=web_proof_service.MAX_BATCH)


class DecisionIn(BaseModel):
    note: str = Field(min_length=3, max_length=280)


def _student(request: Request) -> UUID:
    return auth_deps.student_id(request)


def _client_ip(request: Request) -> str | None:
    return RedisRateLimitMiddleware._client_ip(request)


@router.post("/api/v1/web/passkeys/register/options")
def passkey_register_options(request: Request, student_id: UUID = Depends(_student)) -> dict:
    return webauthn_service.registration_options(student_id)


@router.post("/api/v1/web/passkeys/register/verify")
def passkey_register_verify(payload: RegisterVerifyIn, student_id: UUID = Depends(_student)) -> dict:
    return webauthn_service.verify_registration(
        student_id, payload.challenge_id, payload.credential, payload.label, payload.pq_public_key, payload.pq_enrol_signature
    )


@router.get("/api/v1/web/passkeys/current")
def passkey_current(student_id: UUID = Depends(_student)) -> dict | None:
    return webauthn_service.current_credential(student_id)


@router.post("/api/v1/web/passkeys/replacement")
def passkey_replacement(payload: ReplacementIn, student_id: UUID = Depends(_student)) -> dict:
    return webauthn_service.request_replacement(student_id, payload.reason)


@router.post("/api/v1/web/proofs")
def web_proof(payload: dict[str, Any], request: Request, student_id: UUID = Depends(_student)) -> dict:
    return web_proof_service.submit_web_proof(student_id, payload, _client_ip(request))


@router.post("/api/v1/web/proofs/batch")
def web_proof_batch(payload: BatchIn, request: Request, student_id: UUID = Depends(_student)) -> dict:
    return {"results": web_proof_service.submit_web_proof_batch(student_id, payload.proofs, _client_ip(request))}


# ICT console: approve or reject passkey requests, and revoke a lost passkey.
@router.get("/api/v1/admin/web/passkey-replacements")
def admin_passkey_replacements(request: Request) -> list[dict]:
    auth_deps.ict_admin(request)
    return webauthn_service.list_replacements()


@router.post("/api/v1/admin/web/passkey-replacements/{request_id}/approve")
def admin_passkey_replacement_approve(request_id: UUID, payload: DecisionIn, request: Request) -> dict:
    _, profile = auth_deps.ict_admin(request)
    return webauthn_service.decide_replacement(
        request_id, approve=True, decided_by=profile["institutional_email"], note=payload.note
    )


@router.post("/api/v1/admin/web/passkey-replacements/{request_id}/reject")
def admin_passkey_replacement_reject(request_id: UUID, payload: DecisionIn, request: Request) -> dict:
    _, profile = auth_deps.ict_admin(request)
    return webauthn_service.decide_replacement(
        request_id, approve=False, decided_by=profile["institutional_email"], note=payload.note
    )


@router.post("/api/v1/admin/web/passkeys/{credential_row_id}/revoke")
def admin_passkey_revoke(credential_row_id: UUID, payload: DecisionIn, request: Request) -> dict:
    _, profile = auth_deps.ict_admin(request)
    return webauthn_service.revoke_credential(
        credential_row_id, revoked_by=profile["institutional_email"], reason=payload.note
    )
