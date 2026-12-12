"""Guards for the native app's source (mobile/): the things that cross the boundary between it and the rest of the repo.
Its own logic is tested by Jest (`cd mobile && npm run check`); these cover what Jest cannot see from inside."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
MOBILE = ROOT / "mobile"
SECRET_SHAPES = re.compile(r"sb_secret_[A-Za-z0-9_-]{8,}|service_role|SERVICE_ROLE|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.")


def text(path):
    return Path(path).read_text(encoding="utf-8")



# The server is the Edge Function (supabase/functions). These read its constants straight from the TypeScript, so a value the
# app shows or sends is pinned to the value the server actually uses.
EDGE = ROOT / "supabase" / "functions"


def edge(rel):
    return text(EDGE / rel)


def edge_list(rel, name):
    """The quoted items of `export const NAME = [...]` in an Edge Function source file."""
    block = re.search(rf"export const {name}\b[^=]*= \[(.*?)\]", edge(rel), re.S)
    assert block, f"{name} not found in {rel}"
    return re.findall(r"[\"']([^\"']+)[\"']", block.group(1))


def edge_number(rel, name):
    found = re.search(rf"export const {name}\b[^=]*= ([0-9_]+)", edge(rel))
    assert found, f"{name} not found in {rel}"
    return int(found.group(1).replace("_", ""))


def edge_routes():
    """Every path the function serves, as written in its route table (`router.get("/api/...")`)."""
    return set(re.findall(r'router\.\w+\("(/api/[^"]*)"', "".join(text(f) for f in sorted((EDGE / "api" / "routes").glob("*.ts")))))

def app_config():
    return json.loads(text(MOBILE / "app.json"))["expo"]


def source_files():
    for folder in (MOBILE / "src", MOBILE / "scripts"):
        for path in folder.rglob("*"):
            if path.is_file() and path.suffix in {".ts", ".tsx", ".js", ".json"}:
                yield path


# -- it is an update to the existing App Store listing ----------------------------------------------------------------------

def test_the_bundle_id_is_the_existing_listings():
    existing = json.loads(text(ROOT / "capacitor.config.json"))["appId"]
    assert app_config()["ios"]["bundleIdentifier"] == existing == "com.benchanakatkul.repcheck"


def test_it_is_universal_and_offers_sign_in_with_apple():
    ios = app_config()["ios"]
    assert ios["supportsTablet"] is True, "the listing ships Universal (IOS_APP_STORE.md)"
    assert ios["usesAppleSignIn"] is True, "Guideline 4.8: a login with Google must also offer Apple"
    assert "expo-apple-authentication" in app_config()["plugins"]


def test_it_declares_no_non_exempt_encryption_like_the_current_app():
    assert app_config()["ios"]["infoPlist"]["ITSAppUsesNonExemptEncryption"] is False


def test_the_version_is_above_every_version_the_store_has_seen():
    store = [int(n) for n in "0.12.10".split(".")]          # IOS_APP_STORE.md: the last approved release
    mine = [int(n) for n in app_config()["version"].split(".")]
    assert mine > store


# -- nothing secret ships inside the app -------------------------------------------------------------------------------------

def test_mobile_env_files_are_ignored_and_the_example_holds_only_placeholders():
    ignored = subprocess.run(["git", "check-ignore", "-q", "mobile/.env"], cwd=ROOT).returncode == 0
    assert ignored, "mobile/.env must be gitignored"
    example = text(MOBILE / ".env.example")
    assert "sb_publishable_..." in example and "<project-ref>" in example
    assert not SECRET_SHAPES.search(example)
    for line in example.splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            assert line.split("=", 1)[0].startswith("EXPO_PUBLIC_"), f"{line!r} would not even reach the app, and must not be a secret"


def test_no_secret_key_material_appears_in_the_apps_source():
    allowed = {"config.ts", "config.test.ts"}                # the guard that REFUSES a secret key has to name it
    for path in source_files():
        if path.name in allowed:
            continue
        found = SECRET_SHAPES.search(text(path))
        assert not found, f"{path.relative_to(ROOT)} contains {found.group(0)[:20]!r}"


def test_the_app_never_reads_a_non_public_environment_variable():
    for path in source_files():
        for name in re.findall(r"process\.env\.([A-Z0-9_]+)", text(path)):
            assert name.startswith("EXPO_PUBLIC_") or name == "NODE_ENV", f"{path.name} reads process.env.{name}, which a build would not inline"


def test_neither_image_ships_the_apps_sources():
    ignored = text(ROOT / ".dockerignore").splitlines()
    assert "mobile/" in ignored


# -- the app says what the website says --------------------------------------------------------------------------------------

def normalise(markup):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", markup)).strip()


def test_the_sign_up_consent_notice_is_the_websites_word_for_word():
    """Guideline 5.1.2(i): the specific disclosure that review accepted must not drift when it moves into the app."""
    website = re.search(r'<p class="auth-consent">(.*?)</p>', text(ROOT / "templates" / "signup.html"), re.S).group(1)
    en = json.loads(text(MOBILE / "src" / "i18n" / "app.en.json"))
    ours = "".join(en[f"app.auth.consent.{part}"] for part in ("pre", "terms", "mid", "privacy", "post"))
    assert normalise(ours) == normalise(website)


def test_the_sign_up_notice_opens_the_policy_pages_inside_the_app():
    """A signed-out person can read Terms and Privacy before making an account: the app carries them (mobile/src/legal), no website needed."""
    screen = text(MOBILE / "src" / "app" / "(auth)" / "sign-in.tsx")
    assert "params: { page: 'terms' }" in screen and "params: { page: 'privacy' }" in screen
    assert "onrender.com" not in screen and "openBrowserAsync" not in screen
    layout = text(MOBILE / "src" / "app" / "_layout.tsx")
    stack = layout[layout.index("<Stack screenOptions"):]
    assert stack.index('name="legal/[page]"') < stack.index("<Stack.Protected"), "the legal route sits outside every sign-in guard"


# -- the generated types match the live schema --------------------------------------------------------------------------------

def test_the_generated_database_types_match_the_live_project():
    from test_supabase_rls import needs_api, needs_db            # skip rules shared with the other live suites
    if needs_api.args[0] or needs_db.args[0]:
        pytest.skip("needs the Supabase variables in .env")
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_supabase_types.py"), "--check"], cwd=ROOT, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


def test_the_types_only_cover_tables_the_app_may_read_and_name_no_server_only_table():
    generated = text(MOBILE / "src" / "supabase" / "database.types.ts")
    for server_only in ("rate_limits", "usage_events", "content_reports", "ai_reports", "waitlist", "auth_throttle", "legacy_password_hashes", "friends", "challenges", "challenge_submissions"):
        assert not re.search(rf"^\s+{server_only}: \{{", generated, re.M), f"{server_only} is server-only: the app goes through the API"
    assert re.search(r"^\s+nutrition_entries: \{", generated, re.M)


# -- the analyze screens agree with the server that grades the clip ------------------------------------------------------------

def test_the_app_names_the_extensions_the_server_accepts():
    server = set(edge_list("_shared/analyze.ts", "ALLOWED_EXTENSIONS")) | set(edge_list("_shared/analyze.ts", "RECORDED_EXTENSIONS"))
    source = text(MOBILE / "src" / "api" / "analyze.ts")
    listed = re.search(r"const EXTENSIONS = \[(.*?)\] as const", source, re.S).group(1)
    assert {f".{name}" for name in re.findall(r"'(\w+)'", listed)} == server


def test_the_app_never_films_longer_than_the_server_will_grade():
    from trim_video import DURATION_SECONDS, START_SECONDS
    source = text(MOBILE / "src" / "ui" / "videos.ts")
    seconds = int(re.search(r"MAX_RECORD_SECONDS = (\d+)", source).group(1))
    assert seconds == START_SECONDS + DURATION_SECONDS


def test_the_app_says_how_many_analyses_the_server_keeps():
    HISTORY_KEEP = edge_number("_shared/analyze.ts", "HISTORY_KEEP")
    en = json.loads(text(MOBILE / "src" / "i18n" / "app.en.json"))
    th = json.loads(text(MOBILE / "src" / "i18n" / "app.th.json"))
    assert str(HISTORY_KEEP) in en["app.analyze.notFound"] and str(HISTORY_KEEP) in th["app.analyze.notFound"]


def test_the_camera_and_microphone_are_explained_for_filming_a_set():
    """Guideline 5.1.1: each permission prompt must say what it is for. The picker records sound with a video, so it needs the microphone text."""
    picker = next(p for p in app_config()["plugins"] if isinstance(p, list) and p[0] == "expo-image-picker")[1]
    for key in ("photosPermission", "cameraPermission", "microphonePermission"):
        assert picker.get(key), f"expo-image-picker needs {key}"
    assert "form" in picker["cameraPermission"] and "form" in picker["photosPermission"]
    assert "expo-video" in app_config()["plugins"]


# -- the chats agree with the server that answers them ---------------------------------------------------------------------------

def chat_source():
    return text(MOBILE / "src" / "logic" / "chat.ts")


def test_the_report_reasons_and_chats_are_the_servers():
    AI_REPORT_FEATURES = tuple(edge_list("_shared/social.ts", "AI_REPORT_FEATURES"))
    AI_REPORT_REASONS = tuple(edge_list("_shared/social.ts", "AI_REPORT_REASONS"))
    source = chat_source()
    reasons = re.search(r"REPORT_REASONS = \[(.*?)\] as const", source, re.S).group(1)
    assert tuple(re.findall(r"'(\w+)'", reasons)) == AI_REPORT_REASONS
    feature = re.search(r"type ReportFeature = (.*?);", source).group(1)
    assert tuple(re.findall(r"'(\w+)'", feature)) == AI_REPORT_FEATURES


def test_the_message_limit_and_citation_rules_are_the_servers_and_the_websites():
    MAX_MESSAGE_CHARS = edge_number("_shared/chats.ts", "MAX_MESSAGE_CHARS")
    source = chat_source()
    assert int(re.search(r"MAX_MESSAGE_CHARS = (\d+)", source).group(1)) == MAX_MESSAGE_CHARS
    website = text(ROOT / "static" / "ai_sources.js")
    assert "MAX_SOURCES = 3;" in source and "MAX_SOURCES = 3;" in website
    link_rule = r"/^https:\/\/[^\s" + "\"'" + r"<>]+$/"
    assert link_rule in source and link_rule in website, "a citation link is plain https, by the same pattern"


def test_the_coach_is_sent_its_own_role_name_and_the_others_theirs():
    assert 'turn.get("role") == "coach"' in text(ROOT / "coach_chat.py")
    assert 'turn.get("role") == "assistant"' in text(ROOT / "workout_chat.py")
    assert 'turn.get("role") == "assistant"' in text(ROOT / "analyze_chat.py")
    screen = text(MOBILE / "src" / "features" / "chat" / "CoachScreen.tsx")
    assert "historyForServer(history, 'coach')" in screen


def test_every_ai_reply_is_drawn_with_its_sources_disclaimer_and_report_button():
    """Guidelines 1.4.1 and 4.7.1. The chat view must put the footer under a reply, and the footer must carry all three."""
    assert "<ReplyFooter" in text(MOBILE / "src" / "features" / "chat" / "ChatView.tsx")
    footer = text(MOBILE / "src" / "features" / "chat" / "SourcesFooter.tsx")
    for needed in ("aiSources.label", "aiSources.all", "aiSources.disclaimer", "aiReport.button", "reportReply("):
        assert needed in footer


def test_the_sources_page_the_app_links_to_opens_without_an_account():
    footer = text(MOBILE / "src" / "features" / "chat" / "SourcesFooter.tsx")
    assert "https://repcheck-q0m4.onrender.com/sources" in footer
    assert '"health_sources_page"' in text(ROOT / "app.py")
    assert '@app.route("/sources"' in text(ROOT / "app.py")


def test_the_analysis_chat_is_told_what_the_website_tells_it():
    """The context the model gets about an analysis is the website's, field for field, and the server really sends every field."""
    website = re.search(r"AnalyzeChatWidget\.init\(\{(.*?)\}\);", text(ROOT / "templates" / "index.html"), re.S).group(1)
    sent = set(re.findall(r"^\s*(\w+):", website, re.M))
    source = chat_source()
    ours = set(re.findall(r"^\s+(\w+): analysis\.", re.search(r"function analysisChatContext.*?\n}\n", source, re.S).group(0), re.M))
    assert ours == sent == {"id", "created_at_ms", "exercise_label", "overall_score", "stretch_score", "squeeze_score", "reps", "feedback_text"}
    returned = re.search(r"export function resultJson.*?\n}\n", edge("_shared/analyze.ts"), re.S).group(0)
    assert sent <= set(re.findall(r"(\w+):", returned)), "the server's analysis answer carries every field the chat is told"


