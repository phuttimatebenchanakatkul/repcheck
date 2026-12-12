"""Launch day's two website modes (site_mode.py, MOBILE_APP_PLAN.md "Launch day").

read_only must leave the database exactly as the final export copies it, while still letting the owner sign in and
download it; moved must show everyone (including the old iOS app, which loads this site) the new-app page. Both are
switched by SITE_MODE on Render, and a typo there must stop the deploy rather than run the wrong mode.
"""

import sqlite3

import pytest

import app as app_module
import auth
import database
import site_mode
from app import app as flask_app


@pytest.fixture
def world(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "repcheck-test.db")
    database.init_db()
    flask_app.config["TESTING"] = True
    monkeypatch.setitem(flask_app.config, "SITE_MODE", site_mode.NORMAL)
    user_id = database.create_local_user("runner@example.com", "a-real-password", "Runner")
    return {"user_id": user_id, "db": tmp_path / "repcheck-test.db"}


def _signed_in(user_id):
    client = flask_app.test_client()
    with client.session_transaction() as session:
        session["user_id"] = user_id
    return client


def _mode(monkeypatch, mode):
    monkeypatch.setitem(flask_app.config, "SITE_MODE", mode)


def _rows(db, table):
    with sqlite3.connect(db) as conn:
        return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


def _log_weight(client):
    return client.post("/api/weight/log-entry", json={"date": "2026-12-01", "entry": {"kg": 70}})


# ---- the setting ----------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("value, mode", [("", ""), ("read_only", "read_only"), (" READ-ONLY ", "read_only"), ("moved", "moved")])
def test_the_setting_reads_each_mode(value, mode):
    assert site_mode.from_env({"SITE_MODE": value}) == mode
    assert site_mode.from_env({}) == site_mode.NORMAL


@pytest.mark.parametrize("value", ["readonly", "move", "off", "true"])
def test_a_typo_in_the_setting_stops_the_app_from_starting(value):
    with pytest.raises(site_mode.SiteModeError, match="SITE_MODE"):
        site_mode.from_env({"SITE_MODE": value})


def test_the_mode_runs_before_every_other_hook():
    """Flask runs before_request hooks in order and stops at the first response: the purge sweep and the
    page-view counter would otherwise write before the mode could refuse the request."""
    assert flask_app.before_request_funcs[None][0].__name__ == "_apply_site_mode"


# ---- normal: nothing changes ----------------------------------------------------------------------------------------


def test_the_normal_site_saves_and_shows_no_banner(world):
    client = _signed_in(world["user_id"])
    assert _log_weight(client).status_code == 200
    page = client.get("/settings", follow_redirects=True)
    assert page.status_code == 200 and b'class="main"' in page.data
    assert b"data-site-mode-banner" not in page.data


# ---- read_only ------------------------------------------------------------------------------------------------------


def test_read_only_pages_open_with_the_banner(world, monkeypatch):
    _mode(monkeypatch, site_mode.READ_ONLY)
    response = _signed_in(world["user_id"]).get("/settings", follow_redirects=True)
    assert response.status_code == 200 and b'class="main"' in response.data
    assert b"data-site-mode-banner" in response.data and b"changes are paused" in response.data


def test_read_only_refuses_a_save_and_writes_nothing(world, monkeypatch):
    _mode(monkeypatch, site_mode.READ_ONLY)
    before = _rows(world["db"], "user_data")
    response = _log_weight(_signed_in(world["user_id"]))
    assert response.status_code == 503
    assert response.get_json() == {"error": site_mode.READ_ONLY_MESSAGE, "readOnly": True}
    assert response.headers["Cache-Control"] == "no-store"
    assert _rows(world["db"], "user_data") == before


def test_read_only_refuses_a_new_account(world, monkeypatch):
    _mode(monkeypatch, site_mode.READ_ONLY)
    response = flask_app.test_client().post("/signup", data={"email": "new@example.com", "password": "another-password-1", "name": "New"})
    assert response.status_code == 503
    assert b"Changes are paused" in response.data
    assert database.get_user_by_email("new@example.com") is None


def test_read_only_still_lets_a_person_sign_in(world, monkeypatch):
    _mode(monkeypatch, site_mode.READ_ONLY)
    response = flask_app.test_client().post("/login", data={"email": "runner@example.com", "password": "a-real-password"})
    assert response.status_code == 302


def test_read_only_counts_no_page_views_and_runs_no_purge(world, monkeypatch):
    _mode(monkeypatch, site_mode.READ_ONLY)
    purges = []
    monkeypatch.setattr(app_module, "run_deletion_purge", lambda: purges.append(1))
    monkeypatch.setattr(app_module, "_last_purge_sweep", 0.0)
    _signed_in(world["user_id"]).get("/")
    assert purges == []
    assert database.get_usage_events(world["user_id"]) == []

    _mode(monkeypatch, site_mode.NORMAL)  # the control: the same request does both when the site is normal
    _signed_in(world["user_id"]).get("/")
    assert purges == [1]
    assert database.get_usage_events(world["user_id"]) != []


class _FakeResponse:
    def __init__(self, payload):
        self._payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


def _google_callback(monkeypatch, userinfo):
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_ID", "test-client-id")
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_SECRET", "test-client-secret")
    monkeypatch.setattr(auth.requests, "post", lambda *a, **k: _FakeResponse({"access_token": "fake-token"}))
    monkeypatch.setattr(auth.requests, "get", lambda *a, **k: _FakeResponse(userinfo))
    client = flask_app.test_client()
    with client.session_transaction() as session:
        session["oauth_state"] = "state-123"
    return client.get("/auth/google/callback?code=fake-code&state=state-123")


def test_read_only_refuses_a_first_google_sign_in_but_not_a_returning_one(world, monkeypatch):
    _mode(monkeypatch, site_mode.READ_ONLY)
    new = _google_callback(monkeypatch, {"sub": "g-new", "email": "fresh@example.com", "email_verified": True, "name": "Fresh"})
    assert new.status_code == 503 and site_mode.NEW_ACCOUNTS_PAUSED.encode() in new.data
    assert database.get_user_by_email("fresh@example.com") is None

    returning = _google_callback(monkeypatch, {"sub": "g-old", "email": "runner@example.com", "email_verified": True, "name": "Runner"})
    assert returning.status_code == 302


# ---- moved ----------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("signed_in", [False, True])
def test_moved_shows_everyone_the_new_app_page(world, monkeypatch, signed_in):
    _mode(monkeypatch, site_mode.MOVED)
    client = _signed_in(world["user_id"]) if signed_in else flask_app.test_client()
    for path in ("/", "/nutrition", "/signup", "/settings"):
        response = client.get(path)
        assert response.status_code == 200, path
        assert b'data-site-mode="moved"' in response.data and b"RepCheck has a new app" in response.data, path


def test_moved_answers_the_old_apis_with_gone(world, monkeypatch):
    _mode(monkeypatch, site_mode.MOVED)
    response = _log_weight(_signed_in(world["user_id"]))
    assert response.status_code == 410
    assert response.get_json()["moved"] is True
    assert _signed_in(world["user_id"]).get("/api/user-data").status_code == 410


def test_moved_still_serves_the_files_the_page_needs_and_the_owners_way_in(world, monkeypatch):
    _mode(monkeypatch, site_mode.MOVED)
    client = flask_app.test_client()
    assert client.get("/static/auth.css").status_code == 200
    assert client.get("/login").status_code == 200
    # The export route is reached, not replaced: it answers its own 404 to anyone but the owner.
    assert _signed_in(world["user_id"]).get("/admin/export-db").status_code == 404
