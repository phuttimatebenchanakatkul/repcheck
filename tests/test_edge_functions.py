"""Checks on the Edge Functions (supabase/functions), the app's server, that cross into Python or the app.

The functions' own behaviour is tested in TypeScript (`cd supabase/functions && npx deno task test`). The functions began as a port
of a Flask api/ that was deleted at the cut-over (v0.59.0.0); the tests that pinned them to it went with it. What is left here: the
routes the app calls are ones the function serves, the function's security basics, the data GENERATED from the website's Python
(name filter, chat, coaching, title, food, workout, form-grader and challenge data: the website is still the source until it is
retired), and side-by-side runs of TypeScript against the website's own Python modules. The golden files in
supabase/functions/tests/fixtures/ are now the frozen record of the Python's answers; the Deno tests check against them.
"""

import json
import random
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parent.parent
FUNCTIONS = ROOT / "supabase" / "functions"


def text(*parts):
    return (FUNCTIONS.joinpath(*parts)).read_text(encoding="utf-8")


def ast_free_block(source, opening):
    """The text of a top-level TypeScript function, from `opening` to its closing brace at the start of a line."""
    start = source.index(opening)
    return source[start:source.index("\n}\n", start) + 3]


def function_routes():
    found = set()
    for path in (FUNCTIONS / "api" / "routes").glob("*.ts"):
        found |= {(method.upper(), route) for method, route in re.findall(r'router\.(get|post|delete)\(\s*"(/api/[^"]+)"', path.read_text(encoding="utf-8"))}
    return found


def route_shape(route):
    """`/api/x/<int:id>/y` and the app's `/api/x/${id}/y` both become `/api/x/*/y`."""
    return re.sub(r"<[^>]+>|\$\{[^}]+\}", "*", route)


def test_every_route_the_app_calls_is_one_the_function_serves():
    app_routes = set()
    for path in (ROOT / "mobile" / "src").rglob("*.ts*"):
        if "__tests__" in path.parts:
            continue
        app_routes |= {route_shape(r) for r in re.findall(r"['`\"](/api/[^'`\"?]*)", path.read_text(encoding="utf-8"))}
    assert len(app_routes) > 30, "the pattern no longer finds the app's routes"
    served = {route_shape(route) for _method, route in function_routes()}
    assert served, "no routes found: the pattern in this test no longer matches how routes are written"
    assert app_routes - served == set(), "the app calls a route the function does not serve"


def test_the_function_checks_the_token_itself_and_pins_its_dependencies():
    config = json.loads((FUNCTIONS / "deno.json").read_text(encoding="utf-8"))
    for name, spec in config["imports"].items():
        assert re.search(r"@\d+\.\d+\.\d+$", spec), f"{name} must be pinned to an exact version: {spec}"
    auth = text("_shared", "auth.ts")
    assert 'ALGORITHMS = ["ES256", "RS256"]' in auth, "never HS256 and never none"
    assert 'role !== "authenticated"' in auth and "is_anonymous" in auth


def test_no_secret_is_written_into_the_functions():
    for path in FUNCTIONS.rglob("*.ts"):
        if "tests" in path.parts:
            continue                                     # the tests hold fake tokens on purpose
        source = path.read_text(encoding="utf-8")
        assert not re.search(r"sb_secret_|eyJhbGciOi|AIza[0-9A-Za-z_-]{20,}|postgres(ql)?://[^\s\"']*:[^\s\"'@]+@", source), path.name