def test_an_analysis_chat_closes_when_the_website_closes_it():
    widget = text(ROOT / "static" / "analyze_chat_widget.js")
    assert "LOCK_AFTER_MS = 24 * 60 * 60 * 1000" in widget
    assert "ANALYSIS_CHAT_WINDOW_MS = 24 * 60 * 60 * 1000" in chat_source()


def test_the_workout_chat_is_told_the_summary_the_server_reads_in_the_websites_proportions():
    summary = text(MOBILE / "src" / "logic" / "workoutSummary.ts")
    website = text(ROOT / "templates" / "workouts.html")
    for name in ("RECENT_DAYS", "EXERCISE_HISTORY_SESSIONS", "MAX_EXERCISES_IN_HISTORY"):
        ours = re.search(rf"export const {name} = (\d+);", summary).group(1)
        theirs = re.search(rf"const {name} = (\d+);", website).group(1)
        assert ours == theirs, name
    assert "workout_summary" in text(ROOT / "workout_chat.py")
    assert "workout_summary" in text(MOBILE / "src" / "features" / "chat" / "WorkoutChatScreen.tsx")
    assert "workout_summary: buildRecentWorkoutSummary()" in website


def test_the_workout_chat_only_takes_questions_on_today():
    screen = text(MOBILE / "src" / "features" / "chat" / "WorkoutChatScreen.tsx")
    assert "closedText={isToday ? undefined" in screen
    assert "isSelectedDateToday" in text(ROOT / "templates" / "workouts.html")


