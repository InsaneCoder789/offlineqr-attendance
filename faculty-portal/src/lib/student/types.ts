export type QrAuthorization = Record<string, unknown>;

/** The JSON the faculty screen shows in the QR code. Kept verbatim: it is part of the challenge. */
export type QrPayload = {
  protocol_version: string;
  session_id: string;
  epoch: number;
  issued_at: string;
  expires_at: string;
  challenge: string;
  key_id: string;
  signature: string;
  session_authorization?: QrAuthorization;
};

export type AssertionParts = { clientDataJSON: string; authenticatorData: string; signature: string; userHandle?: string };

export type AssuranceLevel = "HIGH" | "OK" | "REVIEW";

/** Receipt states shown to the student. */
export type ReceiptState = "saved" | "uploading" | "uploaded" | "needs_review" | "rejected";

export type ProofResult = {
  result: "ACCEPTED" | "ALREADY_ACCEPTED" | "REJECTED";
  proof_id: string;
  attendance_record_id?: string | null;
  assurance_level?: AssuranceLevel | null;
  needs_review?: boolean;
  reasons?: string[];
  error_code?: string | null;
  retryable?: boolean;
};

/** One saved proof. Everything the server needs is here, so it can be uploaded any time later. */
export type StoredProof = {
  proof_id: string;
  kind: "attendance" | "spot_check";
  spot_check_id?: string;
  student_id: string;
  session_id: string;
  course_label: string | null;
  room: string | null;
  qr_payload: QrPayload;
  captured_at: string;
  credential_id: string;
  assertion: AssertionParts;
  pq_signature?: string;
  beacon_token?: string;
  device_hint?: string;
  state: ReceiptState;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
  error_code: string | null;
  server: ProofResult | null;
  created_at: number;
  updated_at: number;
};

export type StudentProfile = { id: string; roll_number: string; display_name: string; institutional_email?: string };

export type CredentialInfo = {
  credential_id: string;
  rp_id: string | null;
  label: string | null;
  attestation: "NONE" | "SOFTWARE" | "HARDWARE" | null;
  created_at: string | null;
  status: string;
};