def test_the_generated_name_filter_data_is_fresh():
    """nameFilterData.ts is written from name_filter.py by scripts/gen_edge_name_filter.py; a word added to one and not the other fails here."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_name_filter.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "run `python scripts/gen_edge_name_filter.py` to regenerate supabase/functions/_shared/nameFilterData.ts"


def _run_edge_parity(tmp_path, payload):
    if shutil.which("npx") is None:
        pytest.skip("npx is not installed (Deno comes from npm)")
    path = tmp_path / "input.json"
    path.write_text(json.dumps(payload), encoding="utf-8")
    run = subprocess.run(["npx", "--yes", "deno", "run", "--allow-read", "--config", str(FUNCTIONS / "deno.json"), str(FUNCTIONS / "tests" / "parity_more.check.ts"), str(path)],
                         capture_output=True, text=True, encoding="utf-8", shell=sys.platform == "win32", timeout=600)
    assert run.returncode == 0, run.stderr[-2000:]
    return json.loads(run.stdout)


def test_werkzeug_password_hashes_verify_in_typescript_exactly_as_in_python(tmp_path):
    """Every hash method Werkzeug can have written (scrypt of several costs, pbkdf2 of every digest), unicode passwords, wrong passwords and
    stored values of every wrong shape: TypeScript must say what Python's check_password_hash says (where Python raises, 'no match')."""
    from werkzeug.security import check_password_hash, generate_password_hash
    rng = random.Random(7)
    passwords = ["old-password-1", "x", "pässwörd-☃", "\U0001f3cb" * 5, "a" * 200, "with space and \t tab", "สวัสดี", "ñ", "café", "café", "\u0000nul"[1:]]
    methods = ["scrypt:1024:8:1", "scrypt:2048:8:2", "scrypt:16384:4:1", "pbkdf2:sha256:1000", "pbkdf2:sha1:500", "pbkdf2:sha224:300", "pbkdf2:sha384:300", "pbkdf2:sha512:300", "pbkdf2:sha256:1"]
    pairs, expected = [], []
    for method in methods:
        for pw in rng.sample(passwords, 4):
            stored = generate_password_hash(pw, method=method)
            for attempt in (pw, pw + "x", pw[:-1], pw.upper(), ""):
                pairs.append([stored, attempt])
                expected.append(check_password_hash(stored, attempt))
    good = generate_password_hash("x", method="scrypt:1024:8:1")
    method, salt, digest = good.split("$")
    malformed = ["", "plain", "$$", "x$y", f"{method}${salt}", f"md5${salt}${digest}", f"scrypt${salt}${digest}", f"scrypt:1024:8${salt}${digest}", f"{method}${salt}${digest[:-2]}",
                 f"{method}${salt}${digest}00", f"{method}${salt}${digest.upper()}", f"{method}${salt}x${digest}", f"{method}${salt}$", f"{method}$${digest}", f"pbkdf2:md5:10${salt}${digest}"]
    for stored in malformed:
        pairs.append([stored, "x"])
        try:
            expected.append(check_password_hash(stored, "x"))
        except ValueError:
            expected.append(False)
    answers = _run_edge_parity(tmp_path, {"hashes": pairs})["hashes"]
    assert answers == expected
    assert sum(expected) >= 36, "the corpus must contain plenty of real matches"


def _images():
    """Pictures Pillow makes, in every format and mode the app might meet, and damaged versions of them."""
    import base64
    import io
    from PIL import Image
    rng = random.Random(3)
    out = {}
    for fmt, kwargs in (("PNG", {}), ("PNG", {"optimize": True}), ("JPEG", {"quality": 90}), ("JPEG", {"progressive": True}), ("JPEG", {"subsampling": 0}), ("WEBP", {"lossless": True}),
                        ("WEBP", {"quality": 60}), ("GIF", {}), ("BMP", {}), ("TIFF", {})):
        for mode in ("RGB", "L", "RGBA", "P"):
            if fmt == "JPEG" and mode in ("RGBA", "P"):
                continue
            if fmt == "GIF" and mode == "RGBA":
                continue
            for size in ((1, 1), (5, 3), (64, 48), (300, 200)):
                image = Image.effect_noise(size, 40).convert(mode if mode != "P" else "RGB")
                if mode == "P":
                    image = image.convert("P")
                buffer = io.BytesIO()
                image.save(buffer, fmt, **kwargs)
                out[f"{fmt}-{mode}-{size}-{sorted(kwargs)}"] = buffer.getvalue()
    return out