# -- settings and the account ------------------------------------------------------------------------------------------------

def test_the_deletion_grace_period_the_app_states_is_the_servers():
    GRACE_DAYS = edge_number("_shared/accounts.ts", "GRACE_DAYS")
    assert int(re.search(r"ACCOUNT_GRACE_DAYS = (\d+);", text(MOBILE / "src" / "logic" / "account.ts")).group(1)) == GRACE_DAYS


def test_every_page_settings_lists_is_a_screen_in_the_app_and_still_public_on_the_website():
    """Settings opens each policy inside the app. The website's copy must stay public until it is retired: App Store Connect needs a privacy-policy URL Apple can open."""
    links = text(MOBILE / "src" / "links.ts")
    keys = re.findall(r"\{ key: '(\w+)', label:", links)
    assert sorted(keys) == ["cookies", "privacy", "refunds", "sources", "support", "terms"]
    pages = json.loads((MOBILE / "src" / "legal" / "pages.generated.json").read_text(encoding="utf-8"))["pages"]
    assert sorted(pages) == sorted(keys), "every page Settings lists has its text in the app"
    endpoints = {"support": "support", "privacy": "privacy", "terms": "terms", "cookies": "cookies", "refunds": "refunds", "sources": "health_sources_page"}
    app = text(ROOT / "app.py")
    public = app[app.index("_PUBLIC_ENDPOINTS"):app.index("@app.before_request")]
    for key, endpoint in endpoints.items():
        assert f'"{endpoint}"' in public, f"{endpoint} must be public"
    assert 'id="ai"' in text(ROOT / "templates" / "privacy.html"), "the AI switch opens the privacy page at its AI section"
    ai_ids = [b.get("id") for b in pages["privacy"]["blocks"]]
    assert "ai" in ai_ids
    settings = text(MOBILE / "src" / "features" / "settings" / "SettingsScreen.tsx")
    assert "params: AI_PRIVACY" in settings and "pathname: '/legal/[page]', params: { page: link.key }" in settings


