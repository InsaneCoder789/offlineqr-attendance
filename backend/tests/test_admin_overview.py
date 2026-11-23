from __future__ import annotations

import unittest
from unittest import mock

from fastapi.testclient import TestClient
from redis.exceptions import ConnectionError as RedisConnectionError

from backend.app import redis_service
from backend.app.main import app
from backend.app.redis_service import clear_development_state
from backend.tests.support import setUpModule, tearDownModule  # noqa: F401

PASSWORD = "ChangeMe-Dev-Only!2026"
DEV_STUDENT_ID = "50000000-0000-4000-8000-000000000001"


class AdminOverviewTest(unittest.TestCase):
    def setUp(self) -> None:
        from backend.app.ttl_cache import clear as clear_dashboard_cache

        clear_dashboard_cache()
        clear_development_state()
        self.client = TestClient(app)

    def _sign_in(self, email: str = "ananya.sen@example.edu") -> None:
        response = self.client.post("/api/v1/faculty/auth/login", json={"email": email, "password": PASSWORD})
        self.assertEqual(response.status_code, 200, response.text)

    def _admin(self) -> None:
        self._sign_in()

    # --- authorisation ---------------------------------------------------

    def test_login_exposes_access_role(self) -> None:
        response = self.client.post(
            "/api/v1/faculty/auth/login", json={"email": "ananya.sen@example.edu", "password": PASSWORD}
        )
        self.assertEqual(response.json()["access_role"], "ICT_ADMIN")
        self.assertEqual(self.client.get("/api/v1/faculty/profile").json()["access_role"], "ICT_ADMIN")

    def test_non_admins_are_rejected(self) -> None:
        paths = ["/api/v1/admin/system", "/api/v1/admin/students", "/api/v1/admin/students/DEV24155001", "/api/v1/admin/faculty"]
        anonymous = TestClient(app)
        student = TestClient(app, headers={"x-student-id": DEV_STUDENT_ID})
        self._sign_in("vikram.rao@example.edu")
        for path in paths:
            with self.subTest(path=path):
                self.assertEqual(anonymous.get(path).status_code, 401)
                self.assertEqual(student.get(path).status_code, 401)
                denied = self.client.get(path)
                self.assertEqual(denied.status_code, 403)
                self.assertEqual(denied.json()["error"]["code"] if "error" in denied.json() else denied.json().get("code"), "ICT_ADMIN_REQUIRED")

    # --- system ------------------------------------------------------------

    def test_system_overview(self) -> None:
        self._admin()
        response = self.client.get("/api/v1/admin/system")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(set(body), {"generated_at", "app", "database", "redis", "counts", "recent_errors"})
        self.assertEqual(body["app"]["version"], app.version)
        self.assertEqual(body["app"]["environment"], "development")
        self.assertTrue(body["database"]["ok"])
        self.assertIsNotNone(body["database"]["server_version"])
        self.assertGreater(body["database"]["size_bytes"], 0)
        self.assertTrue(body["redis"]["ok"])
        counts = body["counts"]
        self.assertEqual(counts["students"], 11)
        self.assertEqual(counts["faculty"], 3)
        self.assertEqual(counts["admins"], 1)
        self.assertEqual(counts["courses"], 4)
        self.assertEqual(counts["sections"], 2)
        self.assertEqual(counts["course_offerings"], 5)
        self.assertEqual(counts["active_devices"], 0)
        self.assertIsInstance(body["recent_errors"], list)

    def test_system_survives_redis_down(self) -> None:
        broken = mock.Mock()
        broken.ping.side_effect = RedisConnectionError("down")
        broken.info.side_effect = RedisConnectionError("down")
        from backend.app import admin_overview_service

        with mock.patch.object(redis_service, "_client", return_value=broken):
            body = admin_overview_service.admin_system_overview("test")
        self.assertFalse(body["redis"]["ok"])
        self.assertIsNone(body["redis"]["latency_ms"])
        self.assertIsNone(body["redis"]["version"])
        self.assertTrue(body["database"]["ok"])

    def test_system_endpoint_with_redis_probe_failing(self) -> None:
        self._admin()
        from backend.app import admin_overview_service

        broken = mock.Mock()
        broken.ping.side_effect = RedisConnectionError("down")
        with mock.patch.object(admin_overview_service, "_redis_probe_client", return_value=broken):
            response = self.client.get("/api/v1/admin/system")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["redis"]["ok"])
        self.assertIsNone(response.json()["redis"]["used_memory_bytes"])
        self.assertTrue(admin_overview_service is not None)

    def test_system_survives_database_probe_failure(self) -> None:
        from backend.app import admin_overview_service

        with mock.patch.object(admin_overview_service, "connect", side_effect=RuntimeError("db down")):
            body = admin_overview_service.admin_system_overview("test")
        self.assertFalse(body["database"]["ok"])
        self.assertIsNone(body["database"]["latency_ms"])
        self.assertIsNone(body["counts"]["students"])

    def test_recent_errors_ring_buffer(self) -> None:
        from backend.app import security

        for index in range(60):
            security.record_server_error(method="GET", path=f"/x/{index}", status=500, correlation_id=str(index))
        errors = security.recent_server_errors()
        self.assertEqual(len(errors), 50)
        self.assertEqual(errors[0]["path"], "/x/59")

    # --- students ----------------------------------------------------------

    def test_students_list_defaults(self) -> None:
        self._admin()
        response = self.client.get("/api/v1/admin/students")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["total"], 11)
        self.assertEqual(len(body["items"]), 11)
        rolls = [item["roll_number"] for item in body["items"]]
        self.assertEqual(rolls, sorted(rolls))
        first = next(item for item in body["items"] if item["roll_number"] == "DEV24155001")
        self.assertEqual(
            set(first),
            {"id", "roll_number", "display_name", "institutional_email", "section_code", "enrolled_courses",
             "attendance_percentage", "device", "last_seen_at", "must_change_password", "locked_until"},
        )
        self.assertEqual(first["section_code"], "CSE-21")
        self.assertEqual(first["enrolled_courses"], 4)
        self.assertIsNone(first["device"])

    def test_students_search_filters_and_paging(self) -> None:
        self._admin()
        by_name = self.client.get("/api/v1/admin/students", params={"q": "aarav"}).json()
        self.assertEqual([item["roll_number"] for item in by_name["items"]], ["DEV24155001"])
        by_email = self.client.get("/api/v1/admin/students", params={"q": "DEV24155002@EXAMPLE"}).json()
        self.assertEqual(by_email["total"], 1)
        section = self.client.get("/api/v1/admin/students", params={"section": "cse-22"}).json()
        self.assertEqual({item["roll_number"] for item in section["items"]}, {"DEV24155009", "DEV24155010"})
        none_devices = self.client.get("/api/v1/admin/students", params={"device_status": "NONE"}).json()
        self.assertEqual(none_devices["total"], 11)
        active = self.client.get("/api/v1/admin/students", params={"device_status": "active"}).json()
        self.assertEqual(active["total"], 0)
        page = self.client.get("/api/v1/admin/students", params={"limit": 4, "offset": 8}).json()
        self.assertEqual(page["total"], 11)
        self.assertEqual(len(page["items"]), 3)
        beyond = self.client.get("/api/v1/admin/students", params={"limit": 4, "offset": 40}).json()
        self.assertEqual(beyond, {"total": 11, "items": []})
        capped = self.client.get("/api/v1/admin/students", params={"limit": 999}).json()
        self.assertEqual(len(capped["items"]), 11)
        self.assertEqual(self.client.get("/api/v1/admin/students", params={"device_status": "BOGUS"}).status_code, 400)
        self.assertEqual(self.client.get("/api/v1/admin/students", params={"sort": "bogus"}).status_code, 400)

    def test_students_sort(self) -> None:
        self._admin()
        by_name = self.client.get("/api/v1/admin/students", params={"sort": "name"}).json()["items"]
        names = [item["display_name"].lower() for item in by_name]
        self.assertEqual(names, sorted(names))
        by_attendance = self.client.get("/api/v1/admin/students", params={"sort": "attendance"}).json()["items"]
        values = [item["attendance_percentage"] for item in by_attendance]
        known = [value for value in values if value is not None]
        self.assertEqual(known, sorted(known))
        self.assertEqual(values[: len(known)], known)  # nulls last

    def test_student_detail(self) -> None:
        self._admin()
        response = self.client.get("/api/v1/admin/students/dev24155001")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["roll_number"], "DEV24155001")
        self.assertEqual(len(body["enrollments"]), 4)
        self.assertEqual(
            set(body["enrollments"][0]), {"course_code", "course_name", "section_code", "present", "absent", "percentage"}
        )
        self.assertIsInstance(body["device_history"], list)
        self.assertLessEqual(len(body["recent_attendance"]), 20)
        for row in body["recent_attendance"]:
            self.assertEqual(set(row), {"session_id", "course_code", "scheduled_start", "status", "method"})
        total_present = sum(item["present"] for item in body["enrollments"])
        total_absent = sum(item["absent"] for item in body["enrollments"])
        if total_present + total_absent:
            self.assertAlmostEqual(
                body["attendance_percentage"], round(100 * total_present / (total_present + total_absent), 1)
            )

    def test_student_detail_not_found(self) -> None:
        self._admin()
        response = self.client.get("/api/v1/admin/students/NOPE0000")
        self.assertEqual(response.status_code, 404)
        self.assertIn("STUDENT_NOT_FOUND", response.text)

    # --- faculty -----------------------------------------------------------

    def test_faculty_list(self) -> None:
        self._admin()
        response = self.client.get("/api/v1/admin/faculty")
        self.assertEqual(response.status_code, 200, response.text)
        rows = {row["employee_code"]: row for row in response.json()}
        self.assertEqual(set(rows), {"DEVFAC001", "DEVFAC002", "DEVFAC003"})
        self.assertEqual(rows["DEVFAC001"]["access_role"], "ICT_ADMIN")
        self.assertEqual(rows["DEVFAC002"]["access_role"], "FACULTY")
        self.assertEqual(rows["DEVFAC001"]["courses"], 2)
        self.assertEqual(rows["DEVFAC003"]["courses"], 1)
        self.assertIsNotNone(rows["DEVFAC001"]["last_login_at"])
        self.assertEqual(
            set(rows["DEVFAC001"]),
            {"id", "employee_code", "display_name", "institutional_email", "access_role", "courses",
             "active_sessions", "last_login_at", "locked_until"},
        )


if __name__ == "__main__":
    unittest.main()