def test_images_are_judged_in_typescript_as_pillow_judges_them(tmp_path):
    """Real pictures in the three formats the app takes are accepted with the right extension and type; GIF, BMP and TIFF are 'unsupported'; and the ways a
    PNG can be damaged (a flipped byte, a cut-off file) are refused, as Pillow's verify() refuses them. (JPEG and WebP damage is not compared byte by byte:
    Pillow's own checks there are weaker or stronger in places, and what matters is that cut-off files are not taken.)"""
    import base64
    import io
    from PIL import Image
    samples = _images()
    rng = random.Random(5)
    cases, expected = [], []

    def pillow(data):
        try:
            probe = Image.open(io.BytesIO(data))
            fmt = probe.format
            probe.verify()
        except Exception:                    # noqa: BLE001
            return "ERR:400:That file isn't a readable image."
        if fmt not in ("JPEG", "PNG", "WEBP"):
            return "ERR:400:Unsupported image format."
        return {"JPEG": [".jpg", "image/jpeg"], "PNG": [".png", "image/png"], "WEBP": [".webp", "image/webp"]}[fmt]

    for name, data in samples.items():
        cases.append(base64.b64encode(data).decode())
        expected.append(pillow(data))
        if name.startswith("PNG") and len(data) > 40:
            for _ in range(3):
                damaged = bytearray(data)
                damaged[rng.randrange(8, len(damaged))] ^= 1 << rng.randrange(8)
                cases.append(base64.b64encode(bytes(damaged)).decode())
                expected.append(pillow(bytes(damaged)))
            cut = data[: rng.randrange(8, len(data) - 1)]
            cases.append(base64.b64encode(cut).decode())
            expected.append(pillow(cut))
    answers = _run_edge_parity(tmp_path, {"images": cases})["images"]
    mismatches = [(i, a, e) for i, (a, e) in enumerate(zip(answers, expected)) if a != e]
    assert not mismatches, f"{len(mismatches)} of {len(cases)} differ, first: {mismatches[:3]!r}"
    assert sum(1 for e in expected if isinstance(e, list)) > 60 and sum(1 for e in expected if isinstance(e, str)) > 60


def test_images_cut_off_before_their_end_are_refused_whatever_the_format(tmp_path):
    import base64
    samples = {k: v for k, v in _images().items() if k.split("-")[0] in ("PNG", "JPEG", "WEBP") and len(v) > 200}
    rng = random.Random(9)
    cases = []
    for data in list(samples.values())[:60]:
        cases.append(base64.b64encode(data[: rng.randrange(1, 12)]).decode())       # only a few bytes of it
    answers = _run_edge_parity(tmp_path, {"images": cases})["images"]
    assert all(isinstance(a, str) and a.startswith("ERR:") for a in answers), answers


def test_the_generated_chat_data_is_fresh():
    """chatData.ts (the Coach's prompt and the health-source catalog) is written from coach_chat.py and health_sources.py."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_chat_data.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "run `python scripts/gen_edge_chat_data.py` to regenerate supabase/functions/_shared/chatData.ts"


def test_the_generated_coaching_data_is_fresh():
    """coachingData.ts (the body-fat ranges and tuning constants) is written from coaching_engine.py."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_coaching_data.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "run `python scripts/gen_edge_coaching_data.py` to regenerate supabase/functions/_shared/coachingData.ts"


def test_the_generated_title_data_is_fresh():
    """titleData.ts (the letters whose str.title() is not their upper case) is written from Python's own tables."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_title_data.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "run `python scripts/gen_edge_title_data.py` to regenerate supabase/functions/_shared/titleData.ts"


def test_the_generated_food_data_is_fresh():
    """foodData.ts (the food-photo prompt, the plausible-nutrition bounds and the product-database addresses) is written from the Python food modules."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_food_data.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "run `python scripts/gen_edge_food_data.py` to regenerate supabase/functions/_shared/foodData.ts"