def test_the_app_can_delete_withdraw_and_rename_through_the_servers_routes():
    endpoints = text(MOBILE / "src" / "api" / "endpoints.ts")
    for call in ("api.del('/api/account')", "api.post('/api/account/restore')", "api.post('/api/ai-consent'", "api.post('/api/account', { name })"):
        assert call in endpoints, call
    account = edge("api/routes/account.ts")
    for route in ('router.delete("/api/account"', 'router.post("/api/account/restore"', 'router.post("/api/account"'):
        assert route in account, route
    settings = text(MOBILE / "src" / "features" / "settings" / "SettingsScreen.tsx")
    assert "scheduleDeletion" in settings and "restoreAccount" in settings and "setAiConsent(!on)" in settings


# -- the coaching wizard agrees with the engine that does the maths --------------------------------------------------------------

def coaching_source():
    return text(MOBILE / "src" / "logic" / "coachingProfile.ts")


def test_the_wizards_rate_limits_are_the_engines():
    import coaching_engine as engine
    source = coaching_source()

    def number(name):
        return float(re.search(rf"export const {name} = ([0-9.]+);", source).group(1))

    assert number("LOSS_RATE_MIN_PCT") == engine.LOSS_RATE_MIN_PCT
    assert number("LOSS_RATE_MAX_PCT") == engine.LOSS_RATE_MAX_PCT
    assert number("GAIN_RATE_MIN_PCT") == engine.GAIN_RATE_MIN_PCT
    assert number("GAIN_RATE_DEFAULT_PCT") == engine.GAIN_RATE_DEFAULT_PCT
    assert number("RATE_REFERENCE_WEIGHT_KG") == 75
    assert abs(number("LOSS_STANDARD_MIN_KG_PER_WEEK") / 75 * 100 - engine.LOSS_RATE_DEFAULT_PCT) < 1e-9
    assert abs(number("GAIN_STANDARD_MAX_KG_PER_WEEK") / 75 * 100 - engine.GAIN_RATE_MAX_PCT) < 1e-9


def test_the_wizards_choices_are_the_ones_the_server_accepts():
    source = coaching_source()

    def choices(name):
        return re.findall(r"'(\w+)'", re.search(rf"export const {name} = \[(.*?)\] as const;", source, re.S).group(1))

    # validateProfile() checks each answer with oneOf(<variable>, [...]); those lists are what the server accepts.
    check = re.search(r"export function validateProfile.*?\n}\n", edge("_shared/coaching.ts"), re.S).group(0)
    accepted = {var: re.findall(r'"(\w+)"', items) for var, items in re.findall(r"oneOf\((\w+), \[(.*?)\]\)", check)}
    for variable, name in (("aspiration", "ASPIRATIONS"), ("gender", "GENDERS"), ("activity", "ACTIVITY_LEVELS"), ("protein", "PROTEIN_LEVELS"), ("diet", "DIETS")):
        options = choices(name)
        assert options, name
        assert sorted(options) == sorted(accepted[variable]), (name, options, accepted[variable])


def test_the_body_types_and_their_pictures_are_the_engines_and_the_websites():
    import coaching_engine as engine
    ranges = json.loads(text(MOBILE / "src" / "data" / "bodyfat.json"))
    assert [r["id"] for r in ranges["male"]] == [r["id"] for r in engine.MALE_BODY_FAT_RANGES]
    assert [r["id"] for r in ranges["female"]] == [r["id"] for r in engine.FEMALE_BODY_FAT_RANGES]
    assert [r["label"] for r in ranges["male"] + ranges["female"]] == [r["label"] for r in engine.MALE_BODY_FAT_RANGES + engine.FEMALE_BODY_FAT_RANGES]
    pictures = text(MOBILE / "src" / "features" / "coaching" / "bodyImages.ts")
    for entry in ranges["male"] + ranges["female"]:
        mine = MOBILE / "assets" / "bodyfat" / f"{entry['id']}.webp"
        assert mine.read_bytes() == (ROOT / "static" / "bodyfat" / f"{entry['id']}.webp").read_bytes(), entry["id"]
        assert f"assets/bodyfat/{entry['id']}.webp" in pictures, entry["id"]


