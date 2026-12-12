"""Per-account row ceilings (supabase/migrations/20261212100000_row_limits.sql).

The app writes its own logs straight into these tables with its token, so the
website's old limits (200 workout entries a day, 500 saved items, 2 MiB a key)
have to live in the database. These tests go through the same path as the app:
a real signed-in person calling the Data API. Seeding past a ceiling is done as
the owner, which the ceilings deliberately do not limit (the importer and the
Edge Function write that way).

The offline test at the top runs everywhere. The rest need the project keys in
.env (and network) and are skipped without them, like test_supabase_rls.py.

Mutation-check any change (CLAUDE.md): raise a ceiling in the migration, drop
the advisory lock, or let `service_role` count as the app, and confirm a test
here goes red.
"""

import re
import threading
import uuid
from pathlib import Path

import pytest

from test_supabase_rls import CRUD_TABLES, ENV, Client, Person, _admin_delete_user, _ok_rows, needs_api, needs_db

MIGRATION = Path(__file__).resolve().parent.parent / "supabase" / "migrations" / "20261212100000_row_limits.sql"

# table -> (per-account total, grouping column or None, ceiling per group). The
# migration's own table must say exactly this.
LIMITS = {
    "nutrition_entries": (50000, "log_date", 200),
    "workout_entries": (50000, "log_date", 200),
    "workout_sets": (250000, "entry_id", 50),
    "hyrox_race_splits": (50000, "race_id", 100),
    "hyrox_races": (500, None, None),
    "nutrition_favorites": (500, None, None),
    "exercise_favorites": (500, None, None),
    "weight_entries": (20000, None, None),
    "day_status_overrides": (20000, None, None),
    "activity_days": (50000, None, None),
    "analyze_log_entries": (20000, None, None),
    "coach_messages": (20000, None, None),
    "workout_chat_messages": (20000, None, None),
    "analyze_chat_messages": (20000, None, None),
    "user_settings": (1, None, None),
    "nutrition_goals": (1, None, None),
    "coaching_profiles": (1, None, None),
    "split_plans": (1, None, None),
}

DAY = "2026-12-01"
OTHER_DAY = "2026-12-02"
STAMP = "2026-12-01T10:00:00Z"


def _migration_specs():
    sql = MIGRATION.read_text(encoding="utf-8")
    rows = re.findall(r"array\['(\w+)',\s*'(\d+)',\s*'(\w*)',\s*'(\d*)',\s*'([^']*)'\]", sql)
    return {t: (int(total), col or None, int(cap) if cap else None) for t, total, col, cap, _noun in rows}


def test_the_migration_limits_exactly_the_tables_the_app_writes():
    """Every table the app may write directly gets a ceiling, with the numbers above. A new app-writable table
    added to test_supabase_rls.EXPECTED_ACCESS fails here until it has one."""
    assert _migration_specs() == LIMITS
    assert sorted(LIMITS) == CRUD_TABLES


# ---------------------------------------------------------------------------
# Live plumbing
# ---------------------------------------------------------------------------

def _db():
    import psycopg

    return psycopg.connect(ENV["SUPABASE_DB_URL"], prepare_threshold=None, autocommit=True)


@pytest.fixture(scope="module")
def service():
    return Client(ENV["SUPABASE_SERVICE_ROLE_KEY"])


@pytest.fixture
def person(service):
    """A throwaway signed-in person with a profile. Deleting the Auth user cascades to every row they own."""
    who = Person("limits")
    try:
        assert service.insert("profiles", {"id": who.id, "name": "Limits"}).status_code == 201
        yield who
    finally:
        _admin_delete_user(who.id)


def _refused(resp):
    """A ceiling's refusal: HTTP 400 (final for the app's outbox; 429 or 5xx would be retried forever) with the
    migration's code and hint, so it cannot be confused with some other failure."""
    assert resp.status_code == 400, f"expected the row-limit refusal, got {resp.status_code} {resp.text[:300]}"
    body = resp.json()
    assert body.get("code") == "P0001" and body.get("hint") == "row_limit", body
    return body


def _ok(resp):
    assert resp.status_code in (200, 201, 204), f"{resp.status_code} {resp.text[:300]}"
    return resp