def test_a_bad_json_answer_from_a_product_database_reads_as_unreachable_in_python_too():
    """barcode_scanner catches RequestException before ValueError, and requests' own JSONDecodeError is both: the 'unexpected response' message is never reached, which is why the TypeScript has one message for every failure."""
    import requests
    assert issubclass(requests.exceptions.JSONDecodeError, requests.RequestException)
    assert issubclass(requests.exceptions.JSONDecodeError, ValueError)


def test_the_generated_workout_data_is_fresh():
    """workoutData.ts (the exercise library: categories in order, and where each can be done) is written from workout_library.py."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_workout_data.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "run `python scripts/gen_edge_workout_data.py` to regenerate supabase/functions/_shared/workoutData.ts"


# ---- 8g1: the lift grader ------------------------------------------------------------------------------------------------------


def test_the_generated_form_grader_data_is_fresh():
    """_shared/analyzeData.ts is written from analyze_form_gemini.py and trim_video.py by scripts/gen_edge_analyze_data.py."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_analyze_data.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "analyzeData.ts is stale: run `python scripts/gen_edge_analyze_data.py`"


def test_the_form_grader_keeps_the_websites_shape_of_answer():
    """/api/analyze answers {ok, id, exercise_label, scores, favored, reps, sections, feedback_text, created_at, created_at_ms, video_url}, the shape the
    website's result_json had and the app reads; the history rows carry exercise_label, overall_score, reps, created_at and has_video."""
    ts = text("_shared", "analyze.ts")
    answer = ast_free_block(ts, "export function resultJson")
    for key in ("ok", "id", "exercise_label", "overall_score", "stretch_score", "squeeze_score", "favored", "reps", "sections", "feedback_text", "created_at", "created_at_ms", "video_url"):
        assert re.search(rf"\b{key}:", answer), key
    for key in ("exercise_label", "overall_score", "reps", "created_at", "has_video"):
        assert re.search(rf"\b{key}\b", ts), key


# ---- 8g2: the challenge clip ---------------------------------------------------------------------------------------------------------


def test_the_generated_challenge_data_is_fresh():
    """_shared/challengeData.ts is written from rep_form_analyzer.py and video_trimmer.py by scripts/gen_edge_challenge_data.py."""
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_edge_challenge_data.py"), "--check"], capture_output=True, text=True)
    assert result.returncode == 0, "challengeData.ts is stale: run `python scripts/gen_edge_challenge_data.py`"


def test_the_challenge_counter_says_what_the_python_says():
    """The words a person reads when a clip cannot be counted, the tries and the pauses, are the website's (rep_form_analyzer.py), and the route keeps
    the messages, the daily hold and the usage event the website's route had.
    (The instructions and the reading of the answer are proved byte for byte by the golden file.)"""
    ts = text("_shared", "challengeClip.ts")
    python = (ROOT / "rep_form_analyzer.py").read_text(encoding="utf-8") + (ROOT / "video_trimmer.py").read_text(encoding="utf-8")
    for message in ("The rep counter is busy right now (high demand).", "Please wait a moment and record again.", "An error has occurred. Please record again.",
                    "Couldn't count reps from the video. Please try a clearer recording.", "Unknown challenge exercise: ", "That recording couldn't be processed",
                    "Please record for at least a few seconds and try again."):
        assert message in ts and message in python, message
    assert "const TRANSIENT = new Set([429, 500, 503])" in ts and "return code in (429, 500, 503)" in python
    assert "2000 * (attempt + 1)" in ts and "time.sleep(2 * (attempt + 1))" in python
    route = text("api", "routes", "social.ts")
    for message in ("Challenge not found.", "No video uploaded.", "Unsupported video format.", "You've already recorded an attempt for this exercise today — try again tomorrow.", "limitReached"):
        assert message in route, message
    assert 'track(services.db, userId, "challenge_submission")' in route
    assert "reserveDailyAttempt" in route and "releaseDailyAttempt" in route