def test_the_wizards_request_has_every_field_the_server_reads():
    source = coaching_source()
    body = re.search(r"export function calculateBody.*?\n}\n", source, re.S).group(0)
    sent = set(re.findall(r"^\s+(\w+):", body, re.M))
    assert sent == {"aspiration", "gender", "weight_kg", "height_cm", "body_fat_range_id", "activity_level", "protein_preference", "diet_preference", "distribution", "loss_rate_pct", "gain_rate_pct", "training_days"}
    website = text(ROOT / "static" / "coaching.js")
    for field in sent:
        assert f"{field}:" in website, field


def test_the_wizard_saves_into_columns_that_exist():
    migration = "".join(path.read_text(encoding="utf-8") for path in sorted((ROOT / "supabase" / "migrations").glob("*.sql")))
    block = migration[migration.index("create table public.coaching_profiles"):]
    block = block[:block.index(");")]
    columns = set(re.findall(r"^\s+(\w+)\s", block, re.M))
    mapper = text(MOBILE / "src" / "data" / "mappers.ts")
    written = re.search(r"export function coachingRowFromData.*?\n}\n", mapper, re.S).group(0)
    for column in set(re.findall(r"^\s+(\w+):", written, re.M)) - {"user_id"}:
        assert column in columns, column
    assert "grant update (onboarding_completed) on public.profiles to authenticated" in migration


# -- the weekly check-in agrees with the website and the server ---------------------------------------------------------------------

def checkin_source():
    return text(MOBILE / "src" / "logic" / "checkin.ts")


def test_the_checkins_request_has_every_field_the_server_reads():
    source = checkin_source()
    body = re.search(r"export function checkinRequest.*?\n}\n", source, re.S).group(0)
    body = body[body.index("return {"):]
    sent = set(re.findall(r"^\s+(\w+):", body, re.M))
    assert sent == {"aspiration", "gender", "weight_kg", "body_fat_range_id", "activity_level", "protein_preference", "diet_preference", "loss_rate_pct", "gain_rate_pct",
                    "current_targets", "week_weight_entries", "week_calorie_days", "photo_ids"}
    website = text(ROOT / "static" / "coaching.js")
    route = edge("api/routes/coaching.ts") + edge("_shared/coaching.ts") + edge("_shared/checkin.ts")
    for field in sent:
        assert f"{field}:" in website, field
    for field in ("current_targets", "week_weight_entries", "week_calorie_days", "photo_ids"):
        assert field in route, field
    # the day lists the server averages are { date, kg } / { date, calories }, as the website sends them
    assert "{ date: w.day, kg: w.kg }" in source and "{ date: d.day, calories: d.calories }" in source


def test_the_checkins_cadence_calories_and_streak_are_the_websites():
    source = checkin_source()
    website = text(ROOT / "static" / "coaching.js")
    assert re.search(r"export const CHECKIN_INTERVAL_DAYS = 7;", source) and "Math.max(0, 7 - daysSince(lastCheck))" in website
    assert "Math.round(goals.protein * 4 + goals.fat * 9 + goals.carbs * 4)" in source
    assert "Math.round(currentGoals.protein * 4 + currentGoals.fat * 9 + currentGoals.carbs * 4)" in website
    assert 'RepCheckStreak.mark("checkin")' in website
    assert "'checkin'" in text(MOBILE / "src" / "data" / "access.ts")


def test_the_checkins_photos_are_what_the_server_takes():
    source = text(MOBILE / "src" / "api" / "coaching.ts")
    angles = re.search(r"export type PhotoAngle = (.*?);", source).group(1)
    assert tuple(re.findall(r"'(\w+)'", angles)) == tuple(edge_list("_shared/photos.ts", "ANGLES"))
    route = edge("api/routes/photos.ts")
    for field in ("photo", "angle", "date"):
        assert f"form.append('{field}'" in source, field
        assert f'form.get("{field}")' in route, field
    assert "/api/checkin/photo" in source and "/api/checkin/photo" in edge_routes()
    # the wait leaves room for the model's own cap plus the upload and the trip
    timeout = int(re.search(r"CHECKIN_TIMEOUT_MS = ([0-9_]+);", source).group(1).replace("_", ""))
    assert timeout >= edge_number("_shared/checkin.ts", "CHECKIN_TIMEOUT_MS") + 15_000


def test_the_checkin_saves_into_columns_that_exist():
    migration = "".join(path.read_text(encoding="utf-8") for path in sorted((ROOT / "supabase" / "migrations").glob("*.sql")))
    block = migration[migration.index("create table public.coaching_profiles"):]
    block = block[:block.index(");")]
    columns = set(re.findall(r"^\s+(\w+)\s", block, re.M))
    mapper = text(MOBILE / "src" / "data" / "mappers.ts")
    written = re.search(r"export function coachingRowAfterCheckin.*?\n}\n", mapper, re.S).group(0)
    used = set(re.findall(r"\b(last_adjustment_\w+|goal_\w+_(?:weight_kg|aspiration)|[a-z_]+_on)\b", written)) - {"checkin_on"}
    assert used >= {"last_adjustment_on", "last_adjustment_reason", "last_adjustment_delta", "last_adjustment_at", "goal_handled_weight_kg", "goal_handled_aspiration", "goal_achieved_weight_kg", "goal_achieved_aspiration"}
    for column in used:
        assert column in columns, column


