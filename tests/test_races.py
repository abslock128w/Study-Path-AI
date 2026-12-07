"""Two requests that write the same unique thing at the same moment: a proper answer, never a 500.

Each test holds both requests just before their INSERT (an engine event and a
barrier), so on PostgreSQL both have passed their "does it exist?" check
and the unique index has to decide. On SQLite the write lock lets only one
request in at a time: the first waits at the barrier until it gives up, then
the second sees the first one's row. Either way the answers must be right.
"""

import threading
from contextlib import contextmanager

import pytest
from sqlalchemy import event, func, select
from sqlalchemy.exc import IntegrityError

import database
from backend import classrooms as classroom_service
from tests.classroom_helpers import (
    STAFF_PASSWORD, Setup, anonymous, create_classroom, csv_bytes, join, signed_in, teacher,
)
from tests.conftest import TEACHER_PASSWORD, TEACHER_USER

pytestmark = pytest.mark.usefixtures("fast_hashing")


@contextmanager
def held_before(engine, sql_start, parties=2, timeout=1.5):
    """Make each thread wait for the others just before its first statement starting with sql_start."""
    barrier = threading.Barrier(parties, timeout=timeout)
    seen = threading.local()

    def before_cursor_execute(_conn, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith(sql_start) and not getattr(seen, "done", False):
            seen.done = True
            try:
                barrier.wait()
            except threading.BrokenBarrierError:
                pass  # SQLite: the other request is waiting for the write lock

    event.listen(engine, "before_cursor_execute", before_cursor_execute)
    try:
        yield
    finally:
        event.remove(engine, "before_cursor_execute", before_cursor_execute)


def run_together(engine, sql_start, calls, expect_refusal=True):
    """Run the calls in parallel threads; returns their responses in call order.

    On PostgreSQL both requests really reach the INSERT, so (unless the code
    avoids the error with ON CONFLICT) the database must have refused one:
    that is checked, so the test cannot pass by lucky timing.
    """
    responses = [None] * len(calls)
    refused = []

    def worker(index):
        responses[index] = calls[index]()

    def handle_error(context):
        if isinstance(context.sqlalchemy_exception, IntegrityError):
            refused.append(context.statement)

    event.listen(engine, "handle_error", handle_error)
    try:
        with held_before(engine, sql_start, parties=len(calls)):
            threads = [threading.Thread(target=worker, args=(index,)) for index in range(len(calls))]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(30)
    finally:
        event.remove(engine, "handle_error", handle_error)
    if engine.dialect.name == "postgresql" and expect_refusal:
        assert refused, "both requests should have reached the database's unique check"
    return responses


def statuses(responses):
    return sorted(response.status_code for response in responses)


def test_two_joins_with_one_usn(app):
    setup = Setup(app)
    code = setup.classroom["join_code"]
    first, second = anonymous(app), anonymous(app)
    responses = run_together(app.extensions["db"], "INSERT INTO USERS", [
        lambda: join(first, code, "1SP23CS003", password="first-password-1"),
        lambda: join(second, code, "1SP23CS003", password="second-password-2"),
    ])
    assert statuses(responses) == [200, 409]
    assert [r.get_json()["code"] for r in responses if r.status_code == 409] == ["already_joined"]
    roster = setup.teacher.get(f"/api/classrooms/{setup.cid}/students").get_json()["students"]
    assert next(item for item in roster if item["usn"] == "1SP23CS003")["joined"] is True


def test_two_adds_of_one_usn(app):
    setup = Setup(app)
    other = signed_in(app, TEACHER_USER, TEACHER_PASSWORD)
    url = f"/api/classrooms/{setup.cid}/students"
    responses = run_together(app.extensions["db"], "INSERT INTO STUDENTS", [
        lambda: setup.teacher.post(url, {"usn": "1SP23CS040", "name": "Twice"}),
        lambda: other.post(url, {"usn": "1SP23CS040", "name": "Twice"}),
    ])
    assert statuses(responses) == [201, 409]
    assert [r.get_json()["code"] for r in responses if r.status_code == 409] == ["duplicate_usn"]


def test_two_roster_imports_of_one_file(app):
    api = teacher(app)
    other = signed_in(app, TEACHER_USER, TEACHER_PASSWORD)
    cid = create_classroom(api)["id"]
    url = f"/api/classrooms/{cid}/students/import"
    data = csv_bytes("usn,name", *[f"1SP23CS{index:03},Student {index}" for index in range(1, 6)])
    responses = run_together(app.extensions["db"], "INSERT INTO STUDENTS", [
        lambda: api.upload(url, "roster.csv", data),
        lambda: other.upload(url, "roster.csv", data),
    ], expect_refusal=False)  # ON CONFLICT DO NOTHING: no error, the row becomes an update
    assert statuses(responses) == [200, 200]
    bodies = [response.get_json() for response in responses]
    assert sum(body["added"] for body in bodies) == 5  # each USN added exactly once
    assert sum(body["added"] + body["updated"] for body in bodies) == 10
    assert len(api.get(f"/api/classrooms/{cid}/students").get_json()["students"]) == 5


def test_two_adds_of_one_new_mentor_username(app):
    api = teacher(app)
    other = signed_in(app, TEACHER_USER, TEACHER_PASSWORD)
    cid = create_classroom(api)["id"]
    url = f"/api/classrooms/{cid}/mentors"
    body = {"username": "prof.rao", "name": "Prof. Rao", "password": STAFF_PASSWORD}
    responses = run_together(app.extensions["db"], "INSERT INTO USERS", [
        lambda: api.post(url, body), lambda: other.post(url, body),
    ])
    # The double click is harmless: one creates, the other finds it already a mentor here.
    assert statuses(responses) == [200, 201]
    assert sorted(response.get_json()["created"] for response in responses) == [False, True]
    assert [item["username"] for item in api.get(url).get_json()["mentors"]] == ["prof.rao"]


def test_two_classrooms_drawing_the_same_join_code(app, monkeypatch):
    api = teacher(app)
    other = signed_in(app, TEACHER_USER, TEACHER_PASSWORD)
    real_new_code = classroom_service.new_join_code
    planned, lock = ["AAAAAAAA", "AAAAAAAA"], threading.Lock()

    def same_code_twice():
        with lock:
            return planned.pop() if planned else real_new_code()

    monkeypatch.setattr(classroom_service, "new_join_code", same_code_twice)
    body = {"name": "CSE 3A", "branch": "CSE", "scheme": "2022", "semester": 3}
    responses = run_together(app.extensions["db"], "INSERT INTO CLASSROOMS", [
        lambda: api.post("/api/classrooms", body), lambda: other.post("/api/classrooms", body),
    ])
    assert statuses(responses) == [201, 201]
    codes = {response.get_json()["classroom"]["join_code"] for response in responses}
    assert len(codes) == 2 and "AAAAAAAA" in codes  # the second one drew a fresh code


def test_two_assignments_of_one_journey(app):
    setup = Setup(app)
    other = signed_in(app, TEACHER_USER, TEACHER_PASSWORD)
    journey = setup.teacher.post(f"/api/classrooms/{setup.cid}/journeys", {
        "title": "J", "steps": [{"title": "One", "kind": "read"}]}).get_json()["journey"]
    url = f"/api/journeys/{journey['id']}/assign"
    responses = run_together(app.extensions["db"], "INSERT INTO JOURNEY_ASSIGNMENTS", [
        lambda: setup.teacher.post(url, {"everyone": True}), lambda: other.post(url, {"everyone": True}),
    ])
    assert statuses(responses) == [200, 200]
    bodies = [response.get_json() for response in responses]
    assert sorted(body["assigned"] for body in bodies) == [0, 6]
    assert all(body["assigned"] + body["already"] == 6 for body in bodies)
    with database.read(app.extensions["db"]) as connection:
        count = connection.execute(select(func.count()).select_from(database.journey_assignments).where(
            database.journey_assignments.c.journey_id == journey["id"])).scalar()
    assert count == 6
