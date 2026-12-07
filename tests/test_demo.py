"""manage.py seed-demo: deterministic, private credentials, only touches its own rows."""

import os
import stat

import pytest
from sqlalchemy import func, select

import database
from backend import manage
from tests.conftest import FIXTURES_DIR

pytestmark = pytest.mark.usefixtures("fast_hashing")


@pytest.fixture
def demo_env(tmp_path, monkeypatch, test_database_url):
    monkeypatch.setenv("STUDYPATH_DB", str(tmp_path / "demo.db"))
    monkeypatch.setenv("STUDYPATH_INSTANCE_DIR", str(tmp_path / "instance"))
    monkeypatch.setenv("SECRET_KEY", "demo-test-secret-0123456789")
    monkeypatch.setenv("STUDYPATH_CATALOGUE_DIR", str(FIXTURES_DIR / "vtu"))
    monkeypatch.setenv("STUDYPATH_JOURNEY_TEMPLATES", str(FIXTURES_DIR / "journey_templates.json"))
    if test_database_url:
        monkeypatch.setenv("DATABASE_URL", test_database_url)
    else:
        monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(manage, "load_env_file", lambda: None)
    return test_database_url or str(tmp_path / "demo.db"), tmp_path / "instance" / "demo_credentials.txt"


def counts(db):
    with database.read(db) as connection:
        return {
            table.name: connection.execute(select(func.count()).select_from(table)).scalar()
            for table in (database.classrooms, database.students, database.users, database.marks,
                          database.journeys, database.journey_assignments, database.assignments)
        }


def test_seed_demo_creates_the_classroom(demo_env, capsys):
    db, credentials = demo_env
    manage.main(["seed-demo"])
    output = capsys.readouterr().out
    text = credentials.read_text()
    assert stat.S_IMODE(os.stat(credentials).st_mode) == 0o600
    passwords = [line.split()[-1] for line in text.splitlines() if line.startswith(("class teacher", "mentor", "student"))]
    assert len(passwords) == 1 + 3 + 5
    assert all(password not in output for password in passwords)

    result = counts(db)
    assert result["classrooms"] == 1 and result["students"] == 60
    assert result["users"] == 4 + 5  # demo.teacher, three mentors, five joined students
    assert result["journeys"] == 1 and result["assignments"] == 2
    assert result["marks"] > 60 * 5

    with database.read(db) as connection:
        mentors = connection.execute(
            select(database.students.c.mentor_id, func.count()).group_by(database.students.c.mentor_id)
        ).all()
        assert sorted(count for _mentor, count in mentors) == [20, 20, 20]
        usns = [row[0] for row in connection.execute(select(database.students.c.usn).order_by(database.students.c.usn))]
        assert usns[0] == "1SP23CS001" and usns[-1] == "1SP23CS060"
        assigned = connection.execute(select(func.count()).select_from(database.journey_assignments)).scalar()
        assert assigned >= 8  # the twelve mathematics-weak students, give or take the noise


def test_seed_demo_refuses_twice_and_reset_only_touches_demo_rows(demo_env, capsys):
    db, _credentials = demo_env
    manage.main(["seed-demo"])
    database.create_user(db, "real.teacher", "hash", "teacher")
    with pytest.raises(SystemExit):
        manage.main(["seed-demo"])
    before = counts(db)
    manage.main(["seed-demo", "--reset"])
    after = counts(db)
    assert after == before
    assert database.get_user_by_username(db, "real.teacher") is not None


def test_seed_demo_is_deterministic(demo_env):
    db, _credentials = demo_env

    def snapshot():
        with database.read(db) as connection:
            names = [row[0] for row in connection.execute(select(database.students.c.name).order_by(database.students.c.usn))]
            marks = connection.execute(select(func.sum(database.marks.c.total))).scalar()
        return names, marks

    manage.main(["seed-demo"])
    first = snapshot()
    manage.main(["seed-demo", "--reset"])
    assert snapshot() == first