# -- friends, blocking and reporting agree with the server and the website ------------------------------------------------------------

def test_the_report_reasons_and_endpoints_are_the_servers():
    source = text(MOBILE / "src" / "api" / "social.ts")
    reasons = re.search(r"export const REPORT_REASONS = \[(.*?)\] as const;", source, re.S).group(1)
    assert tuple(re.findall(r"'(\w+)'", reasons)) == tuple(edge_list("_shared/social.ts", "REPORT_REASONS"))
    served = edge_routes()
    for path in re.findall(r"'(/api/(?:friends|safety)[^']*)'", source):
        assert path in served, path
    for field in ("user_id", "reason", "code"):
        assert f"{field}" in source
    sheet = text(MOBILE / "src" / "features" / "social" / "SafetySheet.tsx")
    website = text(ROOT / "static" / "safety.js")
    for key in re.findall(r"'(safety\.reason\.\w+)'", sheet):
        assert f'"{key}"' in website, key


def test_the_friend_qr_is_the_websites_link_and_the_code_limit_is_the_servers():
    logic = text(MOBILE / "src" / "logic" / "social.ts")
    assert f"MAX_FRIEND_CODE_CHARS = {edge_number('_shared/social.ts', 'MAX_FRIEND_CODE_CHARS')};" in logic
    assert "/friends?add=${encodeURIComponent(code)}" in logic
    assert 'friends?add={' in text(ROOT / "app.py")        # the website's own QR encodes the same page


def test_the_app_never_reads_contacts():
    """The website dropped 'suggest from contacts' (it read them and did nothing: Guideline 5.1.2); the app must not bring it back."""
    package = text(MOBILE / "package.json")
    assert "expo-contacts" not in package
    assert "NSContactsUsageDescription" not in text(MOBILE / "app.json")
    assert "suggestFromContacts" not in "".join(p.read_text(encoding="utf-8") for p in (MOBILE / "src" / "features").rglob("*.tsx"))


def test_every_place_another_persons_name_is_shown_can_report_and_block_them():
    """Guideline 1.2: the friends list is the one place another account's name shows so far; it must open the report / block sheet."""
    screen = text(MOBILE / "src" / "features" / "social" / "FriendsScreen.tsx")
    assert "<SafetySheet" in screen and "safety.moreActions" in screen
    assert "BlockedSection" in text(MOBILE / "src" / "features" / "settings" / "SettingsScreen.tsx")


# -- the daily challenge and leaderboard agree with the server -------------------------------------------------------------------------

def test_the_challenge_exercises_seconds_and_endpoints_are_the_servers():
    import video_trimmer
    logic = text(MOBILE / "src" / "logic" / "challenges.ts")
    listed = re.search(r"export const CHALLENGE_EXERCISES = \[(.*?)\] as const;", logic, re.S).group(1)
    server = re.search(r"export const CHALLENGE_EXERCISES[^=]*= \{(.*?)\}", edge("_shared/social.ts"), re.S).group(1)
    assert re.findall(r"'(\w+)'", listed) == re.findall(r"(\w+):", server)
    assert f"CHALLENGE_SECONDS = {video_trimmer.CHALLENGE_SECONDS};" in logic
    api = text(MOBILE / "src" / "api" / "challenges.ts")
    served = edge_routes()
    route = edge("api/routes/social.ts")
    for path in ("/api/challenges/today", "/api/challenges", "/api/leaderboard"):
        assert f"'{path}'" in api and path in served, path
    assert "/api/challenges/${encodeURIComponent(String(challengeId))}/submit" in api and "/api/challenges/<int:challenge_id>/submit" in served
    assert "form.append('video'" in api and '"video")' in route
    for key in ("limitReached", "total_reps", "totalEntries", "myRank", "attempted"):
        assert key in api and key in route + edge("_shared/social.ts"), key


def test_the_leaderboard_scopes_and_size_are_the_websites():
    logic = text(MOBILE / "src" / "logic" / "challenges.ts")
    assert re.search(r"export type LeaderboardScope = 'friends' \| 'global';", logic)
    board = re.search(r"export async function repsBoard.*?\n}\n", edge("_shared/social.ts"), re.S).group(0)
    assert 'scope !== "global"' in board, "the server reads 'global' as everyone and anything else as friends"
    assert "LEADERBOARD_LIMIT = 25;" in logic and "const LB_LIMIT = 25;" in text(ROOT / "templates" / "challenges.html")
    assert "DEFAULT_SCOPE: LeaderboardScope = 'global'" in logic and 'let lbScope = "global";' in text(ROOT / "templates" / "challenges.html")


def test_the_challenge_recording_is_muted_and_the_camera_text_says_why():
    sheet = text(MOBILE / "src" / "features" / "challenges" / "RecordSheet.tsx")
    assert "mute" in sheet and "maxDuration: CHALLENGE_SECONDS" in sheet
    camera = json.loads(text(MOBILE / "app.json"))["expo"]["plugins"]
    permission = next(p[1]["cameraPermission"] for p in camera if isinstance(p, list) and p[0] == "expo-camera")
    for word in ("barcodes", "QR", "meals", "challenge"):
        assert word in permission, word