def _count(service, table, **filters):
    return len(_ok_rows(service.get(table, select="user_id", **filters)))


def _food(who, n, day=DAY, **extra):
    return {"user_id": who.id, "id": f"n-{day}-{n}", "log_date": day, "food": f"Meal {n}", "added_at": STAMP, **extra}


def _lift(who, n, day=DAY):
    return {"user_id": who.id, "id": f"w-{day}-{n}", "log_date": day, "exercise": f"Lift {n}", "added_at": STAMP}


ENTRY_BUILDERS = {"nutrition_entries": _food, "workout_entries": _lift}


# ---------------------------------------------------------------------------
# Per day, per exercise, per race
# ---------------------------------------------------------------------------

@needs_api
@pytest.mark.parametrize("table", sorted(ENTRY_BUILDERS))
def test_a_day_holds_200_entries_and_refuses_the_201st(person, service, table):
    build = ENTRY_BUILDERS[table]
    _ok(person.client.insert(table, [build(person, n) for n in range(200)], minimal=True))
    body = _refused(person.client.insert(table, build(person, 200), minimal=True))
    assert "200 entries for one day" in body["message"]
    assert _count(service, table, user_id=f"eq.{person.id}", log_date=f"eq.{DAY}") == 200
    # Another day is a fresh ceiling.
    _ok(person.client.insert(table, build(person, 0, day=OTHER_DAY), minimal=True))


@needs_api
def test_a_batch_that_would_cross_the_day_ceiling_is_refused_whole(person, service):
    _ok(person.client.insert("nutrition_entries", [_food(person, n) for n in range(150)], minimal=True))
    _refused(person.client.insert("nutrition_entries", [_food(person, n) for n in range(150, 210)], minimal=True))
    assert _count(service, "nutrition_entries", user_id=f"eq.{person.id}") == 150


@needs_api
def test_editing_an_entry_on_a_full_day_still_works(person, service):
    """The app's outbox sends every save as an upsert; one that changes an existing row adds nothing and must pass."""
    _ok(person.client.insert("nutrition_entries", [_food(person, n) for n in range(200)], minimal=True))
    _ok(person.client.upsert("nutrition_entries", _food(person, 7, food="Edited"), on_conflict="user_id,id"))
    _ok(person.client.patch("nutrition_entries", {"food": "Patched"}, minimal=True, user_id=f"eq.{person.id}", id="eq.n-2026-12-01-8"))
    foods = {r["id"]: r["food"] for r in _ok_rows(service.get("nutrition_entries", select="id,food", user_id=f"eq.{person.id}"))}
    assert foods["n-2026-12-01-7"] == "Edited" and foods["n-2026-12-01-8"] == "Patched"
    # An upsert of a NEW row on the full day is still an insert, and is refused.
    _refused(person.client.upsert("nutrition_entries", _food(person, 999), on_conflict="user_id,id"))


@needs_api
def test_moving_an_entry_onto_a_full_day_is_refused(person, service):
    _ok(person.client.insert("workout_entries", [_lift(person, n) for n in range(200)], minimal=True))
    _ok(person.client.insert("workout_entries", _lift(person, 0, day=OTHER_DAY), minimal=True))
    _refused(person.client.patch("workout_entries", {"log_date": DAY}, minimal=True,
                                 user_id=f"eq.{person.id}", id=f"eq.w-{OTHER_DAY}-0"))
    assert _count(service, "workout_entries", user_id=f"eq.{person.id}", log_date=f"eq.{DAY}") == 200


@needs_api
def test_an_exercise_holds_50_sets(person, service):
    _ok(person.client.insert("workout_entries", [_lift(person, 0), _lift(person, 1)], minimal=True))
    entry, other = f"w-{DAY}-0", f"w-{DAY}-1"
    sets = [{"user_id": person.id, "entry_id": entry, "position": p, "reps": 5} for p in range(50)]
    _ok(person.client.insert("workout_sets", sets, minimal=True))
    body = _refused(person.client.insert("workout_sets", {"user_id": person.id, "entry_id": entry, "position": 50, "reps": 5}, minimal=True))
    assert "50 entries for one exercise" in body["message"]
    _ok(person.client.insert("workout_sets", {"user_id": person.id, "entry_id": other, "position": 0, "reps": 5}, minimal=True))


