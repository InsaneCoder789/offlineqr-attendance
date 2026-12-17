from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, ConfigDict


class StudentOut(BaseModel):
    id: UUID
    roll_number: str
    institutional_email: str
    display_name: str


class DevLoginIn(BaseModel):
    email: str


class StudentLoginIn(BaseModel):
    roll_number: str
    password: str
    # The passkey this phone holds, remembered by the app across sign-outs. Used by the class-time lock.
    device_credential_id: str | None = Field(default=None, max_length=1400)


class OidcTokenIn(BaseModel):
    id_token: str


class StudentLoginOut(StudentOut):
    access_token: str
    token_type: str = "Bearer"
    expires_in: int
    must_change_password: bool


class StudentPasswordChangeIn(BaseModel):
    current_password: str
    new_password: str


class StudentPasswordResetOut(BaseModel):
    temporary_password: str


class AcademicTermOut(BaseModel):
    id: UUID
    name: str
    academic_year: str
    term_number: int
    starts_on: str
    ends_on: str
    status: str


class SectionOut(BaseModel):
    id: UUID
    academic_term_id: UUID
    code: str


class CourseOut(BaseModel):
    id: UUID
    code: str
    name: str


class CourseOfferingOut(BaseModel):
    id: UUID
    course_id: UUID
    academic_term_id: UUID
    section_id: UUID


class EnrollmentOut(BaseModel):
    id: UUID
    student_id: UUID
    course_offering_id: UUID


class FacultyOut(BaseModel):
    id: UUID
    employee_code: str | None
    institutional_email: str
    display_name: str


class FacultyAssignmentOut(BaseModel):
    id: UUID
    faculty_id: UUID
    course_offering_id: UUID
    role: str


class TimetableEntryOut(BaseModel):
    id: UUID
    course_offering_id: UUID
    day_of_week: int
    start_time: str
    end_time: str
    room: str
    valid_from: str
    valid_until: str


class AttendanceSessionOut(BaseModel):
    id: UUID
    course_offering_id: UUID
    scheduled_start: datetime
    scheduled_end: datetime
    state: str


class AttendanceRecordOut(BaseModel):
    id: UUID
    attendance_session_id: UUID
    student_id: UUID
    status: str
    method: str | None
    recorded_at: datetime


class AttendanceSummaryOut(BaseModel):
    course_id: UUID
    course_code: str
    course_name: str
    total_classes: int
    present: int
    absent: int
    percentage: float


class BootstrapSyncOut(BaseModel):
    model_config = ConfigDict(json_encoders={datetime: lambda value: value.isoformat()})

    sync_version: int
    server_time: datetime
    student: StudentOut
    academic_terms: list[AcademicTermOut]
    sections: list[SectionOut]
    courses: list[CourseOut]
    course_offerings: list[CourseOfferingOut]
    enrollments: list[EnrollmentOut]
    faculty: list[FacultyOut]
    faculty_assignments: list[FacultyAssignmentOut]
    timetable_entries: list[TimetableEntryOut] = []
    attendance_sessions: list[AttendanceSessionOut]
    attendance_records: list[AttendanceRecordOut]
    attendance_summaries: list[AttendanceSummaryOut]
    cursor: str


# --- ICT admin overview -------------------------------------------------------


class AdminAppInfoOut(BaseModel):
    version: str
    environment: str
    started_at: datetime
    uptime_seconds: float
    hostname: str
    pid: int
    workers: int | None = None


class AdminDbPoolOut(BaseModel):
    enabled: bool
    size: int | None = None
    available: int | None = None


class AdminDatabaseInfoOut(BaseModel):
    ok: bool
    latency_ms: float | None = None
    server_version: str | None = None
    size_bytes: int | None = None
    connections_active: int | None = None
    connections_max: int | None = None
    pool: AdminDbPoolOut | None = None


class AdminRedisInfoOut(BaseModel):
    ok: bool
    required: bool
    latency_ms: float | None = None
    used_memory_bytes: int | None = None
    connected_clients: int | None = None
    version: str | None = None


class AdminCountsOut(BaseModel):
    students: int | None = None
    faculty: int | None = None
    admins: int | None = None
    courses: int | None = None
    sections: int | None = None
    course_offerings: int | None = None
    active_sessions: int | None = None
    sessions_today: int | None = None
    proofs_today: int | None = None
    records_today: int | None = None
    pending_replacements: int | None = None
    active_devices: int | None = None
    pending_devices: int | None = None
    revoked_devices: int | None = None


class AdminRecentErrorOut(BaseModel):
    at: datetime
    method: str
    path: str
    status: int
    correlation_id: str | None = None


class AdminSystemOut(BaseModel):
    generated_at: datetime
    app: AdminAppInfoOut
    database: AdminDatabaseInfoOut
    redis: AdminRedisInfoOut | None = None
    counts: AdminCountsOut
    recent_errors: list[AdminRecentErrorOut]


class AdminStudentDeviceOut(BaseModel):
    id: UUID
    status: str
    platform: str
    display_label: str | None = None
    key_fingerprint: str
    registered_at: datetime | None = None
    last_verified_at: datetime | None = None


class AdminStudentSummaryOut(BaseModel):
    id: UUID
    roll_number: str
    display_name: str
    institutional_email: str
    section_code: str | None = None
    enrolled_courses: int
    attendance_percentage: float | None = None
    device: AdminStudentDeviceOut | None = None
    last_seen_at: datetime | None = None
    must_change_password: bool
    locked_until: datetime | None = None


class AdminStudentListOut(BaseModel):
    total: int
    items: list[AdminStudentSummaryOut]


class AdminStudentEnrollmentOut(BaseModel):
    course_code: str
    course_name: str
    section_code: str
    present: int
    absent: int
    percentage: float | None = None


class AdminDeviceHistoryEventOut(BaseModel):
    at: datetime
    event: str
    actor: str
    detail: dict


class AdminRecentAttendanceOut(BaseModel):
    session_id: UUID
    course_code: str
    scheduled_start: datetime
    status: str
    method: str | None = None


class AdminStudentDetailOut(AdminStudentSummaryOut):
    enrollments: list[AdminStudentEnrollmentOut]
    device_history: list[AdminDeviceHistoryEventOut]
    recent_attendance: list[AdminRecentAttendanceOut]


class AdminFacultyOut(BaseModel):
    id: UUID
    employee_code: str | None = None
    display_name: str
    institutional_email: str
    access_role: str
    courses: int
    active_sessions: int
    last_login_at: datetime | None = None
    locked_until: datetime | None = None