# -- the HYROX race tracker agrees with the server and the website ---------------------------------------------------------------------

def test_the_hyrox_choices_and_flag_thresholds_are_the_servers():
    logic = text(MOBILE / "src" / "logic" / "hyrox.ts")

    def listed(name):
        return re.findall(r"'(\w+)'", re.search(rf"export const {name} = \[(.*?)\] as const;", logic, re.S).group(1))

    assert listed("GENDERS") == edge_list("_shared/social.ts", "HYROX_GENDERS")
    assert listed("CATEGORIES") == edge_list("_shared/social.ts", "HYROX_CATEGORIES")
    assert listed("FORMATS") == edge_list("_shared/social.ts", "HYROX_FORMATS")
    block = re.search(r"export const FLAG_THRESHOLD_SECONDS.*?\};", logic, re.S).group(0)
    found = {k: int(a) * 60 for k, a in re.findall(r"'([a-z]+\|[a-z]+)': (\d+) \* 60", block)}
    server_block = re.search(r"export const HYROX_MIN_PLAUSIBLE_SECONDS.*?\};", edge("_shared/social.ts"), re.S).group(0)
    server = {k: int(a) * 60 for k, a in re.findall(r'"([a-z]+\|[a-z]+)": (\d+) \* 60', server_block)}
    assert server and found == server      # a time the app flags is exactly a time the server refuses


def test_hyrox_races_are_saved_into_columns_that_exist():
    migration = "".join(path.read_text(encoding="utf-8") for path in sorted((ROOT / "supabase" / "migrations").glob("*.sql")))
    mappers = text(MOBILE / "src" / "data" / "mappers.ts")
    for table, function in (("hyrox_races", "hyroxRaceToRow"), ("hyrox_race_splits", "hyroxSplitToRow")):
        block = migration[migration.index(f"create table public.{table}"):]
        block = block[:block.index(");")]
        columns = set(re.findall(r"^\s+(\w+)\s", block, re.M)) | ({"extra"} if f"alter table public.{table}" in migration and "add column extra" in migration else set())
        written = re.search(rf"export function {function}.*?\n}}\n", mappers, re.S).group(0)
        for column in set(re.findall(r"^\s+(\w+):", written, re.M)):
            assert column in columns, (table, column)


def test_the_hyrox_leaderboard_post_matches_the_route_and_the_trademark_notice_is_shown():
    api = text(MOBILE / "src" / "api" / "hyrox.ts")
    assert "'/api/hyrox/results'" in api and "/api/hyrox/results" in edge_routes()
    server = edge("api/routes/social.ts") + edge("_shared/social.ts")
    for field in ("gender", "category", "format", "total_seconds"):
        assert field in api and field in server, field
    assert "hyrox.trademarkNote" in text(MOBILE / "src" / "features" / "hyrox" / "HyroxScreen.tsx")
    assert "not affiliated with, endorsed or sponsored by HYROX" in text(MOBILE / "src" / "i18n" / "en.json")


def test_the_hyrox_board_and_analysis_calls_match_the_routes():
    api = text(MOBILE / "src" / "api" / "hyrox.ts")
    served = edge_routes()
    social_side = edge("api/routes/social.ts") + edge("_shared/social.ts")
    planning_side = edge("api/routes/planning.ts") + edge("_shared/hyrox.ts")
    assert "'/api/hyrox/leaderboard'" in api and "/api/hyrox/leaderboard" in served
    assert "'/api/hyrox/analyze'" in api and "/api/hyrox/analyze" in served
    for field in ("gender", "category", "format", "user_id", "best_seconds", "totalEntries"):
        assert field in api and field in social_side, field
    for field in ("segments", "overall_detail", "tips", "limited"):
        assert field in api and field in planning_side, field
    assert "total_seconds" in api and "total_seconds" in text(ROOT / "hyrox_coach.py")
    logic = text(MOBILE / "src" / "logic" / "hyrox.ts")
    assert "export const BOARD_TABS" in logic and re.findall(r"\{ category: '(\w+)', format: '(\w+)' \}", logic.split("BOARD_TABS")[1].split("];")[0]) == [("open", "singles"), ("pro", "singles"), ("open", "doubles"), ("pro", "doubles")]


def test_the_hyrox_ratings_are_the_coachs():
    import hyrox_coach
    logic = text(MOBILE / "src" / "logic" / "hyrox.ts")
    assert set(re.findall(r"'(\w+)'", re.search(r"export type Rating = (.*?);", logic).group(1))) == set(hyrox_coach.VALID_RATINGS)
    for name in ("hyrox.analysis.group.focus", "hyrox.analysis.group.strong", "hyrox.analysis.group.solid"):
        assert name in text(MOBILE / "src" / "features" / "hyrox" / "RaceAnalysisPanel.tsx")