@needs_api
def test_a_race_holds_100_splits(person, service):
    _ok(person.client.insert("hyrox_races", {"user_id": person.id, "id": "r1", "raced_at": STAMP, "category": "custom",
                                             "total_seconds": 3600}, minimal=True))
    splits = [{"user_id": person.id, "race_id": "r1", "position": p, "key": "run1", "at_seconds": p} for p in range(100)]
    _ok(person.client.insert("hyrox_race_splits", splits, minimal=True))
    _refused(person.client.insert("hyrox_race_splits", {"user_id": person.id, "race_id": "r1", "position": 100, "key": "run1",
                                                        "at_seconds": 100}, minimal=True))


# ---------------------------------------------------------------------------
# Per account
# ---------------------------------------------------------------------------

@needs_api
def test_saved_favorites_stop_at_500_and_deleting_one_frees_a_place(person, service):
    rows = [{"user_id": person.id, "food_name": f"Fav {n}"} for n in range(500)]
    _ok(person.client.insert("nutrition_favorites", rows, minimal=True))
    body = _refused(person.client.insert("nutrition_favorites", {"user_id": person.id, "food_name": "One more"}, minimal=True))
    assert "maximum of 500 saved items" in body["message"]
    _ok(person.client.delete("nutrition_favorites", minimal=True, user_id=f"eq.{person.id}", food_name="eq.Fav 0"))
    _ok(person.client.insert("nutrition_favorites", {"user_id": person.id, "food_name": "One more"}, minimal=True))


@needs_api
@needs_db
def test_a_large_account_total_holds(person, service):
    """20,000 weight entries: seeded as the owner up to one short, then the app adds the last one and no more."""
    with _db() as conn:
        conn.execute(
            "insert into public.weight_entries (user_id, log_date, kg, logged_at)"
            " select %s, date '1970-01-01' + g, 80, now() from generate_series(0, 19998) g",
            (person.id,),
        )
    _ok(person.client.insert("weight_entries", {"user_id": person.id, "log_date": "2030-01-01", "kg": 80, "logged_at": STAMP}, minimal=True))
    body = _refused(person.client.insert("weight_entries", {"user_id": person.id, "log_date": "2030-01-02", "kg": 80, "logged_at": STAMP}, minimal=True))
    assert "maximum of 20,000 saved items" in body["message"]
    # Re-logging an existing day (the app's upsert) is an edit, not a new row.
    _ok(person.client.upsert("weight_entries", {"user_id": person.id, "log_date": "2030-01-01", "kg": 81, "logged_at": STAMP},
                             on_conflict="user_id,log_date"))


@needs_api
@needs_db
def test_the_server_and_the_importer_are_not_limited(person, service):
    """The Edge Function and Flask write as the owner and the importer as postgres: an old account must import whole,
    whatever its size. The service key (service_role) is not the app either. The app itself is still held to the
    ceiling afterwards."""
    _ok(service.insert("nutrition_entries", [_food(person, n) for n in range(205)]))
    with _db() as conn:
        conn.execute(
            "insert into public.nutrition_favorites (user_id, food_name) select %s, 'Old ' || g from generate_series(1, 501) g",
            (person.id,),
        )
    assert _count(service, "nutrition_entries", user_id=f"eq.{person.id}") == 205
    _refused(person.client.insert("nutrition_entries", _food(person, 900), minimal=True))
    _refused(person.client.insert("nutrition_favorites", {"user_id": person.id, "food_name": "New"}, minimal=True))
    # ... but what they already have stays editable.
    _ok(person.client.upsert("nutrition_entries", _food(person, 3, food="Edited"), on_conflict="user_id,id"))


@needs_db
def test_two_open_saves_cannot_both_take_the_last_place(person, service):
    """One place left. The first save is held open (inserted, not committed); a second save from the same account
    starts meanwhile. Without the per-account lock the second counts only COMMITTED rows, sees room, and both get in
    (501). With it the second waits for the first, then counts again and is refused."""
    import json

    import psycopg

    with _db() as conn:
        conn.execute(
            "insert into public.exercise_favorites (user_id, exercise_name) select %s, 'Seed ' || g from generate_series(1, 499) g",
            (person.id,),
        )

    def as_the_app(conn):
        conn.execute("set local role authenticated")
        claims = json.dumps({"sub": person.id, "role": "authenticated"})
        conn.execute("select set_config('request.jwt.claims', %s, true), set_config('request.jwt.claim.sub', %s, true)", (claims, person.id))

    first = psycopg.connect(ENV["SUPABASE_DB_URL"], prepare_threshold=None)
    second = psycopg.connect(ENV["SUPABASE_DB_URL"], prepare_threshold=None)
    outcome = {}
    try:
        as_the_app(first)
        first.execute("insert into public.exercise_favorites (user_id, exercise_name) values (%s, 'First')", (person.id,))

        def late_save():
            try:
                as_the_app(second)
                second.execute("insert into public.exercise_favorites (user_id, exercise_name) values (%s, 'Second')", (person.id,))
                second.commit()
                outcome["second"] = "saved"
            except psycopg.Error as err:
                second.rollback()
                outcome["second"] = getattr(err.diag, "message_primary", str(err))

        worker = threading.Thread(target=late_save)
        worker.start()
        worker.join(timeout=4)  # with the lock it is still waiting on the first save
        first.commit()
        worker.join(timeout=30)
    finally:
        first.close()
        second.close()
    assert "maximum of 500 saved items" in outcome.get("second", ""), outcome
    assert _count(service, "exercise_favorites", user_id=f"eq.{person.id}") == 500


# ---------------------------------------------------------------------------
# Size
# ---------------------------------------------------------------------------

@needs_api
def test_a_row_over_64_kib_is_refused_on_insert_and_on_update(person, service):
    _ok(person.client.insert("nutrition_entries", _food(person, 1, extra={"note": "a" * 60000}), minimal=True))
    body = _refused(person.client.insert("nutrition_entries", _food(person, 2, extra={"note": "a" * 70000}), minimal=True))
    assert "too large" in body["message"]
    _refused(person.client.patch("nutrition_entries", {"extra": {"note": "b" * 70000}}, minimal=True,
                                 user_id=f"eq.{person.id}", id=f"eq.n-{DAY}-1"))
    stored = _ok_rows(service.get("nutrition_entries", select="extra", user_id=f"eq.{person.id}"))
    assert stored == [{"extra": {"note": "a" * 60000}}]


@needs_api
def test_the_one_row_tables_are_held_to_the_size_too(person, service):
    _refused(person.client.insert("user_settings", {"user_id": person.id, "theme": "dark", "extra": {"x": "y" * 70000}}, minimal=True))
    _ok(person.client.insert("user_settings", {"user_id": person.id, "theme": "dark"}, minimal=True))
    _refused(person.client.upsert("user_settings", {"user_id": person.id, "theme": "light", "extra": {"x": "y" * 70000}},
                                  on_conflict="user_id"))
    assert _ok_rows(service.get("user_settings", select="theme", user_id=f"eq.{person.id}")) == [{"theme": "dark"}]


@needs_db
def test_every_limited_table_has_both_triggers_live():
    """The project matches the migration: an insert and an update trigger on each table, statement-level, AFTER,
    with the ceilings above (a hand edit in the dashboard would otherwise go unnoticed)."""
    with _db() as conn:
        found = dict(conn.execute(
            "select t.tgname, pg_get_triggerdef(t.oid) from pg_trigger t"
            " join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace"
            " where n.nspname = 'public' and t.tgname like '%%\\_row\\_limits\\_%%' and t.tgenabled = 'O'"
        ).fetchall())
    assert len(found) == 2 * len(LIMITS)
    for table, (total, col, cap) in LIMITS.items():
        for event in ("insert", "update"):
            definition = found.get(f"{table}_row_limits_{event}")
            assert definition, f"{table} has no enabled {event} ceiling"
            assert f"AFTER {event.upper()} ON public.{table} REFERENCING {'OLD TABLE AS old_rows ' if event == 'update' else ''}NEW TABLE AS new_rows FOR EACH STATEMENT" in definition
            assert f"enforce_row_limits('{total}', '{col or ''}', '{cap or ''}'" in definition, definition