def test_the_inactivity_nudge_matches_the_website():
    logic = text(MOBILE / "src" / "logic" / "inactivity.ts")
    website = text(ROOT / "static" / "coaching.js")
    assert "INACTIVITY_DAYS = 3;" in logic and "if (idle < 3) return null;" in website
    for key in ("coaching.inactivity", "coaching.dismiss"):
        assert f'"{key}"' in text(MOBILE / "src" / "i18n" / "en.json"), key
        assert key in text(MOBILE / "src" / "features" / "coaching" / "InactivityBanner.tsx"), key
    assert "inactivity_notified_on" in text(MOBILE / "src" / "data" / "mappers.ts")
    migration = "".join(path.read_text(encoding="utf-8") for path in sorted((ROOT / "supabase" / "migrations").glob("*.sql")))
    assert "inactivity_notified_on" in migration


def test_reminders_are_local_notifications_the_website_cadence_and_words():
    logic = text(MOBILE / "src" / "logic" / "reminders.ts")
    inactivity = text(MOBILE / "src" / "logic" / "inactivity.ts")
    website = text(ROOT / "static" / "coaching.js")
    assert "INACTIVITY_DAYS = 3;" in inactivity and "if (idle < 3) return;" in website            # the same three days
    assert "CHECKIN_INTERVAL_DAYS" in logic and "Math.max(0, 7 - daysSince(lastCheck))" in website
    package = json.loads(text(MOBILE / "package.json"))["dependencies"]
    assert "expo-notifications" in package
    plugins = json.loads(text(MOBILE / "app.json"))["expo"]["plugins"]
    assert "expo-notifications" in plugins
    en = json.loads(text(MOBILE / "src" / "i18n" / "en.json"))
    scheduler = text(MOBILE / "src" / "features" / "settings" / "RemindersScheduler.tsx")
    for key in ("coaching.notify.body", "coaching.checkin.title", "coaching.checkin.sub"):
        assert key in en and key in scheduler, key
    # local only: nothing here talks to a server about a device (no push token is kept)
    device = text(MOBILE / "src" / "ui" / "reminders.ts")
    assert "getExpoPushTokenAsync" not in device and "getDevicePushTokenAsync" not in device
    th = json.loads(text(MOBILE / "src" / "i18n" / "app.th.json"))
    app_en = json.loads(text(MOBILE / "src" / "i18n" / "app.en.json"))
    for key in app_en:
        if key.startswith("app.settings.reminders."):
            assert key in th, key


def test_the_consent_question_names_chat_messages():
    assert "aiConsent.item3" in text(MOBILE / "src" / "ui" / "AiConsent.tsx")


def test_every_chat_checks_consent_before_it_sends():
    session = text(MOBILE / "src" / "features" / "chat" / "useChatSession.ts")
    assert "if (!consented)" in session and session.index("if (!consented)") < session.index("await run(message)")


def test_the_consent_question_names_videos_before_a_clip_is_sent():
    """Each kind of thing the app sends to the AI service is listed in the question that gates it (App Review)."""
    question = text(MOBILE / "src" / "ui" / "AiConsent.tsx")
    assert "aiConsent.item2" in question
    screen = text(MOBILE / "src" / "features" / "analyze" / "AnalyzeScreen.tsx")
    assert "if (!consented)" in screen and screen.index("if (!consented)") < screen.index("void run()"), "consent is checked before the upload starts"


def test_the_hyrox_custom_race_building_blocks_are_the_websites():
    site = text(ROOT / "static" / "hyrox.js")
    logic = text(MOBILE / "src" / "logic" / "hyrox.ts")

    def listed(source, pattern):
        return re.findall(r"['\"](\w+)['\"]", re.search(pattern, source, re.S).group(1))

    assert listed(logic, r"export const CUSTOM_KEYS = \[(.*?)\] as const;") == listed(site, r"const CUSTOM_STATION_KEYS = \[(.*?)\];")
    assert listed(logic, r"export const CUSTOM_ROUND_KEYS[^=]*= \[(.*?)\];") == listed(site, r"const CUSTOM_ROUND_BASED_KEYS = \[(.*?)\];")
    assert re.search(r"CUSTOM_WALL_BALL_REPS = (\d+)", logic).group(1) == re.search(r"CUSTOM_DEFAULT_WALL_BALL_REPS = (\d+)", site).group(1)
    # a hand-built race is a practice, never a result: the screen builds it with finishedCustomRace, which has no standard to post against
    assert "finishedCustomRace(" in text(MOBILE / "src" / "features" / "hyrox" / "HyroxScreen.tsx")


def test_the_eas_build_profiles_ship_a_store_build_and_hold_no_secrets():
    eas = json.loads(text(MOBILE / "eas.json"))
    builds = eas["build"]
    assert set(builds) == {"development", "preview", "production"}
    assert builds["development"]["developmentClient"] is True and builds["development"]["distribution"] == "internal"
    assert not builds["production"].get("developmentClient") and "distribution" not in builds["production"], "the store build is neither a dev client nor internal"
    assert builds["production"]["autoIncrement"] is True and eas["cli"]["appVersionSource"] == "remote", "the store refuses a build number it has already seen"
    raw = text(MOBILE / "eas.json")
    assert not re.search(r"sb_secret_|service_role|SECRET|PRIVATE KEY|password", raw, re.I), "values belong in EAS environment variables, never in this file"
    assert "env" not in builds["production"], "EXPO_PUBLIC_* values are set as EAS environment variables, named in .env.example"
