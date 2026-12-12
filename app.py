"""Local web app: upload a workout video, pick an exercise, get form feedback.

Flow: browser upload -> saved to uploads/ -> pipeline.run_pipeline()
      (trim + sample frames + call Gemini) -> rendered
      Positives/Negatives/Improvements/Injury Prevention page.

Usage:
    python app.py

    Open http://127.0.0.1:5000 on this machine, or http://<this-pc's-LAN-IP>:5000
    from any other device on the same Wi-Fi network.

Requires:
    ffmpeg installed and on PATH
    pip install flask opencv-python google-genai python-dotenv markdown

    Put your key in a .env file next to this script:
        GEMINI_API_KEY=...

    Optional: FATSECRET_CLIENT_ID / FATSECRET_CLIENT_SECRET, a fallback
    barcode-nutrition source for products Open Food Facts doesn't have
    (see fatsecret_lookup.py) -- the barcode scanner works fine without
    these, just with narrower product coverage.
"""

import hashlib
import html
import json
import mimetypes
import os
import re
import time
import traceback
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import markdown as markdown_lib
from flask import Flask, abort, jsonify, make_response, redirect, render_template, request, send_file, session, url_for
from werkzeug.middleware.proxy_fix import ProxyFix
import posixpath

from werkzeug.utils import secure_filename

from analyze_chat import get_analysis_chat_reply
from analyze_food_gemini import FoodAnalysisError, analyze_food_photo
from auth import auth_bp, current_user, APPLE_STATE_MAX_AGE
import site_mode
from hyrox_coach import get_hyrox_race_analysis
from barcode_scanner import (
    BarcodeScanError,
    ProductNotFoundError,
    decode_barcode,
    digits_only,
    lookup_by_barcode,
    search_open_food_facts,
)
from coach_chat import get_coach_reply
import health_sources
from workout_chat import get_workout_chat_reply
from checkin_analyzer import CheckinAnalysisError, analyze_checkin
from coaching_engine import (
    FEMALE_BODY_FAT_RANGES,
    GAIN_RATE_DEFAULT_PCT,
    GAIN_RATE_MAX_PCT,
    GAIN_RATE_MIN_PCT,
    LOSS_RATE_DEFAULT_PCT,
    LOSS_RATE_MAX_PCT,
    LOSS_RATE_MIN_PCT,
    MALE_BODY_FAT_RANGES,
    apply_calorie_delta,
    calculate_targets,
    distribute_weekly_calories,
    weekly_adjustment,
)
from database import (
    add_waitlist_email,
    auth_throttle_check,
    auth_throttle_record,
    delete_waitlist_email,
    list_waitlist,
    waitlist_count,
    count_user_rows,
    auth_throttle_sweep,
    ACCOUNT_DELETION_GRACE_DAYS,
    account_deletion_due_at,
    cancel_account_deletion,
    purge_deleted_accounts,
    schedule_account_deletion,
    DB_PATH,
    add_friendship,
    analyze_chat_key_result_id,
    append_hyrox_history_entry,
    append_nutrition_log_entry,
    create_challenge,
    create_custom_exercise,
    create_custom_food,
    create_hyrox_result,
    create_progress_photo,
    delete_custom_exercise,
    delete_custom_food,
    delete_progress_photo,
    delete_user_data,
    get_activity_dates,
    get_all_user_data,
    get_challenge,
    get_custom_exercises,
    get_custom_food_by_barcode,
    get_custom_foods,
    get_exercise_leaderboard,
    get_analyze_result,
    get_analyze_results,
    get_blocked_accounts,
    get_friends,
    get_hyrox_leaderboard,
    get_latest_analyze_result,
    get_or_create_friend_code,
    get_progress_photo,
    get_progress_photos,
    get_total_reps_leaderboard,
    get_usage_events,
    get_user_activity_counts,
    get_user_by_friend_code,
    get_user_by_id,
    get_visible_challenges,
    has_submitted_today,
    hidden_user_ids,
    init_db,
    is_analyze_chat_key,
    list_users,
    mark_onboarding_completed,
    prune_analyze_results,
    block_user,
    create_content_report,
    create_ai_report,
    set_ai_consent,
    get_open_ai_reports,
    get_open_reports,
    mark_ai_report_handled,
    mark_report_handled,
    reset_reported_name,
    unblock_user,
    REPORT_REASONS,
    rate_limit_consume,
    rate_limit_peek,
    remove_hyrox_history_entry,
    remove_nutrition_log_entry,
    save_analyze_result,
    save_submission,
    set_user_data,
    track_usage,
    set_weight_log_entry,
    set_workout_log_day,
    update_account,
)
from rep_form_analyzer import CHALLENGE_EXERCISES, RepCountError, analyze_reps
from exercise_details import EXERCISE_DETAILS
from exercise_icons import EXERCISE_ICONS
from exercise_videos import EXERCISE_VIDEOS, get_exercise_video
from food_library import FOOD_LIBRARY
from pipeline import run_pipeline
from sort_food_images import build_food_image_map
from split_planner import generate_split_plan, suggest_split_plan
from workout_library import BODYWEIGHT_EXERCISES, EXERCISE_CATEGORIES, UNILATERAL_EXERCISES, WORKOUT_EXERCISES

DATA_DIR = Path(os.environ.get("DATA_DIR", Path(__file__).parent))
UPLOAD_DIR = DATA_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# Unlike UPLOAD_DIR above (scratch space -- videos are processed then
# deleted), these are kept permanently: the whole point of a weekly
# check-in photo is to compare it against future check-ins. Never served
# by a public static route -- always through /api/checkin/photo/<id>,
# which checks the photo's user_id against the logged-in session first.
PROGRESS_PHOTOS_DIR = DATA_DIR / "progress_photos"
PROGRESS_PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
ALLOWED_PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}

# A progress photo off a phone camera is 2-5 MB; 12 leaves generous room for
# a high-end sensor without leaving the door open. Needed because the only
# other bound is MAX_CONTENT_LENGTH, which is 300 MB for video upload's
# sake: measured before this existed, a 100 MB file named ".jpg" was
# accepted and written to disk, and at 500 photos per account that is 150 GB
# of someone else's disk.
MAX_PHOTO_BYTES = 12 * 1024 * 1024

# What Pillow must actually recognise the bytes AS. The extension is just
# the end of a filename the caller chose -- checking it says nothing about
# the content, which is how the same endpoint doubled as free storage for
# arbitrary bytes.
ALLOWED_PHOTO_FORMATS = {"JPEG", "PNG", "WEBP"}

# The trimmed clip each analysis was actually run on, kept so the history
# view can replay it alongside the stored feedback. Same access rule as
# progress photos: never a public static route, always /analyze/video/<id>
# with an owner check. Capped per user (see ANALYZE_HISTORY_KEEP) so disk
# use stays bounded on the small persistent volume.
ANALYZE_VIDEOS_DIR = DATA_DIR / "analyze_videos"
ANALYZE_VIDEOS_DIR.mkdir(parents=True, exist_ok=True)
ANALYZE_HISTORY_KEEP = 20

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi", ".mkv"}
# What the in-app recorder (static/video_recorder.js, used by the analyze and
# challenge pages) can hand back on top of the formats above: MediaRecorder
# writes webm in every browser except iOS Safari, which writes mp4. Kept
# separate from ALLOWED_EXTENSIONS deliberately -- these are accepted, not
# advertised, so the "MP4, MOV, AVI, or MKV" upload copy stays true.
RECORDED_EXTENSIONS = {".webm"}
ALLOWED_IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_CONTENT_LENGTH = 300 * 1024 * 1024  # 300 MB

# Any exercise name from this library can be picked and analyzed — see
# analyze_form_gemini.resolve_exercise for how curated vs. generic
# coaching notes get applied.
EXERCISE_LIBRARY = WORKOUT_EXERCISES

SECTION_STYLES = {
    "movement summary": "summary",
    "positives": "positives",
    "negatives": "negatives",
    "improvements": "improvements",
    "injury prevention": "injury",
    "how to progress": "progress",
}

SECTION_ICONS = {
    "summary": '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/></svg>',
    "positives": '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    "negatives": '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    "improvements": '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5.46.46 1.15 1.26 1.41 2.5"/></svg>',
    "injury": '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>',
    "progress": '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>',
}

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_CONTENT_LENGTH
# Launch day (site_mode.py): read_only while the final export is taken, then moved. A typo refuses to boot.
app.config["SITE_MODE"] = site_mode.from_env()

# Signs the login session cookie (and the coach chat's per-session message
# cap). Identity comes straight back out of that cookie -- auth.py's
# current_user() trusts session["user_id"], and the admin gate keys off
# whichever user that resolves to -- so anyone holding this value can mint a
# cookie for any account, owner's included. This repo is public, so there is
# deliberately no in-code fallback: a default here would be a published
# master key. Refuse to boot instead of signing with something guessable.
_secret_key = os.environ.get("FLASK_SECRET_KEY")
if not _secret_key:
    raise RuntimeError(
        "FLASK_SECRET_KEY is not set. It signs session cookies, so a known or "
        "guessable value lets anyone forge a login for any account.\n"
        "Generate one with:\n"
        '  python -c "import secrets; print(secrets.token_hex(32))"\n'
        "then set it in .env for local dev, and in the Render dashboard "
        "(Environment tab) for production."
    )
app.secret_key = _secret_key

# Stay signed in "forever" -- until an explicit logout. Login already marks
# the session permanent (auth.py's _login_session), and Flask's default
# SESSION_REFRESH_EACH_REQUEST re-stamps the cookie's expiry on every
# request; the only missing piece was the lifetime that "permanent" uses,
# which defaults to 31 days -- so a user who didn't visit for a month got
# bounced back to the login page. A ~10-year window makes that effectively
# never happen, and _keep_session_permanent() below refreshes it each visit.
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=3650)

# Session cookie hardening (CSO audit Finding 3, 2026-08-10). Flask's
# defaults are HttpOnly=True (already fine -- JS/XSS can't read this
# cookie), Secure=False, SameSite unset -- and this cookie alone gates
# /admin/export-db, a full production-database download.
#
# SameSite=Lax is unconditionally safe here: it still allows the
# top-level-navigation redirects this app's own login form and Google
# OAuth callback rely on, while blocking the cookie from being sent on
# cross-site requests forged from another origin.
#
# Secure=True is NOT unconditionally safe -- local dev deliberately runs
# over plain HTTP (see the ssl_context="adhoc" revert note at the bottom
# of this file), and a Secure-flagged cookie is simply dropped by every
# browser on an http:// origin, which would lock every local dev session
# out immediately. RENDER is set automatically by Render's platform for
# every deployed service (undocumented from inside this repo -- verify
# against the deployed app's own Set-Cookie response header after this
# ships, not just this comment) and absent locally, so it's used here as
# the production/local switch instead of a value this app controls.
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = bool(os.environ.get("RENDER"))
# Explicit rather than left to the Flask default, because /cookies publishes it
# as a promise to the reader ("so page scripts cannot read it") and it is the
# one attribute on that cookie doing actual XSS work. Every sibling attribute
# is already interpolated into the page from this config; stating HttpOnly as
# prose while relying on a framework default meant a default change, or one
# careless override, would leave a public page describing a protection the
# browser was no longer being given.
app.config["SESSION_COOKIE_HTTPONLY"] = True

# Render terminates TLS at its edge and forwards to gunicorn over plain
# HTTP, so Flask sees scheme "http" and url_for(..., _external=True) builds
# http://repcheck-q0m4.onrender.com/... . Google OAuth compares the
# redirect_uri byte-for-byte against the authorized list in the Cloud
# Console (which can only hold https:// for a non-localhost host), so
# without this every production Google sign-in dies on redirect_uri_mismatch
# before the user ever gets back here. ProxyFix makes request.scheme/host
# read X-Forwarded-Proto/-Host, which Render always sets.
#
# Trusting those headers is only safe behind a proxy that overwrites them --
# a client can otherwise just send X-Forwarded-Proto itself -- so this is
# gated on RENDER, the same production switch used for the Secure cookie
# flag above. Locally the app is reached directly over http://localhost and
# url_for already builds the right thing.
#
# x_for=1 is what makes request.remote_addr the real caller rather than
# Render's edge, and it is load-bearing for the login/signup throttles in
# auth.py, which key on that address. Werkzeug takes the entry 1 from the
# RIGHT of X-Forwarded-For -- the one Render itself appended -- so a caller
# sending its own X-Forwarded-For only pollutes entries to the left and
# cannot move its own bucket. Measured with auth.py reading the header
# directly instead: 20 of 20 signups and 25 of 25 wrong passwords got
# through by varying it per request. Without x_for at all, remote_addr is
# the edge for everyone, and one shared bucket would throttle the whole app
# down to one account's budget.
if os.environ.get("RENDER"):
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

app.register_blueprint(auth_bp)
init_db()


# Deleted accounts are purged by a lazy sweep rather than a scheduler: there
# is no cron in this project (Render web service), so the sweep runs once at
# startup and then at most hourly on an incoming request. _last_purge_sweep
# is process-local, so a restart just means one extra sweep -- harmless,
# since purge_deleted_accounts() is a no-op when nothing is due.
_PURGE_SWEEP_INTERVAL_SECONDS = 3600
_last_purge_sweep = 0.0


def run_deletion_purge():
    """Purge accounts past their grace period and unlink the files they
    owned. database.py deletes the rows and hands back the filenames; the
    directories live here, so unlinking is this side's job (same split as
    prune_analyze_results)."""
    files = purge_deleted_accounts()
    for filename in files["photos"]:
        try:
            (PROGRESS_PHOTOS_DIR / filename).unlink(missing_ok=True)
        except OSError:
            pass  # a missing/locked file must not strand the rest of the purge
    for filename in files["videos"]:
        try:
            (ANALYZE_VIDEOS_DIR / filename).unlink(missing_ok=True)
        except OSError:
            pass
    return files


# Guarded because this runs at import, and anything that raises at import
# stops a gunicorn worker from booting -- which fails the whole deploy and
# rolls it back. A purge that cannot run is a purge that happens an hour
# later on the next sweep; a purge that raises here takes the site down.
# (v0.4.0.0 shipped a migration that did exactly that.)
try:
    run_deletion_purge()
except Exception:  # noqa: BLE001 -- boot must not depend on the sweep
    traceback.print_exc()


@app.context_processor
def inject_current_user():
    # Makes {{ current_user }} available in every template (including
    # base.html's sidebar) without passing it into each render_template call.
    user = current_user()
    # is_admin drives the "Signups" link in the sidebar account popup
    # (base.html) -- only the owner account ever sees it. ADMIN_EMAILS is
    # defined further down this file, but that's fine: this function only
    # runs per-request, long after the whole module (and ADMIN_EMAILS with
    # it) has finished loading.
    is_admin = bool(user) and (user.get("email") or "").lower() in ADMIN_EMAILS
    # Drives base.html's "your account is scheduled for deletion" banner --
    # None (falsy) for the overwhelmingly common not-scheduled case.
    deletion_due = account_deletion_due_at(user.get("deleted_at")) if user else None
    return {"current_user": user, "is_admin": is_admin, "account_deletion_due": deletion_due}


# The only things reachable without a session: the auth pages/flows and the
# static assets they need. Everything else is gated (see require_login below).
_PUBLIC_ENDPOINTS = frozenset({
    "static",
    # The shared food/exercise libraries (see LIBRARY_ASSETS below). Same
    # category as "static": generated from Python modules and a directory
    # listing, identical for everyone, with nothing user-specific in them.
    # Public so they behave like the static assets they are -- gating them
    # would put a session lookup and a Vary: Cookie in front of a response
    # that is deliberately cached for a year.
    "library_asset",
    "auth.login_page", "auth.login",
    "auth.signup_page", "auth.signup",
    "auth.logout",
    "auth.google_login", "auth.google_callback",
    "auth.apple_login", "auth.apple_callback",
    # The iOS shell redeems its one-time sign-in token here, and by
    # definition it has no session yet -- that is the whole point of the
    # request. Gating it makes the endpoint that establishes the session
    # require a session, so it bounces to /login and the app can never
    # sign in at all.
    "auth.native_complete",
    # The privacy policy and terms have to be readable without an account:
    # App Store Connect needs a public privacy-policy URL, and App Review
    # opens it without logging in.
    #
    # /cookies and /refunds are public for their own reasons, not for
    # symmetry. A cookie policy has to be readable BEFORE the storage it
    # describes is set, which for a login cookie means before you have an
    # account -- gating it behind login is circular. The refund terms are a
    # store-listing surface: App Review opens them without signing in. Both
    # are also one hop from the signup consent notice, which links /privacy
    # and /terms, and those two link on to these -- so the whole set resolves
    # for someone who has agreed to nothing yet.
    "privacy", "terms", "support", "cookies", "refunds",
    # The citations behind the AI chats' health advice (Guideline 1.4.1).
    # App Review has to be able to follow a citation link without signing
    # in, the same as the policy pages above.
    "health_sources_page",
})


@app.before_request
def _apply_site_mode():
    """Launch day (site_mode.py). Deliberately the FIRST before_request hook: a
    refused or replaced request must not reach the purge sweep, the page-view
    counter or the route."""
    mode = app.config.get("SITE_MODE", site_mode.NORMAL)
    if mode == site_mode.NORMAL or request.endpoint in site_mode.ALWAYS_OPEN_ENDPOINTS:
        return None
    wants_json = request.path.startswith("/api/") or request.is_json
    if mode == site_mode.MOVED:
        if wants_json:
            response = jsonify({"error": site_mode.MOVED_MESSAGE, "moved": True})
            response.status_code = 410
        else:
            response = make_response(render_template("site_mode.html", mode=mode), 200)
    elif request.method in site_mode.SAFE_METHODS:
        return None
    elif wants_json:
        response = jsonify({"error": site_mode.READ_ONLY_MESSAGE, "readOnly": True})
        response.status_code = 503
    else:
        response = make_response(render_template("site_mode.html", mode=mode), 503)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.before_request
def _sweep_deleted_accounts():
    """Hourly lazy purge (see run_deletion_purge). Deliberately cheap: the
    common case is a single indexed SELECT that matches nothing. Off on launch
    day, when the database must stay exactly what the export copies."""
    global _last_purge_sweep
    if app.config.get("SITE_MODE"):
        return
    now = time.monotonic()
    if now - _last_purge_sweep < _PURGE_SWEEP_INTERVAL_SECONDS:
        return
    _last_purge_sweep = now
    try:
        run_deletion_purge()
    except Exception:  # noqa: BLE001 -- a failed sweep must not 500 the request
        traceback.print_exc()
    try:
        # Piggy-backs on the same hourly tick. auth_throttle rows are written
        # by failed logins and signups, i.e. by anonymous callers, so without
        # a sweep the table is an unbounded write target for exactly the
        # traffic it exists to slow down. Anything older than a day is past
        # every window this app uses (the longest is an hour).
        auth_throttle_sweep(24 * 60 * 60, int(time.time()))
    except Exception:  # noqa: BLE001 -- same reason as above
        traceback.print_exc()


@app.before_request
def _keep_session_permanent():
    """Re-mark a logged-in session permanent on every request so its rolling
    10-year expiry (see PERMANENT_SESSION_LIFETIME above) keeps refreshing and
    never lapses. Guarded on user_id so anonymous visitors aren't handed a
    session cookie just for browsing the login page."""
    if session.get("user_id"):
        session.permanent = True


@app.before_request
def require_login():
    """Gate the whole app behind an account so a first-time (logged-out)
    visitor lands on the login page instead of the app. Only the auth
    pages/flows and static assets are public. API routes are left alone --
    they already answer with their own JSON 401 when not logged in, and
    turning that into an HTML redirect would just break their callers."""
    endpoint = request.endpoint
    if endpoint is None or endpoint in _PUBLIC_ENDPOINTS:
        return
    if request.path.startswith("/api/"):
        return
    if current_user():
        return
    # Preserve where they were headed so login can send them back there.
    target = request.full_path.rstrip("?") or "/"
    return redirect(url_for("auth.login_page", next=target))


@app.before_request
def track_page_view():
    """Count every logged-in page view per user for the admin activity
    view ("which page did they visit the most / how many times"). Runs
    after require_login (Flask runs before_request hooks in registration
    order, and stops if an earlier one returned a response), so it only
    ever fires for requests that were actually allowed through. GET page
    loads only -- static assets, /api/* JSON calls, and form POSTs aren't
    page views. Off on launch day (site_mode.py): nothing is written then."""
    if request.method != "GET" or app.config.get("SITE_MODE"):
        return
    endpoint = request.endpoint
    if not endpoint or endpoint == "static" or request.path.startswith("/api/"):
        return
    user = current_user()
    if user:
        track_usage(user["id"], f"page:{endpoint}")


# Single owner-account allowlist, reused wherever this app needs an
# "admin" concept (the AI-limit exemption below, and the /admin signups
# page) -- one account, no roles/permissions system, per the owner's
# explicit request each time this has come up.
ADMIN_EMAILS = {"phuttimatebenchanakatkul@gmail.com"}


# ---------- Per-user AI usage limits ----------
# Applied to EVERY account. (A first version grandfathered accounts that
# existed before the limits shipped via database.py's `rate_limited` column,
# but that just made the limits look broken when testing with an existing
# account -- the column is now vestigial and ignored.) All three chatbots
# (Coach page, analysis follow-ups, and the workout-log chat) share the one
# "ai_chat" bucket. The AI routes all require login (the app is fully
# login-gated anyway), so there's no anonymous path that could dodge the
# per-user counter.
RATE_LIMITS = {
    "workout_analysis": (1, 24 * 60 * 60),  # 1 per day
    "food_analysis": (1, 24 * 60 * 60),     # 1 per day
    "ai_chat": (3, 24 * 60 * 60),           # 3 messages per day
    # Both of these call Gemini and neither was capped per account. The
    # split wizard had no limit at all; the HYROX analyzer had one counted
    # in the SESSION, which resets the moment a caller drops their cookie.
    # A per-account window is the only one an attacker cannot reset for
    # free, and these two are the ones that spend money per call.
    "split_generation": (1, 24 * 60 * 60),    # 1 plan per day
    "hyrox_analysis": (8, 5 * 60 * 60),       # matches the old session budget
}

# App Review demo accounts, from the environment as a comma-separated list
# (REVIEW_ACCOUNT_EMAILS). Deliberately NOT folded into ADMIN_EMAILS: that set
# also opens /admin/users and /admin/export-db, so an App Review tester added
# there would be handed every user's email and a copy of the whole database.
# This set does one thing -- lift the AI usage limits.
#
# Why it has to exist at all: workout_analysis is capped at 1 per account per
# day. A reviewer following the "how to use the main features" instructions
# analyses one lift, tries a second, and is told to come back in 24 hours --
# on the app's headline feature. Apple requires an app be fully functional
# for review.
#
# From the environment rather than the source because this repo is public and
# the demo account is a real, credentialed login, and because rotating the
# account for a future submission should not need a code change.
REVIEW_ACCOUNT_EMAILS = {
    email.strip().lower()
    for email in os.environ.get("REVIEW_ACCOUNT_EMAILS", "").split(",")
    if email.strip()
}

# Admin exemption, per the owner's explicit request: this one account is
# never limited. Everyone else -- every other existing account and every
# future signup -- is limited, apart from the App Review demo accounts above.
RATE_LIMIT_EXEMPT_EMAILS = ADMIN_EMAILS | REVIEW_ACCOUNT_EMAILS


def _friendly_wait(seconds):
    """A short human phrase for how long until the window resets."""
    if seconds >= 3600:
        hours = max(1, round(seconds / 3600))
        return f"about {hours} hour{'s' if hours != 1 else ''}"
    minutes = max(1, round(seconds / 60))
    return f"about {minutes} minute{'s' if minutes != 1 else ''}"


def _limited_user():
    """The account the AI usage limits are counted against -- every
    logged-in user except the admin account(s) in
    RATE_LIMIT_EXEMPT_EMAILS."""
    user = current_user()
    if not user or (user.get("email") or "").lower() in RATE_LIMIT_EXEMPT_EMAILS:
        return None
    return user


def _rate_limit_blocked(feature):
    """Read-only: (blocked, retry_after_seconds) for `feature`. Does not spend
    a use -- call _rate_limit_record once the work actually succeeds."""
    user = _limited_user()
    if not user:
        return False, 0
    limit, window = RATE_LIMITS[feature]
    allowed, retry = rate_limit_peek(user["id"], feature, limit, window, int(time.time()))
    return (not allowed), retry


def _rate_limit_record(feature):
    """Spend one use of `feature` for the current (limited) user."""
    user = _limited_user()
    if user:
        _, window = RATE_LIMITS[feature]
        rate_limit_consume(user["id"], feature, window, int(time.time()))


def _track_feature(name):
    """Lifetime usage counter for the admin activity view. Unlike
    _rate_limit_record this counts EVERY account including the admin
    (an exemption from limits shouldn't mean invisible in analytics)."""
    user = current_user()
    if user:
        track_usage(user["id"], f"feature:{name}")


def _chat_limit_response(retry_seconds):
    """The over-limit reply shape both chat routes return -- a normal-looking
    bot message plus the flags the chat widgets already use to lock input."""
    limit = RATE_LIMITS["ai_chat"][0]
    return {
        "reply": f"You've reached your {limit} chat messages for now. Please check back in {_friendly_wait(retry_seconds)}.",
        "limited": True,
        "retry_after_seconds": retry_seconds,
    }


# The "Analyze" nav used to jump one hardcoded account straight to its most
# recent result instead of the upload form. Removed at that account owner's
# request: tapping Analyze is how you start a new analysis, so landing on
# the previous one made the primary action a back-navigation away. The nav
# now goes to the upload page for everyone, and templates link
# url_for('analyze_page') directly rather than through a context processor
# that no longer decides anything. /analyze/latest still exists as a deep
# link and self-heals to the upload page when there is no stored result.


def asset_url(filename):
    # Plain url_for('static', filename=...) has no cache-busting, so once
    # a browser (especially mobile Safari/Chrome) has cached style.css/
    # hyrox.css/hyrox.js/etc., editing those files server-side doesn't
    # actually change what that device renders until the user manually
    # hard-refreshes or clears cache -- which looks exactly like "the fix
    # didn't work" even though the server is serving the new file. Append
    # the file's on-disk mtime as a query string so every edit gets a new
    # URL and is always fetched fresh.
    path = os.path.join(app.static_folder, filename)
    try:
        version = int(os.path.getmtime(path))
    except OSError:
        version = 0
    return f"{url_for('static', filename=filename)}?v={version}"


@app.context_processor
def inject_asset_url():
    return {"asset_url": asset_url, "site_mode": app.config.get("SITE_MODE", site_mode.NORMAL)}


@app.after_request
def cache_versioned_assets(response):
    # Every asset_url() above already carries ?v=<mtime>, which makes the URL
    # content-addressed: edit the file and the URL changes. Flask still serves
    # /static with `Cache-Control: no-cache`, though, which means the device
    # must ask the server before reusing ANY of them -- so a page load spends a
    # network round trip per asset before it can paint.
    #
    # base.html alone references 13, eight of them render-blocking <script>s in
    # <head> (i18n.js is 145 KB, style.css 92 KB), and the page templates add
    # their own. So tapping a tab meant: fetch the page, then ~13 conditional
    # requests, and only then a first paint. On a phone that is the whole
    # screen -- the bottom tab bar included, since it is part of the document
    # -- sitting blank until the last of them answers. That is what "it
    # refreshes when I switch tabs" actually was.
    #
    # This is the same deal /lib/<name>.js already takes ("safe to cache
    # immutably: the ?v= hash above changes whenever the content does, so a
    # stale copy can never be served under a live URL"), extended to the
    # assets that were already versioned but not allowed to be kept. Scoped to
    # requests that actually carry ?v=, so anything hitting /static without a
    # version -- an image referenced from CSS, a favicon, a hand-typed URL --
    # keeps revalidating exactly as before.
    #
    # This cannot bring back the stale-deploy bug v0.4.9.2 fixed. The ?v=
    # values live inside the HTML, and revalidate_html below makes the device
    # re-ask for that HTML before every reuse, so a deploy's new asset URLs
    # arrive on the very next navigation and are fetched fresh because they
    # are different URLs.
    #
    # The woff2 files are the one exception to the ?v= rule, and they have to
    # be: fonts.css is loaded WITH a ?v=, but the url() references inside it
    # are relative and a stylesheet's query string is not inherited by them,
    # so /static/fonts/inter-latin.woff2 arrives bare and would fall through to
    # Flask's no-cache default. These bytes used to come from fonts.gstatic.com
    # with a 1-year immutable header; self-hosting them (see static/fonts.css)
    # must not turn that into a revalidation round trip per face on every cold
    # load.
    #
    # Matched on the RESOLVED filename, normalised, and only for .woff2 --
    # never on request.path. A first cut of this tested
    # request.path.startswith("/static/fonts/"), which is the path as ASKED
    # FOR, not the file that gets served. Browsers do not decode %2e before
    # normalising, so /static/fonts/%2e%2e/i18n.js reached the handler
    # verbatim, resolved to static/i18n.js, and was served with a year-long
    # immutable header -- which would let one poisoned URL pin stale app JS in
    # any shared proxy for a year and destroyed the ?v= invariant this whole
    # block rests on. tests/test_font_cache_headers.py pins the fix.
    #
    # Immutable is safe for these because the filenames are content-stable: a
    # different cut of a face is a different subset or family and so a
    # different filename. test_every_font_file_matches_its_recorded_digest
    # turns that convention into something enforced.
    resolved = (request.view_args or {}).get("filename", "") if request.endpoint == "static" else ""
    normalised = posixpath.normpath("/" + resolved.replace("\\", "/"))
    is_font = normalised.startswith("/fonts/") and normalised.endswith(".woff2")
    if (
        request.endpoint == "static"
        and (request.args.get("v") or is_font)
        and response.status_code == 200
    ):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


# Content-Security-Policy is built from what the app actually loads rather
# than from a template, so it is worth naming the sources: MediaPipe's WASM
# and model files come from jsDelivr and Google's storage bucket (see
# static/pose_worker.js), the fonts are our own (static/fonts/, no longer
# Google Fonts), exercise clips are YouTube iframes, and a few
# illustrations come from Unsplash.
#
# 'unsafe-inline' and 'unsafe-eval' are in script-src deliberately and are
# NOT an oversight: this app is built out of inline <script> blocks in its
# templates, and static/pagenav.js re-runs an arriving page's scripts
# through `new Function`, which is eval. A policy without them would break
# every page in the app. That means this CSP is not an XSS backstop -- it
# restricts where scripts, frames and connections may come FROM, which is
# still worth having, and frame-ancestors is the part doing real work.
CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net",
    # No Google Fonts host in either of these any more: the fonts are served
    # from static/fonts/ (see static/fonts.css). Leaving the hosts allowlisted
    # would let a stray <link> silently reintroduce the third-party request
    # that /cookies now says does not happen.
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https://images.unsplash.com https://storage.googleapis.com",
    "media-src 'self' blob: data:",
    "connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com",
    "worker-src 'self' blob:",
    "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
    # The app has a delete-account button and a block/report flow. Framing
    # it lets an attacker overlay their own page on top and trick a signed-in
    # user into clicking those. Nothing here is ever meant to be embedded.
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
])


@app.after_request
def security_headers(response):
    """The standard hardening headers. There were none before this.

    Kept in one place so there is a single answer to "what does this app
    send", and applied to every response including static assets and JSON.
    """
    response.headers.setdefault("Content-Security-Policy", CSP)
    # Belt and braces with frame-ancestors above, for anything that only
    # understands the older header.
    response.headers.setdefault("X-Frame-Options", "DENY")
    # Stops a browser second-guessing a declared Content-Type, which is how
    # an uploaded file gets treated as script.
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    # Full URLs of this app (which contain ids) should not travel to third
    # parties in a Referer header.
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    # Features this app never uses. Denying them means an injected frame or
    # script cannot quietly ask for them either.
    response.headers.setdefault(
        "Permissions-Policy", "geolocation=(), microphone=(), payment=(), usb=()"
    )
    # HSTS only where TLS actually terminates. Sending it from a local http
    # dev server would pin localhost to https in the developer's browser and
    # is genuinely painful to undo, so it is gated on the same RENDER flag
    # that controls SESSION_COOKIE_SECURE.
    if os.environ.get("RENDER"):
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return response


@app.after_request
def revalidate_html(response):
    # asset_url() above cache-busts every stylesheet and script, but the
    # busted URLs only exist INSIDE the HTML -- so the scheme is only as
    # fresh as the page carrying them, and nothing was keeping that page
    # fresh. Flask serves /static with `Cache-Control: no-cache` plus an
    # ETag and Last-Modified, so assets revalidate properly; a rendered
    # template went out with no Cache-Control, no Expires, no ETag and no
    # Last-Modified at all. A response with neither freshness information
    # nor a validator is exactly the case where a cache gets to invent its
    # own heuristic, and iOS's URL loading system (the NSURLCache behind
    # WKWebView, which is what the App Store build's webview uses to load
    # the live site) does: it can serve a stored copy without asking the
    # server at all.
    #
    # The failure mode that caused this is nastier than a plain stale
    # page, because every individual asset is behaving correctly. Stale
    # HTML carries the OLD ?v= values, so the device revalidates exactly
    # the files it already has, gets 304s, and displays a fully
    # self-consistent old version of the app. It looks like the deploy
    # never landed -- v0.4.7.0's non-scrolling auth screen was live and
    # verified on the production URL while the TestFlight build kept
    # showing the scrolling one.
    #
    # no-cache WITH a validator, not no-store. The first version of this fix
    # was `no-store`, on the reasoning that a revalidation of a response with
    # no validator is a full refetch anyway, so no-cache would cost the same
    # and promise less. That reasoning was right about the cost and wrong to
    # accept it: the answer is to add the validator, not to give up caching.
    #
    # no-store made every screen change a fresh download of the whole page.
    # These pages are big -- /nutrition and /workouts are ~300 KB of HTML
    # each -- and the iPhone app fetches them over the network on every
    # single tap of the tab bar, so tapping Home, then Workouts, then Home
    # again re-downloaded Home in full. That is what turned the smooth tab
    # navigation of v0.4.9.1 back into something that reads as a page
    # refresh: the cross-document view transition can only cross-fade once
    # the next document arrives, and it was waiting on a full download every
    # time. It also disqualifies a page from the back/forward cache, so even
    # going back re-fetched and re-rendered instead of restoring instantly.
    #
    # Caching a page and revalidating it does NOT mean serving a stale one.
    # Paired with the ETag below, an unchanged screen comes back as a 304
    # with no body: outside the five-second window described further down,
    # the device still asks the server before every reuse, so it cannot
    # render a stale page or the stale ?v= asset URLs inside it -- which is
    # the whole point of this handler -- and what changed is that the answer
    # can now be "nothing changed" in a few hundred bytes instead of a few
    # hundred kilobytes.
    #
    # `private` keeps these out of any shared cache -- they are per-user
    # pages -- and `must-revalidate` forbids serving them stale if the
    # revalidation itself fails. The tradeoff no-store bought and this gives
    # back: rendered pages carrying weight history, check-in data and photo
    # URLs are now written to the app's own on-disk cache, inside its
    # sandbox, the same way every other web app on the phone works.
    #
    # Deliberately scoped to HTML by mimetype: /static must keep its
    # ETag/no-cache revalidation, and the JSON API responses are already
    # fetched fresh by the callers that need them.
    # The five-second window, and why it is not a hole. Measured from the
    # phone (7 tab switches, iphonecookie.mp4): every one blacked the screen
    # out completely for 83-215ms. Between two documents there is nothing on
    # screen at all -- not the page, not the bottom bar -- and under plain
    # `no-cache` that gap contains a full network round trip to the server
    # before the new page can even begin to paint. static/nav.js now starts
    # fetching the next page on pointerdown, while the thumb is still down;
    # this window is what lets the navigation that follows ~100ms later use
    # that response instead of asking again.
    #
    # Five seconds is chosen to be long enough to cover thumb-down to
    # navigation and nothing else. The bug v0.4.9.2 fixed was a page cached
    # by iOS's own heuristic for as long as it liked -- the app showing a
    # screen from before a deploy, indefinitely, with no way to correct it.
    # The worst case here is a page fetched 4.9 seconds ago being shown once
    # more; every navigation after that revalidates. These pages are also
    # mostly a shell -- the food log, workout log and totals are rendered on
    # the device from localStorage and /api/sync -- so a five-second-old
    # shell is not five-second-old data.
    if response.mimetype == "text/html":
        response.headers["Cache-Control"] = "private, max-age=5, must-revalidate"
        # Pragma and Expires predate Cache-Control and can only say "stale",
        # never "revalidate this" -- an intermediary that honours them would
        # refetch in full, which is the behaviour being removed here. The
        # explicit Cache-Control above is what every cache in this app's path
        # (WKWebView's NSURLCache, Render's proxy) actually reads.
        response.headers.pop("Pragma", None)
        response.headers.pop("Expires", None)
        # Every page here is per-user. `private` already bars a shared cache
        # from storing it, and this says the same thing in the terms a cache
        # keys on, so nothing can key one user's page under a URL another
        # user asks for. (A private cache keys on URL alone, but it lives on
        # one device behind one login, and the mandatory revalidation above
        # catches an account switch anyway: the ETag will not match.)
        response.headers.add("Vary", "Cookie")
        # The validator that makes the 304 possible. Skipped when the
        # response carries a Set-Cookie (a login, a session refresh): a 304
        # is a headers-only reply and a client is not obliged to apply the
        # cookie from one, so those always answer in full.
        if (
            response.status_code == 200
            and not response.direct_passthrough
            and "Set-Cookie" not in response.headers
        ):
            response.add_etag()
            response.make_conditional(request)
    return response


# ---------------------------------------------------------------------------
# Shared reference libraries, served as cacheable JS instead of inlined HTML
# ---------------------------------------------------------------------------
# The food and exercise libraries are the same bytes for every user on every
# request, but they used to be pasted into the page with `| tojson` -- so
# /nutrition shipped ~155 KB of food library and images inside a ~490 KB HTML
# document that carries no cache headers at all (Flask sends none for a
# rendered template, and the pages vary by Cookie). Every single tab switch
# re-downloaded and re-parsed all of it.
#
# That is what makes moving between pages feel like a refresh rather than a
# navigation, and it is worst exactly where it hurts most: the iOS App Store
# build is a WKWebView pointed at the live site, so each tap is a real
# cellular download of the whole thing.
#
# Serving them as separate <script> files instead means they are fetched once
# and then read from the HTTP cache forever. The URL carries a hash of the
# content, so "forever" is safe -- editing a library changes the hash, which
# changes the URL, which is a guaranteed cache miss. Same reasoning as
# asset_url() above, but keyed on content rather than mtime because these are
# generated from Python modules, not files on disk.
#
# They stay CLASSIC scripts loaded immediately before the page's own inline
# script, so the globals are in place synchronously by the time it runs --
# the page logic still reads them at first render and did not have to become
# async to get this.
LIBRARY_ASSETS = {
    # name -> callable returning the JSON-serializable value
    "food_library": lambda: FOOD_LIBRARY,
    # Rebuilt per request (a directory listing), so newly sorted photos still
    # show up without a restart -- the content hash simply changes with them.
    "food_images": build_food_image_map,
    "exercise_library": lambda: EXERCISE_LIBRARY,
    "exercise_details": lambda: EXERCISE_DETAILS,
    "exercise_videos": lambda: EXERCISE_VIDEOS,
    "exercise_categories": lambda: EXERCISE_CATEGORIES,
    "exercise_icons": lambda: EXERCISE_ICONS,
    "unilateral_exercises": lambda: sorted(UNILATERAL_EXERCISES),
    "bodyweight_exercises": lambda: sorted(BODYWEIGHT_EXERCISES),
}

# Libraries that can genuinely change while the process is running. Everything
# else is a module-level constant, so re-serializing it would be pure waste --
# and not a trivial amount of it, since library_url() needs the hash on every
# page render and /workouts alone asks for seven of these.
_DYNAMIC_LIBRARIES = frozenset({"food_images"})

# name -> (hash, body). Populated on first use and reused after that, so the
# big libraries are serialized once per process rather than once per request.
_library_cache = {}


def _library_asset(name):
    """Return (version_hash, javascript_body) for a shared library."""
    cached = _library_cache.get(name)
    if cached and name not in _DYNAMIC_LIBRARIES:
        return cached

    payload = json.dumps(LIBRARY_ASSETS[name](), separators=(",", ":"))
    digest = hashlib.sha1(payload.encode("utf-8")).hexdigest()[:12]
    if cached and cached[0] == digest:
        return cached
    # Namespaced under one object rather than assigned to a bare global,
    # because the same library is consumed under different names by
    # different pages (index.html and workouts.html both call it
    # EXERCISE_LIBRARY) and a flat global would make those collide.
    body = (
        "window.RepCheckLib=window.RepCheckLib||{};"
        f"window.RepCheckLib[{json.dumps(name)}]={payload};"
    )
    _library_cache[name] = (digest, body)
    return _library_cache[name]


def library_url(name):
    return url_for("library_asset", name=name) + f"?v={_library_asset(name)[0]}"


@app.context_processor
def inject_library_url():
    return {"library_url": library_url}


@app.route("/lib/<name>.js")
def library_asset(name):
    if name not in LIBRARY_ASSETS:
        abort(404)
    body = _library_asset(name)[1]
    response = app.response_class(body, mimetype="application/javascript")
    # Safe to cache immutably: the ?v= hash above changes whenever the
    # content does, so a stale copy can never be served under a live URL.
    response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


# Every localStorage key that used to be the *only* copy of that data,
# now also mirrored server-side (see database.get_all_user_data /
# set_user_data) so it follows a logged-in user's account instead of
# being stranded on whichever browser origin wrote it. static/
# account_sync.js has the matching client-side allowlist — keep both in
# sync if a new synced key is ever added.
SYNCED_DATA_KEYS = {
    "repcheck_theme",
    "repcheck_language",
    "repcheck_units_v1",
    "repcheck_workout_log_v2",
    "repcheck_split_plan_v1",
    "repcheck_nutrition_log_v1",
    "repcheck_nutrition_goals_v1",
    "repcheck_nutrition_favorites_v1",
    "repcheck_analyze_log_v1",
    "repcheck_coach_chat_v1",
    "repcheck_workout_chat_v1",
    "repcheck_coaching_profile_v1",
    "repcheck_weight_log_v1",
    "repcheck_day_status_v1",
    "repcheck_coaching_last_adjustment_v1",
    "repcheck_coaching_distribution_v1",
    "repcheck_coaching_inactivity_notified_v1",
    "repcheck_coaching_goal_achieved_v1",
    "repcheck_coaching_goal_achieved_handled_v1",
    "repcheck_hyrox_history_v1",
    "repcheck_hyrox_history_synced_v1",
    "repcheck_activity_log_v1",
    # Favourited exercises (the heart toggle in the exercise picker) --
    # same shape and same "user-curated set" semantics as
    # repcheck_nutrition_favorites_v1 above, and it was the last curated
    # list still stranded per-browser.
    "repcheck_exercise_favorites_v1",
    # Which of the four global HYROX leaderboards the user counts as
    # theirs, and the lane length of the gym they train in. hyrox.js calls
    # the first "a standing identity" and asks for the second exactly once
    # -- both are answers the user gave, so both belong on the account
    # rather than on whichever browser happened to be open that day.
    "repcheck_hyrox_leaderboard_gender_v1",
    "repcheck_hyrox_facility_lane_v1",
}


# ---------- Per-account ceilings ----------
# Not product limits -- every number here is far above any real use. They
# exist because one account could otherwise write rows and bytes without
# end, and on Render that is someone else's disk and someone else's bill.
#
# Measured before these existed: 200 custom foods created in a loop with
# nothing refusing, and a single /api/sync key accepted a 50 MB value (the
# database file grew to 55 MB from that one request), which is about a
# gigabyte per account across the keys that endpoint allows.
#
# analyze_results is deliberately absent: it was already bounded, by
# prune_analyze_results(keep=20).
PER_USER_LIMITS = {
    "custom_foods": 500,
    "custom_exercises": 500,
    "progress_photos": 500,
    "challenges": 200,
    "hyrox_results": 500,
}

# One synced key's value, serialized. A real one is a few KB; a year of
# food logging is well under a megabyte.
MAX_SYNC_VALUE_BYTES = 2 * 1024 * 1024

# Wrong friend codes one account may try. Far above anyone typing a code off
# a friend's screen and fat-fingering it; far below walking a 16.7M space.
FRIEND_CODE_LOOKUP_LIMIT = 30
FRIEND_CODE_LOOKUP_WINDOW = 60 * 60


def _over_user_limit(table, user_id):
    """A JSON 429 response if this user is at `table`'s ceiling, else None."""
    limit = PER_USER_LIMITS[table]
    if count_user_rows(table, user_id) < limit:
        return None
    return jsonify({
        "ok": False,
        "error": f"You've reached the maximum of {limit:,} saved items here. "
                 "Delete some to add more.",
    }), 429


def is_synced_data_key(key):
    """Whether /api/sync accepts writes for this key. Everything in
    SYNCED_DATA_KEYS, plus the per-analysis chat threads, which are keyed by
    analyze_results row id and so can't be listed by name (see
    database.is_analyze_chat_key)."""
    return key in SYNCED_DATA_KEYS or is_analyze_chat_key(key)


# ---------- Pre-launch waitlist (posted to by the marketing site) ----------
# The marketing site is a separate STATIC deploy on its own hostnames, so this
# is the one route in the app that answers a cross-origin request. It used to
# post to Formspree, a US form-relay service, which meant every address went
# through a third party before reaching us; it now comes straight here, and
# marketing/privacy.html says so.
#
# Only these two origins, echoed back one at a time rather than "*": with a
# wildcard any page on the internet could submit through this endpoint, and
# a browser refuses to send credentials to a wildcard anyway.
WAITLIST_ORIGINS = frozenset({
    "https://repcheck-marketing.onrender.com",
    "https://repcheckofficials.onrender.com",
})

# Generous for a person, useless for a script: nobody joins a waitlist five
# times an hour, and the address is the only thing this route stores.
WAITLIST_LIMIT = 5
WAITLIST_WINDOW = 3600

# Same shape as auth.py's, and the same reasoning -- request.remote_addr and
# nothing else, because ProxyFix(x_for=1) has already resolved it from the
# entry Render itself appended. Reading X-Forwarded-For here by hand would
# take a value the CALLER controls and let one machine mint unlimited keys.
def _waitlist_throttle_key():
    return "waitlist:" + (request.remote_addr or "unknown")[:64]


def _waitlist_cors(response):
    origin = request.headers.get("Origin", "")
    if origin in WAITLIST_ORIGINS:
        response.headers["Access-Control-Allow-Origin"] = origin
        # The allowed origin varies by request, so a cache must not hand one
        # origin's response to another.
        response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Max-Age"] = "86400"
    return response


@app.route("/api/waitlist", methods=["POST", "OPTIONS"])
def api_waitlist():
    if request.method == "OPTIONS":
        return _waitlist_cors(make_response("", 204))

    payload = request.get_json(silent=True) or {}
    email = (payload.get("email") or "").strip().lower()
    source = (payload.get("source") or "")[:64] or None

    # Length first: the pattern below is fine on a short string and there is
    # no reason to run it over a megabyte of submitted text.
    if len(email) > 254 or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", email):
        return _waitlist_cors(jsonify({"error": "invalid-email"})), 400

    key = _waitlist_throttle_key()
    allowed, retry = auth_throttle_check(key, WAITLIST_LIMIT, WAITLIST_WINDOW, int(time.time()))
    if not allowed:
        return _waitlist_cors(jsonify({"error": "rate-limited", "retry_after_seconds": retry})), 429
    auth_throttle_record(key, WAITLIST_WINDOW, int(time.time()))

    added = add_waitlist_email(email, source)
    # "already" is reported to the page but the page does not show it
    # differently, and neither does the status code: a route that answered
    # differently for a known address would let anyone test whether a given
    # person had signed up.
    return _waitlist_cors(jsonify({"ok": True, "already": not added}))


@app.route("/api/sync", methods=["GET"])
def api_sync_get_all():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    # user_id lets the client tell "this browser's local data belongs to
    # whichever account was last logged in here" apart from "it belongs to
    # ME" -- see the owner-id check in static/account_sync.js.
    return jsonify({"ok": True, "user_id": user["id"], "values": get_all_user_data(user["id"])})


COACHING_PROFILE_KEY = "repcheck_coaching_profile_v1"

# Fields _validate_coaching_profile() rejects the whole check-in over. Losing
# any one of these makes the weekly check-in permanently impossible.
_COACHING_PROFILE_REQUIRED = (
    "aspiration",
    "gender",
    "activityLevel",
    "proteinPreference",
    "bodyFatRangeId",
    "weightKg",
)


def _merge_coaching_profile_write(user_id, incoming):
    """Never let a client DROP a required profile field that's already stored.

    account_sync.js treats a recent local write as authoritative and pushes it
    up (deliberately -- that's what stops a stale hydration GET from wiping
    freshly-logged data). The cost is that a browser whose profile copy is
    partial -- an interrupted wizard save, a half-finished hydration, a copy
    written by an older build -- pushes that partial object over the good
    server copy. Once that lands there is no intact copy left anywhere, and
    every future check-in 400s with "Please choose a gender." naming a field
    the check-in screen never asks about. Confirmed reproducible: removing
    `gender` from localStorage alone corrupted the stored server profile.

    A real profile edit always goes through the wizard, which sends every
    field, so preserving a stored value the client omitted can't block a
    legitimate change -- it only refuses the destructive case. Anything that
    isn't a dict (or with no prior profile) passes straight through.
    """
    if not isinstance(incoming, dict):
        return incoming
    # get_all_user_data(), not a per-key getter -- database.py exposes no
    # single-key read (only get_all_user_data/set_user_data/delete_user_data).
    stored = (get_all_user_data(user_id) or {}).get(COACHING_PROFILE_KEY)
    if not isinstance(stored, dict):
        return incoming
    merged = dict(incoming)
    restored = []
    for field in _COACHING_PROFILE_REQUIRED:
        incoming_val = incoming.get(field)
        stored_val = stored.get(field)
        if incoming_val in (None, "") and stored_val not in (None, ""):
            merged[field] = stored_val
            restored.append(field)
    if restored:
        app.logger.warning(
            "coaching profile write for user %s omitted required field(s) %s; "
            "kept the stored value(s) instead of dropping them",
            user_id, ", ".join(restored),
        )
    return merged


@app.route("/api/sync/<key>", methods=["PUT", "POST"])
def api_sync_put(key):
    # POST is accepted as an alias for PUT specifically so the client can
    # use navigator.sendBeacon() (which only ever sends POST) for writes
    # made right before a page navigation -- a normal fetch(), even with
    # {keepalive: true}, gets cancelled by some browsers/payload sizes on
    # unload, which was silently dropping the write: the user logs food,
    # navigates to another page, that page's own /api/sync GET pulls the
    # still-stale server copy and overwrites the fresh local data with it.
    # See static/account_sync.js for the client side of this.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not is_synced_data_key(key):
        return jsonify({"ok": False, "error": "Unknown sync key."}), 400
    # A chat-thread key's digit suffix is otherwise just a client-supplied
    # number -- confirm it actually names one of this user's own
    # analyze_results rows before accepting a write. Without this, the key
    # family has no bound (a client can invent any id, indefinitely growing
    # user_data) and a stale/replayed write for an id that was just pruned
    # (see prune_analyze_results) would silently resurrect the orphaned row
    # that pruning exists to remove. Same 400/message as an unknown key so
    # this doesn't reveal whether a specific id exists.
    chat_result_id = analyze_chat_key_result_id(key)
    if chat_result_id is not None and not get_analyze_result(user["id"], chat_result_id):
        return jsonify({"ok": False, "error": "Unknown sync key."}), 400
    payload = request.get_json(silent=True) or {}
    if "value" not in payload:
        return jsonify({"ok": False, "error": "Missing value."}), 400
    value = payload["value"]
    # Sized before anything is stored. Without this one account could park
    # ~1 GB here (measured: a 50 MB value accepted for a single key), and
    # MAX_CONTENT_LENGTH is no help -- it is 300 MB because video upload
    # needs it to be.
    try:
        value_bytes = len(json.dumps(value).encode("utf-8"))
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Value is not storable."}), 400
    if value_bytes > MAX_SYNC_VALUE_BYTES:
        return jsonify({
            "ok": False,
            "error": "That's too much data to sync for one key.",
        }), 413
    if key == COACHING_PROFILE_KEY:
        value = _merge_coaching_profile_write(user["id"], value)
    set_user_data(user["id"], key, value)
    return jsonify({"ok": True})


@app.route("/api/sync/<key>", methods=["DELETE"])
def api_sync_delete(key):
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not is_synced_data_key(key):
        return jsonify({"ok": False, "error": "Unknown sync key."}), 400
    delete_user_data(user["id"], key)
    return jsonify({"ok": True})


def _is_real_calendar_date(date_iso):
    r"""Whether `date_iso` is a date that exists.

    The three log endpoints below matched ^\d{4}-\d{2}-\d{2}$ and called it
    validated, which accepts 9999-99-99, 0000-00-00 and 2026-02-31 -- all
    measured getting a 200 and being stored as keys in the user's own log.
    The shape is not the question; date.fromisoformat answering is.

    Deliberately NOT bounded to today the way the check-in photo's date is.
    That one feeds the streak's server-side back-fill, so a forged date there
    invents history; these do not (see ACTIVITY_DATE_SOURCES), and the day
    strip in the nutrition and workout UIs lets you tap forward and log
    ahead, which is a real feature rather than something to reject.
    """
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_iso):
        return False
    try:
        date.fromisoformat(date_iso)
    except ValueError:
        return False
    return True


@app.route("/api/nutrition/log-entry", methods=["POST"])
def api_nutrition_log_entry():
    # Authoritative, synchronous "add one food entry" write path. The
    # generic /api/sync/<key> route above re-sends the *whole* nutrition
    # log blob on every localStorage write, fire-and-forget from the
    # browser (sendBeacon or a keepalive fetch) -- good enough for most
    # synced data, but it was letting freshly-logged food quietly vanish
    # if that write raced with the user navigating to another page before
    # it landed. nutrition.html now calls this endpoint directly (and
    # awaits the response) for every "Add to log" action, so a food is
    # only treated as logged once the server has actually confirmed it,
    # with a real error surfaced to the user otherwise instead of a
    # silent loss.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401

    payload = request.get_json(silent=True) or {}
    date_iso = str(payload.get("date") or "").strip()
    entry = payload.get("entry")

    if not _is_real_calendar_date(date_iso):
        return jsonify({"ok": False, "error": "Invalid date."}), 400
    if not isinstance(entry, dict) or not entry.get("id"):
        return jsonify({"ok": False, "error": "Invalid entry."}), 400

    day_entries = append_nutrition_log_entry(user["id"], date_iso, entry)
    _track_feature("food_logged")
    return jsonify({"ok": True, "date": date_iso, "day_entries": day_entries})


@app.route("/api/nutrition/log-entry", methods=["DELETE"])
def api_nutrition_log_entry_delete():
    # Authoritative, synchronous "remove one food entry" write path --
    # counterpart to the POST above. Needed as its own endpoint (rather
    # than just relying on the generic /api/sync/<key> route) now that
    # that route merges the nutrition log instead of overwriting it (see
    # database.py's MERGE_LOG_KEYS): a merge can only ever bring entries
    # back from an older stored copy, never remove one, so a deletion has
    # to edit the stored value directly.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401

    payload = request.get_json(silent=True) or {}
    date_iso = str(payload.get("date") or "").strip()
    entry_id = payload.get("entry_id")

    if not _is_real_calendar_date(date_iso):
        return jsonify({"ok": False, "error": "Invalid date."}), 400
    if not entry_id:
        return jsonify({"ok": False, "error": "Invalid entry."}), 400

    day_entries = remove_nutrition_log_entry(user["id"], date_iso, str(entry_id))
    return jsonify({"ok": True, "date": date_iso, "day_entries": day_entries})


@app.route("/api/weight/log-entry", methods=["POST"])
def api_weight_log_entry():
    # Same authoritative-write fix as /api/nutrition/log-entry above,
    # applied to weigh-ins: coaching.js's logWeight() used to only go
    # through the generic fire-and-forget blob sync, so a weigh-in could
    # get silently dropped by a stale hydration pull if the user navigated
    # away right after logging it. This is awaited directly from
    # logWeight(), so a weigh-in is only treated as saved once the server
    # has actually confirmed it.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401

    payload = request.get_json(silent=True) or {}
    date_iso = str(payload.get("date") or "").strip()
    entry = payload.get("entry")

    if not _is_real_calendar_date(date_iso):
        return jsonify({"ok": False, "error": "Invalid date."}), 400
    if not isinstance(entry, dict) or not isinstance(entry.get("kg"), (int, float)) or entry["kg"] <= 0 or entry["kg"] > 400:
        return jsonify({"ok": False, "error": "Invalid entry."}), 400

    weight_log = set_weight_log_entry(user["id"], date_iso, entry)
    _track_feature("weight_logged")
    return jsonify({"ok": True, "date": date_iso, "weight_log": weight_log})


@app.route("/api/workout/log-day", methods=["POST"])
def api_workout_log_day():
    # Authoritative, synchronous write path for a single day's workout log
    # -- see set_workout_log_day() in database.py for why this exists
    # instead of relying solely on the generic /api/sync/<key> route.
    # workouts.html calls this (debounced) on every add/delete/edit to a
    # day's exercises, sending that ONE day's full, current entry list so
    # the server can overwrite rather than merge.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401

    payload = request.get_json(silent=True) or {}
    date_iso = str(payload.get("date") or "").strip()
    entries = payload.get("entries")

    if not _is_real_calendar_date(date_iso):
        return jsonify({"ok": False, "error": "Invalid date."}), 400
    # Caps entry count (a real workout day tops out at a few dozen
    # exercises; 200 is generous headroom) and requires dict shape per
    # entry -- both flagged in pre-landing review. Without the count cap,
    # nothing stops an oversized payload from bloating this user's own
    # user_data row (read/re-serialized on every debounced sync) or
    # tripping Python's default JSON recursion limit on deeply nested
    # input. Without the shape check, a malformed entry (e.g. a bare
    # string) would be stored verbatim and crash EVERY device's rendering
    # of this date the next time it reads the log back, not just the one
    # that sent it -- workouts.html accesses entry.exercise/entry.sets
    # unconditionally, with no defensive isinstance() guard the way the
    # read-only admin/report consumers of this same data already have.
    if not isinstance(entries, list) or len(entries) > 200 or not all(isinstance(e, dict) for e in entries):
        return jsonify({"ok": False, "error": "Invalid entries."}), 400

    workout_log = set_workout_log_day(user["id"], date_iso, entries)
    return jsonify({"ok": True, "date": date_iso, "workout_log": workout_log})


@app.route("/api/checkin/photo", methods=["POST"])
def api_checkin_photo_upload():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    at_limit = _over_user_limit("progress_photos", user["id"])
    if at_limit:
        return at_limit

    angle = request.form.get("angle")
    if angle not in ("front", "back"):
        return jsonify({"ok": False, "error": "angle must be 'front' or 'back'."}), 400
    date_iso = str(request.form.get("date") or "").strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_iso):
        return jsonify({"ok": False, "error": "Invalid date."}), 400
    try:
        photo_date = date.fromisoformat(date_iso)
    except ValueError:
        return jsonify({"ok": False, "error": "Invalid date."}), 400
    # Bound the date to a sane window -- this field is now load-bearing for
    # the streak's server-side back-fill (get_activity_dates() in
    # database.py treats every distinct progress_photos.date as an active
    # day), so an unbounded value here would let a user fabricate arbitrary
    # streak history by uploading one photo with a forged date. A day of
    # slack on the future side covers the client's local "today" running
    # ahead of the server's clock; the account's own creation date is the
    # natural floor since no check-in could have happened before it existed.
    if photo_date > date.today() + timedelta(days=1):
        return jsonify({"ok": False, "error": "Invalid date."}), 400
    account_created_raw = str(user.get("created_at") or "")[:10]
    try:
        account_created = date.fromisoformat(account_created_raw)
    except ValueError:
        account_created = None
    if account_created and photo_date < account_created:
        return jsonify({"ok": False, "error": "Invalid date."}), 400

    file = request.files.get("photo")
    if not file or not file.filename:
        return jsonify({"ok": False, "error": "No photo uploaded."}), 400
    ext = Path(secure_filename(file.filename)).suffix.lower()
    if ext not in ALLOWED_PHOTO_EXTENSIONS:
        return jsonify({"ok": False, "error": "Unsupported image format."}), 400

    # Size, measured off the stream rather than trusted from a header.
    file.stream.seek(0, os.SEEK_END)
    size = file.stream.tell()
    file.stream.seek(0)
    if size > MAX_PHOTO_BYTES:
        return jsonify({
            "ok": False,
            "error": f"That photo is too large. Please keep it under "
                     f"{MAX_PHOTO_BYTES // (1024 * 1024)} MB.",
        }), 413

    # And it has to actually BE an image. verify() parses the header and
    # structure without decoding the whole thing, and Pillow's own
    # MAX_IMAGE_PIXELS guard turns a decompression bomb into an exception
    # here rather than a problem later. verify() leaves the file unusable
    # for reading, hence the seek back before it is saved.
    try:
        from PIL import Image

        probe = Image.open(file.stream)
        image_format = probe.format
        probe.verify()
    except Exception:  # noqa: BLE001 -- anything unparseable is "not an image"
        return jsonify({"ok": False, "error": "That file isn't a readable image."}), 400
    finally:
        file.stream.seek(0)
    if image_format not in ALLOWED_PHOTO_FORMATS:
        return jsonify({"ok": False, "error": "Unsupported image format."}), 400

    # Filename is a fresh uuid, not the user's original filename or any
    # guessable id -- the DB row (gated by user_id) is the only real
    # access control, but there's no reason to also make the on-disk name
    # itself predictable.
    filename = f"{uuid.uuid4().hex}{ext}"
    file.save(PROGRESS_PHOTOS_DIR / filename)
    photo_id = create_progress_photo(user["id"], date_iso, angle, filename)
    return jsonify({"ok": True, "id": photo_id})


@app.route("/api/checkin/photos", methods=["GET"])
def api_checkin_photos_list():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    photos = get_progress_photos(user["id"])
    return jsonify({"ok": True, "photos": [{"id": p["id"], "date": p["date"], "angle": p["angle"]} for p in photos]})


@app.route("/api/checkin/photo/<int:photo_id>", methods=["GET"])
def api_checkin_photo_get(photo_id):
    # Progress photos are never public -- every request here re-checks
    # that the logged-in session actually owns this specific photo, the
    # same way a video URL guess can't pull up someone else's HYROX
    # submission or challenge attempt elsewhere in this app.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    photo = get_progress_photo(photo_id)
    if not photo or photo["user_id"] != user["id"]:
        return jsonify({"ok": False, "error": "Not found."}), 404
    path = PROGRESS_PHOTOS_DIR / photo["filename"]
    if not path.exists():
        return jsonify({"ok": False, "error": "Not found."}), 404
    return send_file(path)


@app.route("/api/checkin/photo/<int:photo_id>", methods=["DELETE"])
def api_checkin_photo_delete(photo_id):
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    photo = get_progress_photo(photo_id)
    if not photo or photo["user_id"] != user["id"]:
        return jsonify({"ok": False, "error": "Not found."}), 404
    path = PROGRESS_PHOTOS_DIR / photo["filename"]
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass
    delete_progress_photo(user["id"], photo_id)
    return jsonify({"ok": True})


def split_summary_and_detail(html):
    """Split a section's rendered HTML into (summary_html, detail_html).

    summary_html is just the first bullet -- the "most important takeaway"
    the prompt asks Gemini to lead with -- unwrapped from its <li> into a
    bare <p> so it reads like a plain headline, and is ALWAYS shown.
    detail_html is every *remaining* bullet as a <ul>, revealed only when
    the card is expanded (the redesigned breakdown keeps the headline
    visible and reveals the extra detail beneath it, rather than swapping
    one for the other), or None when there's just the single bullet and so
    nothing extra to reveal. A section that isn't a bullet list at all
    becomes summary=the whole html, detail=None.
    """
    items = re.findall(r"<li>.*?</li>", html, flags=re.DOTALL)
    if not items:
        return html, None
    first_text = re.sub(r"</?li>", "", items[0])
    summary = f"<p>{first_text}</p>"
    if len(items) == 1:
        return summary, None
    return summary, f"<ul>{''.join(items[1:])}</ul>"


def section_emphasis(css_class, overall_score):
    """How prominently to show a feedback section, driven by the overall
    score. A poor set (<50) should confront the lifter with what went wrong
    and how to avoid injury rather than flatter them with positives, so
    positives are dropped entirely along with the neutral sections
    (summary/improvements/progress). A strong set (>=80) should lead with
    what they nailed and how to progress, with everything else kept as
    secondary. A middling set (50-79) shows every section evenly. Returns
    "featured", "muted", or "hidden".

    Note: the full, unfiltered feedback text is still sent to the client for
    the AI chatbot's context (see the analyze route), so hiding a section
    here only changes what's rendered, not what the user can ask about."""
    if overall_score is None:
        return "featured"
    if overall_score < 50:
        if css_class in ("negatives", "injury"):
            return "featured"
        return "hidden"
    if overall_score >= 80:
        if css_class in ("positives", "progress"):
            return "featured"
        return "muted"
    return "featured"


def split_feedback_sections(feedback_markdown, overall_score=None):
    """Split Gemini's "## Heading" markdown into section dicts: a friendly
    display title, a plain-language summary (first bullet), and the extra
    detail revealed on expand. When overall_score is given, each section is
    tagged with an "emphasis" (see section_emphasis) and hidden sections are
    dropped; featured sections are ordered before muted ones so the result
    reads in priority order regardless of Gemini's heading order."""
    parts = re.split(r"^##\s+(.+)$", feedback_markdown, flags=re.MULTILINE)
    sections = []
    # parts[0] is any preamble before the first heading; skip it
    for heading, body in zip(parts[1::2], parts[2::2]):
        css_class = SECTION_STYLES.get(heading.strip().lower(), "improvements")
        emphasis = section_emphasis(css_class, overall_score)
        if emphasis == "hidden":
            continue
        # Gemini's text is rendered with | safe in result.html and via raw
        # innerHTML in index.html's AJAX view -- Markdown (3.0+, no safe_mode
        # left in the library) passes any literal HTML in the source straight
        # through unescaped. Escaping before conversion neutralizes that
        # without touching the markdown syntax itself: **bold**/"- bullet"
        # use none of the five characters html.escape() rewrites, so **/- /
        # newlines still parse into <strong>/<li> normally -- only literal
        # <, >, &, ", ' already present in Gemini's own text get inerted.
        rendered_html = markdown_lib.markdown(html.escape(body.strip()))
        summary_html, detail_html = split_summary_and_detail(rendered_html)
        sections.append({
            "heading": heading.strip(),
            "css_class": css_class,
            "emphasis": emphasis,
            # Friendlier, less-clinical display title than Gemini's raw
            # "## Movement Summary"/"## Negatives" headings -- localized via
            # i18n (see analyze.section.* keys); the raw heading is kept for
            # any debugging/fallback need.
            "title_key": "analyze.section." + css_class,
            "icon": SECTION_ICONS.get(css_class, SECTION_ICONS["improvements"]),
            "summary_html": summary_html,
            "detail_html": detail_html,
        })
    # Stable sort keeps Gemini's within-bucket order; featured floats up.
    sections.sort(key=lambda s: 0 if s["emphasis"] == "featured" else 1)
    return sections


@app.route("/", methods=["GET"])
def home():
    user = current_user()
    # New accounts land here straight from signup/login (see auth.py) --
    # send them to the combined onboarding wizard first instead, no matter
    # which page they land on /'s redirect from. Accounts that existed
    # before this feature shipped were backfilled to onboarding_completed=1
    # (see database.py's init_db) so this only ever fires for genuinely
    # new signups.
    if user and not user["onboarding_completed"]:
        return redirect(url_for("onboarding_page"))
    return render_template("home.html", active_nav="home", i18n_page="home")


@app.route("/onboarding", methods=["GET"])
def onboarding_page():
    user = current_user()
    if not user:
        return redirect(url_for("auth.login_page"))
    if user["onboarding_completed"]:
        return redirect(url_for("home"))
    return render_template("onboarding.html")


@app.route("/api/onboarding/complete", methods=["POST"])
def api_onboarding_complete():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    mark_onboarding_completed(user["id"])
    return jsonify({"ok": True})


@app.route("/analyze", methods=["GET"])
def analyze_page():
    # The exercise libraries this page needs are no longer passed in: it
    # pulls them from RepCheckLib, which is served as its own cached script
    # (see LIBRARY_ASSETS). Same for /workouts and /nutrition below.
    return render_template(
        "index.html",
        active_nav="analyze",
        i18n_page="analyze",
    )


@app.route("/workouts", methods=["GET"])
def workouts():
    return render_template(
        "workouts.html",
        active_nav="workouts",
        i18n_page="workouts",
    )


@app.route("/nutrition", methods=["GET"])
def nutrition():
    # The food library and its image map come from RepCheckLib now. The image
    # map is still rebuilt per render (a cheap directory listing, done while
    # hashing the asset URL) so newly sorted photos still show up without a
    # restart -- see _DYNAMIC_LIBRARIES.
    return render_template(
        "nutrition.html",
        active_nav="nutrition",
        i18n_page="nutrition",
    )


@app.route("/coach", methods=["GET"])
def coach():
    return render_template("coach.html", active_nav="coach", i18n_page="coach")


@app.route("/api/analyze-food", methods=["POST"])
def api_analyze_food():
    # Login required so every scan is counted against an account -- an
    # anonymous caller would otherwise have no counter and be unlimited.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not _has_ai_consent(user):
        return _ai_consent_refusal()

    image_file = request.files.get("image")
    if not image_file or image_file.filename == "":
        return jsonify({"ok": False, "error": "Please provide a photo."}), 400

    blocked, retry = _rate_limit_blocked("food_analysis")
    if blocked:
        limit = RATE_LIMITS["food_analysis"][0]
        return jsonify({
            "ok": False,
            "error": f"You've used your {limit} food scans for today — try again in {_friendly_wait(retry)}.",
        }), 429

    # Camera captures come through as a Blob with no real filename, so the
    # browser-reported content type (not the filename extension) is the
    # reliable signal here.
    mime_type = image_file.mimetype if image_file.mimetype in ALLOWED_IMAGE_MIME_TYPES else "image/jpeg"
    # Optional context the photo alone can't convey (an amount, a swapped
    # ingredient, "no dressing") -- see nutrition.html's renderAfNotePrompt().
    note = str(request.form.get("note") or "").strip()[:300]

    try:
        result = analyze_food_photo(image_file.read(), mime_type=mime_type, note=note or None)
        _rate_limit_record("food_analysis")
        _track_feature("food_scan")
        return jsonify({"ok": True, **result})
    except FoodAnalysisError as exc:
        app.logger.warning("Food photo analysis failed: %s", exc)
        return jsonify({"ok": False, "error": "Couldn't analyze that photo. Please try again."}), 502


def _custom_food_to_scan_result(food):
    """Reshapes a row from get_custom_food_by_barcode()/create_custom_food()
    into the same {food_name, confidence, note, ingredients, calories/
    protein/fat/carbs} shape barcode_scanner.py's _validate() produces, so
    a barcode that matches a user's own saved food renders through the
    exact same result screen as a fresh Open Food Facts/FatSecret lookup.
    ingredients[0].grams is the food's own defined serving size (not a
    hardcoded 100g), and "servings" carries every serving size option
    (the base one plus any extra named ones) for the amount editor's
    serving-size picker."""
    servings = [{"label": food["serving_label"], "grams": food["serving_grams"]}]
    servings.extend(food.get("servings") or [])
    return {
        "food_name": food["name"],
        "confidence": "custom",
        "note": "Your own saved food entry.",
        "custom_food_id": food["id"],
        "ingredients": [{
            "name": food["name"], "grams": food["serving_grams"],
            "calories": food["calories"], "protein": food["protein"],
            "fat": food["fat"], "carbs": food["carbs"],
        }],
        "calories": food["calories"], "protein": food["protein"],
        "fat": food["fat"], "carbs": food["carbs"],
        "servings": servings,
    }


def _custom_food_to_json(food):
    """Reshapes a database.py custom_foods row (snake_case, as stored) into
    the camelCase shape nutrition.html's JS expects (matches what
    api_create_custom_food() below returns) -- used by both the GET list
    and the POST create response so a food looks identical whether it just
    got created or was loaded from GET /api/custom-foods."""
    return {
        "id": food["id"], "name": food["name"], "emoji": food["emoji"],
        "calories": food["calories"], "protein": food["protein"],
        "fat": food["fat"], "carbs": food["carbs"],
        "barcode": food.get("barcode"),
        "servingLabel": food["serving_label"], "servingGrams": food["serving_grams"],
        "servings": food.get("servings") or [],
    }


def _resolve_barcode(user, barcode):
    """Shared by /api/scan-barcode and /api/lookup-barcode: a logged-in
    user's own custom food for this exact barcode always wins over an
    external lookup (it's their verified data for their product), checked
    before ever calling out to Open Food Facts/FatSecret. Falls through to
    lookup_by_barcode() otherwise, which raises ProductNotFoundError (a
    BarcodeScanError subclass) when nothing matches anywhere -- callers
    catch that specifically to offer the "create this food yourself" flow."""
    if user:
        custom_food = get_custom_food_by_barcode(user["id"], barcode)
        if custom_food:
            return _custom_food_to_scan_result(custom_food)
    return lookup_by_barcode(barcode)


@app.route("/api/scan-barcode", methods=["POST"])
def api_scan_barcode():
    image_file = request.files.get("image")
    if not image_file or image_file.filename == "":
        return jsonify({"ok": False, "error": "Please provide a photo of the barcode."}), 400

    user = current_user()
    # Live-camera frames (see runServerBarcodeLoop in nutrition.html) post
    # several times a second and expect most of them to miss, so a failed
    # decode there is routine rather than notable -- logging every one would
    # bury the real failures from deliberate single-photo scans.
    live_frame = request.form.get("live") == "1"
    try:
        barcode = decode_barcode(image_file.read())
    except BarcodeScanError as exc:
        if not live_frame:
            app.logger.warning("Barcode decode failed: %s", exc)
        return jsonify({"ok": False, "error": str(exc)}), 502

    try:
        result = _resolve_barcode(user, barcode)
        _track_feature("barcode_scan")
        return jsonify({"ok": True, **result})
    except ProductNotFoundError as exc:
        return jsonify({"ok": False, "not_found": True, "barcode": barcode, "error": str(exc)})
    except BarcodeScanError as exc:
        app.logger.warning("Barcode scan failed: %s", exc)
        # Carry the barcode even though this failed: the read itself worked
        # and only the lookup behind it didn't, which the live scanner needs
        # to tell apart from "this frame had no barcode in it". Without it a
        # transient outage looks identical to a miss and the camera loop
        # would keep scanning forever over a code it had already read.
        return jsonify({"ok": False, "barcode": barcode, "error": str(exc)}), 502


@app.route("/api/lookup-barcode", methods=["POST"])
def api_lookup_barcode():
    # Companion to /api/scan-barcode: for browsers that support the
    # BarcodeDetector API, the barcode is decoded live in-browser from the
    # camera feed (see nutrition.html) -- no photo upload needed, just the
    # decoded value to look up.
    payload = request.get_json(silent=True) or {}
    # Normalize before _resolve_barcode(), not just inside lookup_by_barcode():
    # the user's-own-custom-food fast path does an exact string match, so a
    # dirty value would skip past their saved food and hit the external API.
    barcode = digits_only(str(payload.get("barcode") or ""))
    if not barcode:
        return jsonify({"ok": False, "error": "No barcode value given."}), 400

    user = current_user()
    try:
        result = _resolve_barcode(user, barcode)
        return jsonify({"ok": True, **result})
    except ProductNotFoundError as exc:
        # Not a hard error -- a normal, expected outcome the frontend
        # handles by offering to create this barcode as a custom food (see
        # renderAfCreateForm(false, barcode) in nutrition.html), so this
        # stays a 200 rather than the 502 a genuine lookup failure gets.
        return jsonify({"ok": False, "not_found": True, "barcode": barcode, "error": str(exc)})
    except BarcodeScanError as exc:
        app.logger.warning("Barcode lookup failed: %s", exc)
        return jsonify({"ok": False, "error": str(exc)}), 502


@app.route("/api/search-food-online", methods=["GET"])
def api_search_food_online():
    # Logged in only. This proxies an outbound request to Open Food Facts on
    # every call, so left open it is a free, anonymous way to drive traffic
    # from this server's IP -- and the only thing that ever calls it is the
    # food-log search bar, which is behind the login anyway.
    if not current_user():
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    # Extends the food-log search bar beyond the curated FOOD_LIBRARY
    # (food_library.py) out to Open Food Facts' full product database, so
    # branded/packaged items that aren't in the hand-curated library can
    # still be found and logged by name, not just by scanning a barcode.
    query = request.args.get("q", "")
    try:
        results = search_open_food_facts(query, limit=12)
        return jsonify({"ok": True, "results": results})
    except BarcodeScanError as exc:
        app.logger.warning("Open Food Facts search failed: %s", exc)
        return jsonify({"ok": False, "error": str(exc)}), 502


@app.route("/api/custom-foods", methods=["GET"])
def api_get_custom_foods():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    foods = [_custom_food_to_json(f) for f in get_custom_foods(user["id"])]
    return jsonify({"ok": True, "foods": foods})


@app.route("/api/custom-foods", methods=["POST"])
def api_create_custom_food():
    # A user-made food/dish -- name, emoji, and macros, all typed in by
    # hand for things a barcode scan or AI photo can't cover. Stored per
    # user_id (see database.create_custom_food), so it only ever shows up
    # in that one user's own search results, never the shared
    # FOOD_LIBRARY/DISHES data or any other user's account.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    at_limit = _over_user_limit("custom_foods", user["id"])
    if at_limit:
        return at_limit

    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name") or "").strip()
    emoji = str(payload.get("emoji") or "").strip()

    def _positive_float(key):
        try:
            return max(0.0, float(payload.get(key, 0) or 0))
        except (TypeError, ValueError):
            return 0.0

    protein = _positive_float("protein")
    fat = _positive_float("fat")
    carbs = _positive_float("carbs")

    # Name and emoji are optional -- someone who just wants to log
    # protein/fat/carbs (no barcode, no dish name) shouldn't be blocked
    # from doing so, so both fall back to a generic default instead of
    # erroring.
    name = name or "Custom food"
    emoji = emoji or "\U0001F37D️"
    # Macros are optional too. A food with none is a legitimate thing to
    # store -- someone cataloguing a product from its barcode may not have
    # the label to hand, and saving it now beats losing the scan. It logs as
    # 0 kcal until filled in, which is what an unknown food honestly is.
    # The "Log macros" quick form, whose entire purpose is entering them,
    # still requires at least one client-side (see submitCustomFood).

    # Set only when this food is being created from the barcode-scan
    # "not found" flow (see renderAfCreateForm(false, barcode) in
    # nutrition.html) -- lets a future scan of the same code resolve
    # straight to this food (see _resolve_barcode() above) instead of
    # failing again. Optional otherwise: a food created via the plain
    # "Create food" tile has no barcode.
    # Digits only, same as every other barcode path -- the client already
    # does this, but a direct API call doesn't, and a dirty value stored
    # here would never match the clean value a real scan produces (and
    # would slip past the duplicate check just below).
    barcode = digits_only(str(payload.get("barcode") or ""))[:20] or None
    if barcode and get_custom_food_by_barcode(user["id"], barcode):
        return jsonify({
            "ok": False,
            "error": "You already have a custom food saved for this barcode.",
        }), 409

    # What the entered calories/protein/fat/carbs above are FOR -- e.g.
    # "1 bar" = 45g. Defaults to the same "100g" assumption every other
    # custom food used to hardcode, so old behavior is unchanged when a
    # caller doesn't specify one.
    serving_label = str(payload.get("servingLabel") or "").strip()[:40] or "1 serving"
    try:
        serving_grams = float(payload.get("servingGrams") or 100)
    except (TypeError, ValueError):
        serving_grams = 100
    if serving_grams <= 0:
        serving_grams = 100

    # Extra named serving sizes beyond the base one above (e.g. base "1
    # bar" = 45g, plus "1 box" = 270g) -- each just needs a label and a
    # gram weight; the macros for it are derived client-side/at log time
    # by scaling from the base serving, so nothing else is stored per size.
    extra_servings = []
    for raw in (payload.get("servings") or [])[:20]:
        if not isinstance(raw, dict):
            continue
        label = str(raw.get("label") or "").strip()[:40]
        try:
            grams = float(raw.get("grams") or 0)
        except (TypeError, ValueError):
            grams = 0
        if label and grams > 0:
            extra_servings.append({"label": label, "grams": grams})

    # Always derived server-side from the macros, never trusted from the
    # client -- protein and carbs are 4 kcal/g, fat is 9 kcal/g, so the
    # calories shown always genuinely match the entered macros.
    calories = round(protein * 4 + carbs * 4 + fat * 9)

    name = name[:60]
    food_id = create_custom_food(
        user["id"], name, emoji, calories, protein, fat, carbs,
        barcode=barcode, serving_label=serving_label, serving_grams=serving_grams,
        extra_servings=extra_servings,
    )
    return jsonify({
        "ok": True,
        "food": {
            "id": food_id, "name": name, "emoji": emoji,
            "calories": calories, "protein": protein, "fat": fat, "carbs": carbs,
            "barcode": barcode, "servingLabel": serving_label, "servingGrams": serving_grams,
            "servings": extra_servings,
        },
    })


@app.route("/api/custom-foods/<int:food_id>", methods=["DELETE"])
def api_delete_custom_food(food_id):
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    delete_custom_food(user["id"], food_id)
    return jsonify({"ok": True})


@app.route("/api/custom-exercises", methods=["GET"])
def api_get_custom_exercises():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    return jsonify({"ok": True, "exercises": get_custom_exercises(user["id"])})


@app.route("/api/custom-exercises", methods=["POST"])
def api_create_custom_exercise():
    # An exercise a user invented themselves, not in workout_library.py's
    # shared EXERCISE_CATEGORIES. Stored per user_id (see
    # database.create_custom_exercise), so it only ever shows up in that
    # one user's own split-builder search, never any other user's account.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    at_limit = _over_user_limit("custom_exercises", user["id"])
    if at_limit:
        return at_limit

    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name") or "").strip()
    if not name:
        return jsonify({"ok": False, "error": "Enter a name for the exercise."}), 400

    # emoji is the user-picked icon (a single glyph; cap length so a pasted
    # string can't bloat the row). mode is how its sets get logged.
    emoji = (str(payload.get("emoji") or "").strip() or None)
    if emoji:
        emoji = emoji[:8]
    mode = str(payload.get("mode") or "both").strip()
    if mode not in ("both", "each", "either"):
        mode = "both"

    exercise_id = create_custom_exercise(user["id"], name[:60], emoji, mode)
    return jsonify({
        "ok": True,
        "exercise": {"id": exercise_id, "name": name[:60], "emoji": emoji, "mode": mode},
    })


@app.route("/api/custom-exercises/<int:exercise_id>", methods=["DELETE"])
def api_delete_custom_exercise(exercise_id):
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    delete_custom_exercise(user["id"], exercise_id)
    return jsonify({"ok": True})


@app.route("/hyrox", methods=["GET"])
def hyrox():
    # This page's content is intentionally not server-rendered — see
    # templates/hyrox.html and static/hyrox.js for why.
    return render_template("hyrox.html", active_nav="hyrox", i18n_page="hyrox")


@app.route("/settings", methods=["GET"])
def settings():
    # grace_days drives the delete-account copy in settings.html so the
    # stated window can never drift from ACCOUNT_DELETION_GRACE_DAYS.
    return render_template("settings.html", active_nav="settings", grace_days=ACCOUNT_DELETION_GRACE_DAYS)


@app.route("/friends", methods=["GET"])
def friends():
    return render_template(
        "friends.html", active_nav="friends", i18n_page="friends",
        add_code=request.args.get("add", ""),
    )


@app.route("/challenges", methods=["GET"])
def challenges():
    # Dedicated page for the daily rep-count challenge -- used to be a
    # bottom sheet opened from Quick Actions (base.html's "+" menu); moved
    # here so the hero + leaderboard have room to breathe instead of being
    # crammed into one sheet. The backend contract (/api/challenges*,
    # /api/leaderboard) is unchanged, only the entry point/presentation.
    return render_template(
        "challenges.html", active_nav="challenges", i18n_page="challenges",
    )


# ---------- Admin: signups list ----------
# Own account, own eyes only -- see ADMIN_EMAILS. 404 (not 403) for
# non-admins so the page's existence isn't revealed to anyone else; the
# app-wide login gate already keeps logged-out visitors out entirely.
#
# Thailand time (ICT, UTC+7) for the owner viewing this page, both for
# "today" meaning Bangkok's calendar day and for the displayed timestamps.
# A fixed offset, not a zoneinfo lookup, on purpose: Thailand has never
# observed DST, so there's no rule to get wrong, and it works identically
# on a Windows dev box and the Linux container without needing the
# tzdata package installed either place.
THAILAND_TZ = timezone(timedelta(hours=7))
ADMIN_SIGNUP_RANGES = {"today", "week", "month", "all"}


@app.route("/admin/users", methods=["GET"])
def admin_users():
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)

    range_key = request.args.get("range", "today")
    if range_key not in ADMIN_SIGNUP_RANGES:
        range_key = "today"

    now_th = datetime.now(timezone.utc).astimezone(THAILAND_TZ)
    if range_key == "today":
        since_th = now_th.replace(hour=0, minute=0, second=0, microsecond=0)
    elif range_key == "week":
        since_th = now_th - timedelta(days=7)
    elif range_key == "month":
        since_th = now_th - timedelta(days=30)
    else:
        since_th = None
    # created_at is stored as SQLite's naive UTC datetime('now'), so the
    # cutoff passed to the query has to be naive UTC too.
    since = since_th.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S") if since_th else None

    users = list_users(since=since)
    for u in users:
        created_utc = datetime.strptime(u["created_at"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
        u["created_at_th"] = created_utc.astimezone(THAILAND_TZ).strftime("%Y-%m-%d %H:%M") + " ICT"

    return render_template(
        "admin_users.html",
        active_nav="",
        users=users,
        range_key=range_key,
        ranges=list(ADMIN_SIGNUP_RANGES),
    )


def _utc_str_to_ict(value):
    """Stored naive-UTC 'YYYY-MM-DD HH:MM:SS' -> displayed Thailand time."""
    try:
        dt = datetime.strptime(value, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
        return dt.astimezone(THAILAND_TZ).strftime("%Y-%m-%d %H:%M") + " ICT"
    except (TypeError, ValueError):
        return value or ""


# Friendly display names for tracked page endpoints -- anything untracked
# here falls back to the raw endpoint name, so new pages still show up.
ADMIN_PAGE_LABELS = {
    "home": "Home", "analyze_page": "Analyze", "analyze_latest": "Analyze (latest result)",
    "workouts": "Workouts", "nutrition": "Nutrition", "coach": "Coach", "hyrox": "HYROX",
    "friends": "Friends", "settings": "Settings", "weight_history": "Weight History",
    "logging_history": "Logging History", "streaks": "Streaks", "onboarding": "Onboarding",
    "admin_users": "Admin: Signups", "admin_user_detail": "Admin: User Detail",
    "auth.login_page": "Login page", "auth.signup_page": "Signup page",
    "analyze": "Analyze (upload)", "result_latest": "Analyze result",
}

ADMIN_FEATURE_LABELS = {
    "workout_analysis": "Workout analyses (AI)", "food_scan": "Food photo scans (AI)",
    "coach_chat_message": "Coach chat messages", "analyze_chat_message": "Analysis chat messages",
    "workout_chat_message": "Workout chat messages",
    "hyrox_ai_analysis": "HYROX race analyses (AI)", "challenge_submission": "Challenge submissions",
    "food_logged": "Foods logged", "weight_logged": "Weigh-ins logged", "barcode_scan": "Barcode scans",
}


@app.route("/admin/users/<int:user_id>", methods=["GET"])
def admin_user_detail(user_id):
    admin = current_user()
    if not admin or (admin.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)

    target = get_user_by_id(user_id)
    if not target:
        abort(404)

    # Page views + feature uses from the lifetime counters (collected from
    # the moment this feature deployed onward -- there's no historical
    # clickstream to backfill from).
    page_views, feature_uses = [], []
    for ev in get_usage_events(user_id):
        kind, _, name = ev["event"].partition(":")
        entry = {
            "label": (ADMIN_PAGE_LABELS if kind == "page" else ADMIN_FEATURE_LABELS).get(name, name),
            "count": ev["count"],
            "last_at": _utc_str_to_ict(ev["last_at"]),
        }
        (page_views if kind == "page" else feature_uses).append(entry)

    # What they've actually logged, from the account-synced localStorage
    # mirror (user_data, values already JSON-decoded by get_all_user_data).
    # Shape-checked defensively -- any malformed blob just renders as empty
    # rather than 500ing the admin page.
    synced = get_all_user_data(user_id)

    def synced_dict(key):
        value = synced.get(key)
        return value if isinstance(value, dict) else {}

    foods, total_foods = [], 0
    nutrition_log = synced_dict("repcheck_nutrition_log_v1")
    for date_iso in sorted(nutrition_log, reverse=True):
        entries = nutrition_log.get(date_iso) or []
        if not isinstance(entries, list):
            continue
        total_foods += len(entries)
        for e in entries:
            if len(foods) < 15 and isinstance(e, dict):
                foods.append({"date": date_iso, "name": e.get("food") or e.get("name") or "?", "grams": e.get("grams")})

    workouts, total_exercises = [], 0
    workout_log = synced_dict("repcheck_workout_log_v2")
    for date_iso in sorted(workout_log, reverse=True):
        entries = workout_log.get(date_iso) or []
        if not isinstance(entries, list):
            continue
        total_exercises += len(entries)
        for e in entries:
            if len(workouts) < 15 and isinstance(e, dict):
                workouts.append({"date": date_iso, "name": e.get("exercise") or "?", "sets": len(e.get("sets") or [])})

    weight_log = synced_dict("repcheck_weight_log_v1")
    latest_weight = None
    if weight_log:
        latest_day = max(weight_log)
        entry = weight_log.get(latest_day) or {}
        if isinstance(entry, dict) and entry.get("kg"):
            latest_weight = {"date": latest_day, "kg": entry["kg"]}

    analyses = get_analyze_results(user_id, limit=10)
    for a in analyses:
        a["created_at_th"] = _utc_str_to_ict(a["created_at"])

    return render_template(
        "admin_user_detail.html",
        active_nav="",
        target=target,
        created_at_th=_utc_str_to_ict(target["created_at"]),
        page_views=page_views,
        feature_uses=feature_uses,
        counts=get_user_activity_counts(user_id),
        foods=foods,
        total_foods=total_foods,
        workouts=workouts,
        total_exercises=total_exercises,
        weight_entries=len(weight_log),
        latest_weight=latest_weight,
        analyses=analyses,
    )


@app.route("/admin/waitlist", methods=["GET"])
def admin_waitlist():
    # Same ADMIN_EMAILS / 404 gate as the other admin routes.
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)

    entries = list_waitlist()
    for entry in entries:
        created_utc = datetime.strptime(
            entry["created_at"], "%Y-%m-%d %H:%M:%S"
        ).replace(tzinfo=timezone.utc)
        entry["created_at_th"] = (
            created_utc.astimezone(THAILAND_TZ).strftime("%Y-%m-%d %H:%M") + " ICT"
        )

    if request.args.get("format") == "csv":
        lines = ["email,source,joined_utc"]
        for entry in entries:
            # Quote every field and double any embedded quote. An address that
            # cannot contain a comma today is still not worth hand-waving in a
            # file the owner may open in a spreadsheet.
            lines.append(",".join(
                '"' + str(entry[col] or "").replace('"', '""') + '"'
                for col in ("email", "source", "created_at")
            ))
        response = make_response("\r\n".join(lines) + "\r\n")
        response.headers["Content-Type"] = "text/csv; charset=utf-8"
        response.headers["Content-Disposition"] = 'attachment; filename="repcheck_waitlist.csv"'
        return response

    return render_template("admin_waitlist.html", entries=entries, total=len(entries))


@app.route("/admin/waitlist/delete", methods=["POST"])
def admin_waitlist_delete():
    # The privacy notice promises erasure on request within one month. This is
    # how that is actually carried out.
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)

    delete_waitlist_email(request.form.get("email", ""))
    return redirect(url_for("admin_waitlist"))


@app.route("/admin/export-db", methods=["GET"])
def admin_export_db():
    # Lets the owner pull a consistent snapshot of the live SQLite file
    # (e.g. from Render) for local inspection with user_report.py, without
    # SSHing into the box. Same ADMIN_EMAILS / 404 gate as the other admin
    # routes. Uses sqlite3's backup API rather than just streaming DB_PATH
    # so a concurrent write on the live server can't hand back a torn file.
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)

    import sqlite3
    import tempfile

    fd, snapshot_path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    src = sqlite3.connect(DB_PATH)
    dst = sqlite3.connect(snapshot_path)
    with dst:
        src.backup(dst)
    src.close()
    dst.close()

    response = send_file(
        snapshot_path,
        mimetype="application/x-sqlite3",
        as_attachment=True,
        download_name="repcheck_production.db",
    )
    response.call_on_close(lambda: os.unlink(snapshot_path))
    return response


@app.route("/weight-history", methods=["GET"])
def weight_history():
    # Client-side rendered from repcheck_weight_log_v1, same as everything
    # else coaching.js owns — no server-side weight data to pass in here.
    return render_template("weight_history.html", active_nav="nutrition", i18n_page="weightHistory")


@app.route("/logging-history", methods=["GET"])
def logging_history():
    # Same "client-side rendered from localStorage" pattern as
    # /weight-history above -- reads repcheck_nutrition_log_v1 and
    # repcheck_day_status_v1 directly, same keys/status logic as the
    # Daily logging card on the nutrition page (static/coaching.js), just
    # expanded to a full month of circles instead of one week's strip.
    return render_template("logging_history.html", active_nav="nutrition", i18n_page="loggingHistory")


@app.route("/nutrition/full-stats", methods=["GET"])
def nutrition_full_stats():
    # Same "client-side rendered from localStorage" pattern as
    # /weight-history above -- reads repcheck_nutrition_log_v1 and
    # repcheck_nutrition_goals_v1 directly. Linked from the home page's
    # "Calories & macros" card ("Full stats" pill) -- the full 7-day,
    # day-by-day macro/calorie chart that card only shows a single-day
    # snapshot of.
    return render_template("full_stats.html", active_nav="nutrition", i18n_page="fullStats")


@app.route("/streaks", methods=["GET"])
def streaks():
    # Same "client-side rendered from localStorage" pattern as
    # /weight-history and /logging-history above -- reads
    # repcheck_workout_log_v2 and repcheck_nutrition_log_v1 directly, same
    # activity/streak logic as the home page's streak tile
    # (templates/home.html), just expanded into its own page with a
    # current/longest streak summary and a full month pictograph.
    return render_template("streaks.html", active_nav="home", i18n_page="streaks")


@app.route("/api/account", methods=["POST"])
def api_account_update():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    payload = request.get_json(silent=True) or {}
    error = update_account(user["id"], name=payload.get("name"), email=payload.get("email"))
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


# Apple App Store Guideline 5.1.1(v): an app that lets you create an account
# must let you delete it from inside the app. This schedules the deletion;
# the account keeps working for ACCOUNT_DELETION_GRACE_DAYS and the user can
# undo it from settings the whole time (see /api/account/restore below).
@app.route("/api/account", methods=["DELETE"])
def api_account_delete():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    deleted_at = schedule_account_deletion(user["id"])
    return jsonify({
        "ok": True,
        "deleted_at": deleted_at,
        "due_at": account_deletion_due_at(deleted_at),
        "grace_days": ACCOUNT_DELETION_GRACE_DAYS,
    })


@app.route("/api/account/restore", methods=["POST"])
def api_account_restore():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    cancel_account_deletion(user["id"])
    return jsonify({"ok": True})


# ---------- Policy pages ----------
# Public (see _PUBLIC_ENDPOINTS): App Store Connect requires a privacy-policy
# URL that App Review can open without an account, and the store listing
# links straight to it.
@app.route("/privacy", methods=["GET"])
def privacy():
    return render_template("privacy.html", grace_days=ACCOUNT_DELETION_GRACE_DAYS)


@app.route("/terms", methods=["GET"])
def terms():
    return render_template("terms.html")


@app.route("/support", methods=["GET"])
def support():
    return render_template("support.html")


# Every value this page quotes comes from the config that actually sets the
# cookie, so the policy cannot drift from the app. PERMANENT_SESSION_LIFETIME
# is a timedelta; the template wants whole days.
@app.route("/cookies", methods=["GET"])
def cookies():
    return render_template(
        "cookies.html",
        session_days=app.config["PERMANENT_SESSION_LIFETIME"].days,
        session_samesite=app.config["SESSION_COOKIE_SAMESITE"],
        session_secure=app.config["SESSION_COOKIE_SECURE"],
        session_httponly=app.config["SESSION_COOKIE_HTTPONLY"],
        oauth_state_minutes=APPLE_STATE_MAX_AGE // 60,
    )


@app.route("/refunds", methods=["GET"])
def refunds():
    return render_template("refunds.html")


@app.route("/sources", methods=["GET"])
def health_sources_page():
    return render_template("sources.html", groups=health_sources.grouped_catalog())


# ---------- Friends ----------
@app.route("/api/friends", methods=["GET"])
def api_friends():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    return jsonify({
        "ok": True,
        "code": get_or_create_friend_code(user["id"]),
        "friends": [{"id": f["id"], "name": f["name"]} for f in get_friends(user["id"])],
    })


@app.route("/api/friends/qr.png", methods=["GET"])
def api_friends_qr():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    import io

    import qrcode

    # Encode a real link, not the bare code -- scanning with the in-app
    # scanner still works exactly the same (it reads the code out of the
    # query string), but this way scanning with the phone's own camera
    # app or any other QR reader opens RepCheck directly to the add-friend
    # flow instead of just showing an inert text string to copy by hand.
    add_url = f"{request.host_url}friends?add={get_or_create_friend_code(user['id'])}"
    img = qrcode.make(add_url, box_size=8, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return send_file(buf, mimetype="image/png")


@app.route("/api/friends/add", methods=["POST"])
def api_friends_add():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    payload = request.get_json(silent=True) or {}
    code = (payload.get("code") or "").strip()
    if not code:
        return jsonify({"ok": False, "error": "Enter a friend code."}), 400
    # A friend code is "RC-" plus 6 hex characters: 16,777,216 of them. That
    # is plenty against someone guessing at one person's code, and not
    # remotely enough against someone walking the whole space -- measured
    # unthrottled at about 6 lookups a second from a single host with no
    # concurrency, which is days, not centuries.
    #
    # Finding a live code is not nothing: add_friendship() is mutual and
    # asks nobody, so a hit puts the guesser in a stranger's friends list
    # and the stranger in theirs. (It leaks no contact details -- /api/friends
    # returns id and name only, verified -- but it is still unwanted contact.)
    #
    # Counted per account and only on MISSES, so ordinary use never trips it,
    # and combined with the signup throttle an attacker needs a new account
    # per 30 guesses.
    throttle_key = f"friendcode:{user['id']}"
    allowed, retry_after = auth_throttle_check(
        throttle_key, FRIEND_CODE_LOOKUP_LIMIT, FRIEND_CODE_LOOKUP_WINDOW, int(time.time())
    )
    if not allowed:
        return jsonify({
            "ok": False,
            "error": f"Too many friend codes tried. Please wait "
                     f"{_friendly_wait(retry_after)} and try again.",
        }), 429

    other = get_user_by_friend_code(code)
    if not other:
        auth_throttle_record(throttle_key, FRIEND_CODE_LOOKUP_WINDOW, int(time.time()))
        return jsonify({"ok": False, "error": "No user found with that code."}), 404
    if other["id"] == user["id"]:
        return jsonify({"ok": False, "error": "That's your own code."}), 400
    # A block has to survive a friend request from either side, or blocking
    # someone would be undone the moment they sent their code again. The
    # message is deliberately the same one an unknown code gets: telling the
    # sender "you are blocked" is itself a channel back to them.
    if other["id"] in hidden_user_ids(user["id"]):
        return jsonify({"ok": False, "error": "No user found with that code."}), 404
    add_friendship(user["id"], other["id"])
    return jsonify({"ok": True, "friend": {"id": other["id"], "name": other["name"]}})


# ---------- Safety: blocking and reporting ----------
# App Store Guideline 1.2 asks for three things wherever one user can see
# content another user wrote. Display names on the global leaderboards are
# exactly that, so RepCheck needs all three:
#
#   1. filter objectionable material    -> name_filter.py, at the point a name
#                                          is set (signup and rename)
#   2. report offensive content         -> /api/safety/report, below
#   3. block abusive users              -> /api/safety/block, below
#
# A block hides both accounts from each other everywhere a name is shown:
# both leaderboards, the friends list, and the add-by-code flow. See
# database.hidden_user_ids for why it is read in both directions.


def _target_user(payload):
    """The account a safety action names, or None. Ids are not secret -- the
    leaderboards already hand them out -- but a row is only written for an
    account that actually exists, so a bad client cannot fill these tables."""
    try:
        target_id = int(payload.get("user_id"))
    except (TypeError, ValueError):
        return None
    return get_user_by_id(target_id)


@app.route("/api/safety/blocks", methods=["GET"])
def api_safety_blocks():
    """The accounts this user has blocked, for the Settings list that undoes
    it. Never who has blocked THEM -- that is not theirs to see."""
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    return jsonify({
        "ok": True,
        "blocked": [
            {"id": row["id"], "name": row["name"]} for row in get_blocked_accounts(user["id"])
        ],
    })


@app.route("/api/safety/block", methods=["POST"])
def api_safety_block():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    other = _target_user(request.get_json(silent=True) or {})
    if not other:
        return jsonify({"ok": False, "error": "That account no longer exists."}), 404
    if other["id"] == user["id"]:
        return jsonify({"ok": False, "error": "You can't block yourself."}), 400
    block_user(user["id"], other["id"])
    _track_feature("block_user")
    # Deliberately does NOT echo the name back. _target_user() accepts any id
    # (they are not secret -- the leaderboards hand them out), but replying
    # with the display name would turn this into an oracle that walks id 1..N
    # and reads the name of every account, including ones that have never
    # appeared on any board. The client already knows the name it just acted
    # on, so it loses nothing.
    return jsonify({"ok": True, "blocked": {"id": other["id"]}})


@app.route("/api/safety/block", methods=["DELETE"])
def api_safety_unblock():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    payload = request.get_json(silent=True) or {}
    try:
        target_id = int(payload.get("user_id"))
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Which account?"}), 400
    # Deliberately not gated on the account still existing: an account that
    # was deleted after being blocked leaves a row that should still be
    # removable rather than stuck in the list forever.
    unblock_user(user["id"], target_id)
    return jsonify({"ok": True})


@app.route("/api/safety/report", methods=["POST"])
def api_safety_report():
    """Record a report for review, and block the reported account in the same
    step. Reporting someone you must then separately block is a worse
    experience than it looks: the thing you objected to stays on your screen
    until you take a second action."""
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    payload = request.get_json(silent=True) or {}
    other = _target_user(payload)
    if not other:
        return jsonify({"ok": False, "error": "That account no longer exists."}), 404
    if other["id"] == user["id"]:
        return jsonify({"ok": False, "error": "You can't report yourself."}), 400

    reason = (payload.get("reason") or "other").strip()
    if reason not in REPORT_REASONS:
        reason = "other"
    create_content_report(user["id"], other["id"], reason)
    block_user(user["id"], other["id"])
    _track_feature("report_user")
    # No name in the reply -- same oracle reasoning as the block route above.
    return jsonify({"ok": True, "blocked": {"id": other["id"]}})


@app.route("/api/ai-report", methods=["POST"])
def api_ai_report():
    """Report one AI chat reply (Guideline 4.7.1: a hosted chatbot needs the
    same reporting as user content). The reply text comes from the client
    because the conversation is only stored on the user's own devices; it is
    reviewed on /admin/reports alongside reports against accounts."""
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    payload = request.get_json(silent=True) or {}
    reply_text = str(payload.get("reply") or "").strip()
    if not reply_text:
        return jsonify({"ok": False, "error": "Nothing to report."}), 400
    report_id = create_ai_report(
        user["id"],
        str(payload.get("feature") or "").strip(),
        str(payload.get("reason") or "").strip(),
        reply_text,
    )
    if not report_id:
        return jsonify({"ok": False, "error": "You have too many reports waiting for review."}), 429
    _track_feature("report_ai_reply")
    return jsonify({"ok": True})


# Same ADMIN_EMAILS / 404 gate as the other admin views: this one exists so
# the 24-hour response time promised to reporters is something an actual
# person can act on, rather than rows nobody ever reads.
@app.route("/admin/reports", methods=["GET"])
def admin_reports():
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)
    return render_template(
        "admin_reports.html", reports=get_open_reports(), ai_reports=get_open_ai_reports()
    )


@app.route("/admin/reports/<int:report_id>/reset-name", methods=["POST"])
def admin_report_reset_name(report_id):
    """Act on a report, not just file it: the display name is the only thing
    one user writes that others see, so replacing it removes the offending
    content everywhere it appears (leaderboards, friends) in one step."""
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)
    reset_reported_name(report_id)
    return redirect(url_for("admin_reports"))


@app.route("/admin/ai-reports/<int:report_id>/handled", methods=["POST"])
def admin_ai_report_handled(report_id):
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)
    mark_ai_report_handled(report_id)
    return redirect(url_for("admin_reports"))


@app.route("/admin/reports/<int:report_id>/handled", methods=["POST"])
def admin_report_handled(report_id):
    user = current_user()
    if not user or (user.get("email") or "").lower() not in ADMIN_EMAILS:
        abort(404)
    mark_report_handled(report_id)
    return redirect(url_for("admin_reports"))


# ---------- Streak activity ----------
@app.route("/api/activity/dates", methods=["GET"])
def api_activity_dates():
    """Days this account did something that's only recorded server-side --
    challenge attempts above all, plus form analyses, HYROX races and
    check-in photos. static/streak.js merges these into its local activity
    log once per session, which is what lets a streak survive switching
    devices and lets history from before the local log existed still count.

    Read-only and per-user; tz_offset_minutes just buckets UTC timestamps
    into the caller's own calendar days (see get_activity_dates)."""
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    dates = get_activity_dates(user["id"], request.args.get("tz_offset_minutes", 0))
    return jsonify({"ok": True, "dates": dates})


# ---------- Challenges ----------
@app.route("/api/challenges", methods=["GET"])
def api_challenges():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    return jsonify({"ok": True, "challenges": get_visible_challenges(user["id"]), "me": user["id"]})


# Fixed reference date so the rotation is stable across restarts and for
# every user at once — no per-user/per-challenge state needed, "today's
# exercise" is just a pure function of the calendar date. Cycles through
# CHALLENGE_EXERCISES in its declared order (push-ups -> sit-ups ->
# pull-ups -> push-ups -> ...), forever.
_CHALLENGE_ROTATION_EPOCH = date(2026, 1, 1)
_CHALLENGE_ROTATION_ORDER = list(CHALLENGE_EXERCISES.keys())


def get_todays_challenge_exercise():
    days_since_epoch = (date.today() - _CHALLENGE_ROTATION_EPOCH).days
    return _CHALLENGE_ROTATION_ORDER[days_since_epoch % len(_CHALLENGE_ROTATION_ORDER)]


@app.route("/api/challenges", methods=["POST"])
def api_challenges_create():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    at_limit = _over_user_limit("challenges", user["id"])
    if at_limit:
        return at_limit
    # The exercise is no longer a user choice -- one exercise rotates in
    # per day for everybody, so there's nothing to read from the request
    # body anymore.
    exercise = get_todays_challenge_exercise()
    if has_submitted_today(user["id"], exercise):
        return jsonify({
            "ok": False,
            "error": "You've already recorded today's attempt — come back tomorrow.",
            "limitReached": True,
        }), 429
    challenge_id = create_challenge(user["id"], exercise)
    return jsonify({"ok": True, "id": challenge_id, "exercise": exercise})


@app.route("/api/challenges/today", methods=["GET"])
def api_challenges_today():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    exercise = get_todays_challenge_exercise()
    return jsonify({
        "ok": True,
        "exercise": exercise,
        "label": CHALLENGE_EXERCISES[exercise]["label"],
        "attempted": has_submitted_today(user["id"], exercise),
    })


@app.route("/api/challenges/<int:challenge_id>/submit", methods=["POST"])
def api_challenge_submit(challenge_id):
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not _has_ai_consent(user):
        return _ai_consent_refusal()
    challenge = get_challenge(challenge_id)
    if not challenge:
        return jsonify({"ok": False, "error": "Challenge not found."}), 404
    # Re-checked here (on top of the check in api_challenges_create) in case
    # the record modal was left open across a day boundary, or another tab
    # already used up today's attempt for this exercise in the meantime.
    if has_submitted_today(user["id"], challenge["exercise"]):
        return jsonify({
            "ok": False,
            "error": "You've already recorded an attempt for this exercise today — try again tomorrow.",
            "limitReached": True,
        }), 429

    file = request.files.get("video")
    if not file or not file.filename:
        return jsonify({"ok": False, "error": "No video uploaded."}), 400
    # RECORDED_EXTENSIONS is allowed here on top of ALLOWED_EXTENSIONS
    # because the in-app recorder uses MediaRecorder, which produces
    # video/webm in every major browser — the old check only allowed
    # upload-from-file extensions, so every in-app recorded attempt was
    # rejected before it ever reached the rep counter.
    ext = Path(secure_filename(file.filename)).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS | RECORDED_EXTENSIONS:
        return jsonify({"ok": False, "error": "Unsupported video format."}), 400

    raw_path = UPLOAD_DIR / f"challenge_{challenge_id}_{user['id']}_{uuid.uuid4().hex}{ext}"
    trimmed_path = raw_path.with_name(raw_path.stem + "_25s.mp4")
    file.save(raw_path)
    try:
        result = analyze_reps(raw_path, challenge["exercise"], trimmed_path=trimmed_path)
    except RepCountError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    except Exception:
        # Anything else here is an internal failure (e.g. a raw Gemini SDK
        # error) whose message is developer jargon, not something a user
        # can act on -- log it for debugging but never surface it raw, same
        # reasoning as RepCountError's use in video_trimmer.py.
        traceback.print_exc()
        return jsonify({"ok": False, "error": "An error has occurred. Please record again."}), 500
    finally:
        # The clips only exist to be counted — don't hoard user videos.
        for p in (raw_path, trimmed_path):
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass

    save_submission(challenge_id, user["id"], result["reps"], result["notes"])
    _track_feature("challenge_submission")
    rejected = result.get("rejected", 0)
    return jsonify({
        "ok": True,
        "exercise": challenge["exercise"],   # so the result screen names the movement
        "reps": result["reps"],              # valid reps, counted toward the leaderboard
        "rejected": rejected,
        "total": result["reps"] + rejected,  # every attempt detected, valid or not
        "notes": result["notes"],
    })


@app.route("/api/leaderboard", methods=["GET"])
def api_leaderboard():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    scope = request.args.get("scope", "friends")
    limit = request.args.get("limit", type=int)

    if scope == "global":
        user_ids = None
    else:
        friend_ids = [f["id"] for f in get_friends(user["id"])]
        user_ids = [user["id"]] + friend_ids

    # Ranked by total reps accumulated across every exercise combined
    # (push-ups + sit-ups + pull-ups all feed the same running total) --
    # see get_total_reps_leaderboard's docstring. Always fetched
    # unlimited so "my rank" is correct even when it falls outside
    # whatever `limit` the caller wants displayed (e.g. rank 80 of 200 on
    # the global board, which a limit=50 list would never include).
    # Blocked accounts never appear, on either board, in either direction.
    all_rows = get_total_reps_leaderboard(
        user_ids=user_ids, exclude_ids=hidden_user_ids(user["id"])
    )
    my_rank = None
    for i, row in enumerate(all_rows):
        if row["user_id"] == user["id"]:
            my_rank = {"rank": i + 1, "total_reps": row["total_reps"], "name": row["name"]}
            break

    return jsonify({
        "ok": True,
        "scope": scope,
        "me": user["id"],
        "leaderboard": all_rows[:limit] if limit else all_rows,
        "totalEntries": len(all_rows),
        "myRank": my_rank,
    })


HYROX_GENDERS = {"men", "women"}
HYROX_CATEGORIES = {"open", "pro"}
HYROX_FORMATS = {"singles", "doubles"}
# Anything faster than this for a full race is not a real finish, rejected
# here so a bad client request cannot pollute the GLOBAL leaderboard.
#
# These are static/hyrox.js's FLAG_THRESHOLD_SECONDS, and the two must stay
# identical -- tests/test_hyrox_plausible_floor.py fails if they drift. The
# comment here used to claim they already matched. They did not: this was a
# flat 20 minutes against the client's 47-53, so a fabricated 20:00 was
# accepted and went straight to the top of the global board, ahead of an
# honest 57:30. Measured, with two accounts, before this was fixed.
#
# Per gender and format rather than one number, because doubles genuinely is
# faster -- two athletes split the stations -- so a flat floor set at the
# singles pace would reject real doubles results the app itself accepts
# locally. Category (open/pro) is deliberately not part of the key, matching
# the client.
HYROX_MIN_PLAUSIBLE_SECONDS = {
    "men|singles": 50 * 60,
    "women|singles": 53 * 60,
    "men|doubles": 47 * 60,
    "women|doubles": 51 * 60,
}


@app.route("/api/hyrox/history-entry", methods=["POST"])
def api_hyrox_history_entry():
    # Authoritative, synchronous "save one finished race" write path.
    # hyrox.js's saveHistory() previously only wrote to localStorage,
    # which the generic /api/sync/<key> route then re-sends as a whole-
    # blob PUT, fire-and-forget from the browser -- good enough for most
    # synced data, but it was the only path a finished race ever went
    # through, making it vulnerable to quietly vanishing if that write
    # raced with another save. finishRace() now calls this directly for
    # every race, so a time is only durably "saved" once the server has
    # actually confirmed it.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401

    payload = request.get_json(silent=True) or {}
    entry = payload.get("entry")
    if not isinstance(entry, dict) or not entry.get("id"):
        return jsonify({"ok": False, "error": "Invalid entry."}), 400

    history = append_hyrox_history_entry(user["id"], entry)
    return jsonify({"ok": True, "history": history})


@app.route("/api/hyrox/history-entry", methods=["DELETE"])
def api_hyrox_history_entry_delete():
    # Authoritative "remove one race" path -- counterpart to the POST
    # above. Needed as its own endpoint now that the generic /api/sync/<key>
    # route merges the HYROX history instead of overwriting it (see
    # database.py's MERGE_LOG_KEYS): a merge can only ever bring entries
    # back from an older stored copy, never remove one.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401

    payload = request.get_json(silent=True) or {}
    entry_id = payload.get("entry_id")
    if not entry_id:
        return jsonify({"ok": False, "error": "Invalid entry."}), 400

    history = remove_hyrox_history_entry(user["id"], str(entry_id))
    return jsonify({"ok": True, "history": history})


@app.route("/api/hyrox/results", methods=["POST"])
def api_create_hyrox_result():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    at_limit = _over_user_limit("hyrox_results", user["id"])
    if at_limit:
        return at_limit

    payload = request.get_json(silent=True) or {}
    gender = str(payload.get("gender") or "").strip()
    category = str(payload.get("category") or "").strip()
    format_ = str(payload.get("format") or "").strip()
    try:
        total_seconds = float(payload.get("total_seconds"))
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "Invalid time."}), 400

    if gender not in HYROX_GENDERS or category not in HYROX_CATEGORIES or format_ not in HYROX_FORMATS:
        return jsonify({"ok": False, "error": "Invalid gender, category, or format."}), 400
    floor = HYROX_MIN_PLAUSIBLE_SECONDS.get(f"{gender}|{format_}")
    if floor is None:
        return jsonify({"ok": False, "error": "Invalid gender, category, or format."}), 400
    if total_seconds < floor:
        return jsonify({"ok": False, "error": "That time isn't a plausible race finish."}), 400

    result_id = create_hyrox_result(user["id"], gender, category, format_, total_seconds)
    return jsonify({"ok": True, "id": result_id})


@app.route("/api/hyrox/leaderboard", methods=["GET"])
def api_hyrox_leaderboard():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401

    gender = request.args.get("gender", "")
    category = request.args.get("category", "")
    format_ = request.args.get("format", "")
    if gender not in HYROX_GENDERS or category not in HYROX_CATEGORIES or format_ not in HYROX_FORMATS:
        return jsonify({"ok": False, "error": "Invalid gender, category, or format."}), 400

    rows = get_hyrox_leaderboard(
        gender, category, format_, exclude_ids=hidden_user_ids(user["id"]),
        min_seconds=HYROX_MIN_PLAUSIBLE_SECONDS.get(f"{gender}|{format_}")
    )
    my_rank = None
    for i, row in enumerate(rows):
        if row["user_id"] == user["id"]:
            my_rank = {"rank": i + 1, "best_seconds": row["best_seconds"], "name": row["name"]}
            break

    return jsonify({
        "ok": True,
        "leaderboard": rows[:50],
        "totalEntries": len(rows),
        "me": my_rank,
    })


# ---------- Consent to AI processing (Guideline 5.1.2(i)) ----------
# Every feature that sends the user's content to Google Gemini -- food and
# progress photos, lift and challenge videos, chat messages, workout logs,
# body stats -- needs the user's explicit, informed consent first, and the
# user must be able to take it back. static/ai_consent.js asks before the
# first request leaves the device; these checks make the server refuse
# regardless, so a stale tab or a direct API call cannot skip the question.
AI_CONSENT_ERROR = (
    "AI features are off for your account. Turn them on in Settings, "
    "under AI features, to use this."
)


def _has_ai_consent(user):
    return bool(user and user.get("ai_consent_at"))


def _ai_consent_refusal():
    return jsonify({"ok": False, "needs_ai_consent": True, "error": AI_CONSENT_ERROR}), 403


@app.route("/api/ai-consent", methods=["POST"])
def api_ai_consent():
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    payload = request.get_json(silent=True) or {}
    granted = payload.get("granted") is True
    set_ai_consent(user["id"], granted)
    _track_feature("ai_consent_granted" if granted else "ai_consent_withdrawn")
    return jsonify({"ok": True, "granted": granted})


@app.route("/api/coach-chat", methods=["POST"])
def api_coach_chat():
    # Same reasoning as /api/analyze-food: every message must count against
    # an account, so no anonymous access.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not _has_ai_consent(user):
        return _ai_consent_refusal()

    payload = request.get_json(silent=True) or {}
    message = str(payload.get("message", "")).strip()
    history = payload.get("history") or []

    if not message:
        return jsonify({"ok": False, "error": "Message can't be empty."}), 400
    if not isinstance(history, list):
        return jsonify({"ok": False, "error": "Invalid history."}), 400

    blocked, retry = _rate_limit_blocked("ai_chat")
    if blocked:
        return jsonify({"ok": True, **_chat_limit_response(retry)})

    result = get_coach_reply(message, history)
    _rate_limit_record("ai_chat")
    _track_feature("coach_chat_message")
    return jsonify({
        "ok": True,
        "reply": result["reply"],
        "sources": result.get("sources", []),
        "limited": result["limited"],
        "retry_after_seconds": result["retry_after_seconds"],
    })


@app.route("/api/analyze-chat", methods=["POST"])
def api_analyze_chat():
    # Same reasoning as /api/analyze-food: every message must count against
    # an account, so no anonymous access.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not _has_ai_consent(user):
        return _ai_consent_refusal()

    payload = request.get_json(silent=True) or {}
    message = str(payload.get("message", "")).strip()
    history = payload.get("history") or []
    context = payload.get("context") or {}

    if not message:
        return jsonify({"ok": False, "error": "Message can't be empty."}), 400
    if not isinstance(history, list):
        return jsonify({"ok": False, "error": "Invalid history."}), 400
    if not isinstance(context, dict):
        return jsonify({"ok": False, "error": "Invalid context."}), 400

    blocked, retry = _rate_limit_blocked("ai_chat")
    if blocked:
        return jsonify({"ok": True, **_chat_limit_response(retry)})

    result = get_analysis_chat_reply(message, history, context)
    _rate_limit_record("ai_chat")
    _track_feature("analyze_chat_message")
    return jsonify({
        "ok": True,
        "reply": result["reply"],
        "sources": result.get("sources", []),
        "limited": result["limited"],
        "retry_after_seconds": result["retry_after_seconds"],
    })


@app.route("/api/workout-chat", methods=["POST"])
def api_workout_chat():
    # Same reasoning as /api/analyze-food: every message must count against
    # an account, so no anonymous access.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not _has_ai_consent(user):
        return _ai_consent_refusal()

    payload = request.get_json(silent=True) or {}
    message = str(payload.get("message", "")).strip()
    history = payload.get("history") or []
    context = payload.get("context") or {}

    if not message:
        return jsonify({"ok": False, "error": "Message can't be empty."}), 400
    if not isinstance(history, list):
        return jsonify({"ok": False, "error": "Invalid history."}), 400
    if not isinstance(context, dict):
        return jsonify({"ok": False, "error": "Invalid context."}), 400

    blocked, retry = _rate_limit_blocked("ai_chat")
    if blocked:
        return jsonify({"ok": True, **_chat_limit_response(retry)})

    result = get_workout_chat_reply(message, history, context)
    _rate_limit_record("ai_chat")
    _track_feature("workout_chat_message")
    return jsonify({
        "ok": True,
        "reply": result["reply"],
        "sources": result.get("sources", []),
        "limited": result["limited"],
        "retry_after_seconds": result["retry_after_seconds"],
    })


@app.route("/api/hyrox/analyze", methods=["POST"])
def api_hyrox_analyze():
    # This calls Gemini. It used to be reachable with no account at all, and
    # the only budget on it lived in the session cookie -- so anyone could
    # spend from this project's Gemini quota indefinitely just by not
    # sending a cookie. Verified against a running instance: an
    # unauthenticated POST returned a real generated analysis in 5.7s.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    if not _has_ai_consent(user):
        return _ai_consent_refusal()
    blocked, retry_after = _rate_limit_blocked("hyrox_analysis")
    if blocked:
        # The client already understands this shape (see hyrox_coach.py's
        # own limited branch), so an over-limit answer renders as a normal
        # message rather than an error.
        return jsonify({
            "ok": True,
            "overall": (
                f"You've analyzed {RATE_LIMITS['hyrox_analysis'][0]} races today. "
                f"Please check back in {_friendly_wait(retry_after)}."
            ),
            "overall_detail": [],
            "tips": [],
            "limited": True,
            "retry_after_seconds": retry_after,
        })
    payload = request.get_json(silent=True) or {}
    race = payload.get("race") or {}
    if not isinstance(race, dict):
        return jsonify({"ok": False, "error": "Invalid race."}), 400

    segments = race.get("segments")
    if not isinstance(segments, list) or not segments:
        return jsonify({"ok": False, "error": "Race has no segments to analyze."}), 400

    result = get_hyrox_race_analysis(race)
    # Spend the budget only once the call actually happened.
    if not result.get("limited"):
        _rate_limit_record("hyrox_analysis")
    _track_feature("hyrox_ai_analysis")
    return jsonify({
        "ok": True,
        "overall": result["overall"],
        "overall_detail": result["overall_detail"],
        "tips": result["tips"],
        "limited": result["limited"],
        "retry_after_seconds": result["retry_after_seconds"],
    })


def _optional_positive_float(value):
    """A body weight from the coaching profile, or None. Everything about
    that profile is optional here (the split wizard never asks for it, it
    just reuses it if it's there), so anything missing, non-numeric, or
    physically implausible is treated the same as "not provided" rather
    than failing the request -- a bad weight should cost the prompt one
    detail, not cost the user their plan."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if 20 <= number <= 500 else None


@app.route("/api/generate-split", methods=["POST"])
def api_generate_split():
    # This calls Gemini too, and had neither a login check nor any limit.
    # Verified against a running instance: an unauthenticated POST returned
    # a real AI-generated plan in 4.7s, which is a stranger spending this
    # project's Gemini quota on demand.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    blocked, retry_after = _rate_limit_blocked("split_generation")
    if blocked:
        return jsonify({
            "ok": False,
            "error": (
                f"You've built {RATE_LIMITS['split_generation'][0]} plans today. "
                f"Please check back in {_friendly_wait(retry_after)}."
            ),
            "limited": True,
            "retry_after_seconds": retry_after,
        }), 429
    payload = request.get_json(silent=True) or {}
    split_type = str(payload.get("split_type", "")).strip()
    days_per_week = payload.get("days_per_week")
    custom_days = payload.get("custom_days") or []
    # Free text the user typed themselves (e.g. "I want more mobility and
    # to gain muscle") -- steers day-type/exercise selection in
    # generate_split_plan(), never trusted as exercise names directly.
    goal = str(payload.get("goal") or "").strip()[:300]
    # "home" / "gym" / "hybrid" from the wizard's "Where do you usually
    # train?" question -- generate_split_plan() treats anything else
    # (missing, unrecognized) as no preference, same as before this
    # question existed.
    location = str(payload.get("location") or "").strip().lower()
    # Exercises the user hand-picked per custom day from the categorized
    # picker (see workouts.html's "plan your own split" flow) -- each
    # name is checked against the real library so nothing unvalidated
    # reaches the AI prompt or the fallback plan.
    valid_exercise_names = set(WORKOUT_EXERCISES)
    raw_custom_days_exercises = payload.get("custom_days_exercises")
    custom_days_exercises = None
    if isinstance(raw_custom_days_exercises, dict):
        custom_days_exercises = {}
        for label, names in raw_custom_days_exercises.items():
            if not isinstance(names, list):
                continue
            cleaned = [str(n) for n in names if str(n) in valid_exercise_names]
            if cleaned:
                custom_days_exercises[str(label)[:60]] = cleaned

    if split_type not in {"ppl", "upper_lower", "full_body", "bro_split", "custom", "ai_suggest"}:
        return jsonify({"ok": False, "error": "Unknown split type."}), 400
    try:
        days_per_week = int(days_per_week)
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "days_per_week must be a number."}), 400
    if not 1 <= days_per_week <= 7:
        return jsonify({"ok": False, "error": "days_per_week must be between 1 and 7."}), 400
    if split_type == "custom" and not custom_days:
        return jsonify({"ok": False, "error": "Please name at least one custom day."}), 400

    # "Let AI build it": the user never picked a split type, so the AI picks
    # one for them (see suggest_split_plan) from just their training days,
    # their goal in their own words, and whatever the coaching profile knows
    # about them. Every profile field is optional -- that profile is filled
    # in from a different part of the app, so a user can reach this wizard
    # having never opened it, and the plan still has to come out sensible.
    if split_type == "ai_suggest":
        if not _has_ai_consent(current_user()):
            return _ai_consent_refusal()
        gender = str(payload.get("gender") or "").strip().lower()
        gender = gender if gender in {"male", "female"} else None
        plan = suggest_split_plan(
            days_per_week,
            goal=goal,
            gender=gender,
            goal_weight_kg=_optional_positive_float(payload.get("goal_weight_kg")),
            current_weight_kg=_optional_positive_float(payload.get("current_weight_kg")),
            location=location,
        )
        _rate_limit_record("split_generation")
        _track_feature("split_ai_suggested")
        return jsonify({"ok": True, **plan})

    plan = generate_split_plan(split_type, days_per_week, custom_days, goal, custom_days_exercises, location)
    _rate_limit_record("split_generation")
    return jsonify({"ok": True, **plan})


@app.route("/api/coaching/body-fat-ranges", methods=["GET"])
def api_coaching_body_fat_ranges():
    # Defence in depth rather than a leak: these are static constants. But
    # the whole app is behind a login, and an endpoint that does not need to
    # be open should not be.
    if not current_user():
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    gender = request.args.get("gender", "male")
    ranges = FEMALE_BODY_FAT_RANGES if gender == "female" else MALE_BODY_FAT_RANGES
    return jsonify({"ok": True, "ranges": ranges})


def _validate_coaching_profile(payload):
    aspiration = payload.get("aspiration")
    gender = payload.get("gender")
    activity_level = payload.get("activity_level")
    protein_preference = payload.get("protein_preference")
    body_fat_range_id = payload.get("body_fat_range_id")
    # Defaults to "balanced" rather than requiring it, so older saved
    # profiles from before this question existed (no diet_preference in
    # their payload at all) keep working exactly as before instead of
    # failing validation.
    diet_preference = payload.get("diet_preference") or "balanced"

    if aspiration not in {"lose", "maintain", "gain"}:
        return None, "Please choose a goal: lose, maintain, or gain weight."
    if gender not in {"male", "female"}:
        return None, "Please choose a gender."
    if activity_level not in {"none", "cardio_only", "lift_only", "lift_and_cardio"}:
        return None, "Please choose an activity level."
    if protein_preference not in {"low_moderate", "moderate", "high", "highest"}:
        return None, "Please choose a protein intake level."
    if diet_preference not in {"balanced", "low_fat", "low_carb", "keto"}:
        return None, "Please choose a diet type."
    valid_range_ids = {r["id"] for r in (FEMALE_BODY_FAT_RANGES if gender == "female" else MALE_BODY_FAT_RANGES)}
    if body_fat_range_id not in valid_range_ids:
        return None, "Please choose a body type."
    try:
        weight_kg = float(payload.get("weight_kg"))
        # 35kg floor rather than a lower "technically possible" number --
        # below this the Katch-McArdle BMR/protein-per-kg-lean math this
        # profile feeds into stops producing safe, realistic targets, and
        # this app isn't built/reviewed for that population (e.g. children,
        # or a weight someone in eating-disorder recovery might enter).
        if not 35 <= weight_kg <= 300:
            raise ValueError
    except (TypeError, ValueError):
        return None, "Please enter a realistic weight of at least 35 kg."

    # Height is collected for the profile (and shown in the user's chosen
    # units); Katch-McArdle doesn't need it, so it's stored, not computed on.
    height_cm = None
    if payload.get("height_cm") is not None:
        try:
            height_cm = float(payload.get("height_cm"))
            if not 100 <= height_cm <= 250:
                raise ValueError
        except (TypeError, ValueError):
            return None, "Please choose a realistic height."

    # An explicit null has to mean "not supplied", exactly like an absent
    # key -- dict.get(key, default) only falls back when the key is MISSING,
    # so a payload carrying "loss_rate_pct": null returned None and
    # float(None) raised, failing the whole request. That is reachable in
    # normal use, not a theoretical edge: the client stores whichever rate
    # doesn't match the user's goal as null (see onboarding.js's
    # `w.aspiration === "lose" ? w.lossRatePct : null`) and always sends
    # both keys, so a profile that ever held null for the rate its current
    # goal needs could never complete a check-in -- every attempt 400'd
    # with a message about a rate the user was never asked to pick.
    raw_loss_rate = payload.get("loss_rate_pct")
    loss_rate_pct = None
    if aspiration == "lose":
        try:
            if raw_loss_rate is None:
                raw_loss_rate = LOSS_RATE_DEFAULT_PCT
            loss_rate_pct = float(raw_loss_rate)
            if not LOSS_RATE_MIN_PCT - 0.01 <= loss_rate_pct <= LOSS_RATE_MAX_PCT + 0.01:
                raise ValueError
        except (TypeError, ValueError):
            return None, "Please choose a realistic weekly weight loss rate."

    raw_gain_rate = payload.get("gain_rate_pct")
    gain_rate_pct = None
    if aspiration == "gain":
        try:
            if raw_gain_rate is None:
                raw_gain_rate = GAIN_RATE_DEFAULT_PCT
            gain_rate_pct = float(raw_gain_rate)
            if not GAIN_RATE_MIN_PCT - 0.01 <= gain_rate_pct <= GAIN_RATE_MAX_PCT + 0.01:
                raise ValueError
        except (TypeError, ValueError):
            return None, "Please choose a realistic weekly weight gain rate."

    return {
        "aspiration": aspiration,
        "gender": gender,
        "activity_level": activity_level,
        "protein_preference": protein_preference,
        "diet_preference": diet_preference,
        "body_fat_range_id": body_fat_range_id,
        "weight_kg": weight_kg,
        "height_cm": height_cm,
        "loss_rate_pct": loss_rate_pct,
        "gain_rate_pct": gain_rate_pct,
    }, None


@app.route("/api/coaching/calculate", methods=["POST"])
def api_coaching_calculate():
    # No secrets and no AI here, just arithmetic -- but it is server CPU any
    # stranger could spend, and its only caller is the onboarding wizard,
    # which is behind the login.
    if not current_user():
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    payload = request.get_json(silent=True) or {}
    profile, error = _validate_coaching_profile(payload)
    if error:
        return jsonify({"ok": False, "error": error}), 400

    targets = calculate_targets(profile)

    distribution = None
    if payload.get("distribution") == "weekly":
        training_days = set(payload.get("training_days") or [])
        distribution = distribute_weekly_calories(
            targets["calories"], targets["protein"], targets["fat"], targets["carbs"], training_days
        )

    return jsonify({"ok": True, "targets": targets, "distribution": distribution})


@app.route("/api/coaching/weekly-adjustment", methods=["POST"])
def api_coaching_weekly_adjustment():
    # Every other AI route already required an account. This one did not, so
    # anyone could make the server call Gemini, unmetered and anonymously.
    if not current_user():
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    # Unlike the other AI routes this one has a non-AI answer -- the
    # deterministic trend below -- so without consent it still completes the
    # check-in, it just never sends anything to Gemini.
    ai_allowed = _has_ai_consent(current_user())
    payload = request.get_json(silent=True) or {}
    profile, error = _validate_coaching_profile(payload)
    if error:
        return jsonify({"ok": False, "error": error}), 400

    current_targets = payload.get("current_targets")
    week_weight_entries = payload.get("week_weight_entries") or []
    week_calorie_days = payload.get("week_calorie_days") or []
    if not isinstance(current_targets, dict) or "calories" not in current_targets:
        return jsonify({"ok": False, "error": "Missing current_targets."}), 400

    # The deterministic trend calculation always runs first, both as the
    # anchor/fallback for the Gemini call below and as the answer on its
    # own if that call fails (see checkin_analyzer.py's module docstring).
    baseline = weekly_adjustment(profile, current_targets, week_weight_entries, week_calorie_days)

    photo_ids = payload.get("photo_ids") or []
    user = current_user()
    photo_files = []
    if photo_ids and user:
        for raw_id in photo_ids[:2]:  # front + back at most
            try:
                photo = get_progress_photo(int(raw_id))
            except (TypeError, ValueError):
                continue
            if not photo or photo["user_id"] != user["id"]:
                continue
            path = PROGRESS_PHOTOS_DIR / photo["filename"]
            if not path.exists():
                continue
            mime_type = mimetypes.guess_type(photo["filename"])[0] or "image/jpeg"
            photo_files.append((path.read_bytes(), mime_type))

    try:
        if not ai_allowed:
            raise CheckinAnalysisError("AI processing not consented to")
        ai_result = analyze_checkin(profile, current_targets, week_weight_entries, week_calorie_days, baseline, photo_files)
        adjustment = apply_calorie_delta(profile, current_targets, ai_result["delta"], ai_result["reason"])
    except CheckinAnalysisError:
        # Gemini call failed (no API key, hiccup, bad response) -- fall
        # back to the deterministic number rather than failing the whole
        # check-in the user just spent time completing.
        adjustment = baseline

    return jsonify({"ok": True, "adjustment": adjustment})


@app.route("/analyze", methods=["POST"])
def analyze():
    wants_json = "application/json" in request.headers.get("Accept", "")

    def fail(message):
        if wants_json:
            return jsonify({"ok": False, "error": message}), 400
        # This render used to omit exercise_icons, which is why index.html
        # carried a `| default({}, true)` guard on one of its libraries. The
        # page reads all of them from RepCheckLib now, so an error render and
        # a normal one can no longer disagree about what it got.
        return render_template(
            "index.html", active_nav="analyze", i18n_page="analyze", error=message
        )

    if not _has_ai_consent(current_user()):
        if wants_json:
            return _ai_consent_refusal()
        return fail(AI_CONSENT_ERROR)

    video_file = request.files.get("video")
    exercise = request.form.get("exercise", "").strip()

    if not video_file or video_file.filename == "":
        return fail("Please choose a video file.")

    if not exercise:
        return fail("Please choose an exercise.")

    suffix = Path(video_file.filename).suffix.lower()
    # Same split as the challenge route above: a clip from the in-app
    # recorder arrives as .webm (or .mp4 on iOS), which is accepted but not
    # listed in the error -- nobody uploading a file by hand has a .webm to
    # pick, and naming it would just make the message harder to act on.
    if suffix not in ALLOWED_EXTENSIONS | RECORDED_EXTENSIONS:
        return fail(f"Unsupported file type '{suffix}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}")

    blocked, retry = _rate_limit_blocked("workout_analysis")
    if blocked:
        limit = RATE_LIMITS["workout_analysis"][0]
        plural = "analysis" if limit == 1 else "analyses"
        return fail(f"You've used your {limit} workout {plural} for now — try again in {_friendly_wait(retry)}.")

    job_id = uuid.uuid4().hex[:12]
    safe_name = secure_filename(video_file.filename) or "upload"
    raw_path = UPLOAD_DIR / f"{job_id}_{safe_name}"
    trimmed_path = UPLOAD_DIR / f"{job_id}_trimmed{suffix}"

    video_file.save(raw_path)

    try:
        result = run_pipeline(raw_path, exercise, trimmed_path=trimmed_path)
        # Only count a use once the analysis actually succeeded, so a failed
        # Gemini call doesn't burn the user's one analysis for the day.
        _rate_limit_record("workout_analysis")
        _track_feature("workout_analysis")
        sections = split_feedback_sections(result["feedback"], result["overall_score"])

        # Model name / clip duration are useful for debugging but not
        # shown to the user — keep them in the server log only.
        app.logger.info(
            "Analyzed %s with %s: %.1fs clip, %s reps, %.1fs API call (%d attempt(s))",
            result["exercise_label"], result["model"],
            result["duration_seconds"], result["reps"],
            result["api_seconds"], result["api_attempts"],
        )

        # For a logged-in user the analysis (and the trimmed clip it was
        # run on) is kept so the history view can replay it -- the raw
        # upload is still always deleted (see the `finally` below).
        # Anonymous/local-only use has no account to store against, so
        # everything is deleted as before.
        user = current_user()
        new_result_id = None
        video_filename = None
        if user:
            try:
                video_filename = f"{user['id']}_{job_id}{suffix}"
                trimmed_path.replace(ANALYZE_VIDEOS_DIR / video_filename)
            except OSError:
                video_filename = None  # analysis still saves, just without a replayable clip
            new_result_id = save_analyze_result(
                user["id"], result["exercise_label"], result["overall_score"],
                result["stretch_score"], result["squeeze_score"], result["favored"],
                result["reps"], result["feedback"], video_filename,
            )
            # Bound disk use: drop this user's oldest history entries (and
            # their clips) beyond the newest ANALYZE_HISTORY_KEEP.
            for stale_name in prune_analyze_results(user["id"], keep=ANALYZE_HISTORY_KEEP):
                try:
                    (ANALYZE_VIDEOS_DIR / stale_name).unlink(missing_ok=True)
                except OSError:
                    pass

        # This instant is, for all practical purposes, this analysis's
        # created_at (the DB row was just inserted above) -- used by the
        # AI chat widget to scope its own per-analysis chat thread and
        # start its 24h prompting window (see analyze_chat_widget.js).
        new_result_created_at_ms = int(datetime.now(timezone.utc).timestamp() * 1000)

        if wants_json:
            return jsonify({
                "ok": True,
                "id": new_result_id,
                "created_at_ms": new_result_created_at_ms,
                "exercise_label": result["exercise_label"],
                "overall_score": result["overall_score"],
                "stretch_score": result["stretch_score"],
                "squeeze_score": result["squeeze_score"],
                "favored": result["favored"],
                "reps": result["reps"],
                "sections": sections,
                "feedback_text": result["feedback"],
                # Lets the AJAX result view lead with the clip, the same way
                # the server-rendered result.html and the history detail do.
                "video_url": (
                    url_for("analyze_video", result_id=new_result_id)
                    if new_result_id and video_filename else None
                ),
            })

        return render_template(
            "result.html",
            result_id=new_result_id,
            created_at_ms=new_result_created_at_ms,
            exercise_label=result["exercise_label"],
            overall_score=result["overall_score"],
            stretch_score=result["stretch_score"],
            squeeze_score=result["squeeze_score"],
            favored=result["favored"],
            reps=result["reps"],
            sections=sections,
            feedback_text=result["feedback"],
            tutorial_video_id=get_exercise_video(result["exercise_label"]),
            # Leads the results screen when the clip was kept (logged-in
            # users only -- anonymous runs delete it, and the stage falls
            # back to a flat field).
            video_url=(
                url_for("analyze_video", result_id=new_result_id)
                if new_result_id and video_filename else None
            ),
            active_nav="analyze",
            i18n_page="result",
        )
    except SystemExit as exc:
        return fail(str(exc))
    finally:
        raw_path.unlink(missing_ok=True)
        trimmed_path.unlink(missing_ok=True)


def _render_analyze_result_page(row):
    # Shared by every page that opens one stored analysis in the full
    # video-led result view (analyze_latest below, and
    # analyze_history_detail_page) -- kept in one place so the two can't
    # drift apart on which fields reach result.html.
    sections = split_feedback_sections(row["feedback_text"], row["overall_score"])
    return render_template(
        "result.html",
        result_id=row["id"],
        created_at_ms=_analyze_created_at_ms(row["created_at"]),
        exercise_label=row["exercise_label"],
        overall_score=row["overall_score"],
        stretch_score=row["stretch_score"],
        squeeze_score=row["squeeze_score"],
        favored=row["favored"],
        reps=row["reps"],
        sections=sections,
        feedback_text=row["feedback_text"],
        tutorial_video_id=get_exercise_video(row["exercise_label"]),
        # The clip the analysis ran on leads the results screen (see the
        # .an-stage block in style.css). None when it is no longer on disk
        # -- the layout falls back to a flat stage rather than a dead
        # <video> element.
        video_url=url_for("analyze_video", result_id=row["id"]) if _analyze_video_available(row) else None,
        active_nav="analyze",
        i18n_page="result",
    )


@app.route("/analyze/latest", methods=["GET"])
def analyze_latest():
    # Opens a user's most recent analysis result directly. This is a deep
    # link (bookmark, notification, shared URL) -- the UI itself links to
    # specific analyses via analyze_history_detail_page below, and to the
    # full list via analyze_history_page. Falls back to the upload page for
    # anyone who lands on it without a stored result (logged out, or never
    # analyzed anything yet), rather than erroring.
    user = current_user()
    if not user:
        return redirect(url_for("analyze_page"))
    row = get_latest_analyze_result(user["id"])
    if not row:
        return redirect(url_for("analyze_page"))
    return _render_analyze_result_page(row)


@app.route("/analyze/history", methods=["GET"])
def analyze_history_page():
    # The full log of every analysis this user has stored -- linked from
    # the "View full logs" pill next to the Analyze page's "Recent
    # analyses" strip. That strip already shows the same ANALYZE_HISTORY_KEEP
    # cap this page does (it renders every entry the API returns, no
    # further slicing), just as a horizontally-scrolling row of cards; this
    # page's value is a plain scrollable list that's actually easy to scan
    # past a handful of entries, not more history than the strip has. Either
    # way, nothing here goes beyond ANALYZE_HISTORY_KEEP: that's the
    # server-side cap this user's history is pruned to (see api_analyze()
    # above), so this page already shows everything that still exists.
    user = current_user()
    if not user:
        return redirect(url_for("analyze_page"))
    entries = get_analyze_results(user["id"], limit=ANALYZE_HISTORY_KEEP)
    return render_template(
        "analyze_history.html",
        entries=entries,
        exercise_icons=EXERCISE_ICONS,
        active_nav="analyze",
        i18n_page="analyzeHistory",
    )


@app.route("/analyze/history/<int:result_id>", methods=["GET"])
def analyze_history_detail_page(result_id):
    # Page-level counterpart to api_analyze_history_detail below: opens one
    # specific stored analysis in the full result view, linked from
    # analyze_history_page's list (a plain, bookmarkable URL, rather than
    # the JSON endpoint the "Recent analyses" strip fetches to swap the
    # result view in over AJAX without a page navigation).
    user = current_user()
    if not user:
        return redirect(url_for("analyze_page"))
    row = get_analyze_result(user["id"], result_id)
    if not row:
        return redirect(url_for("analyze_history_page"))
    return _render_analyze_result_page(row)


def _analyze_video_available(row):
    return bool(row.get("video_filename")) and (ANALYZE_VIDEOS_DIR / row["video_filename"]).exists()


def _analyze_created_at_ms(created_at_str):
    # analyze_results.created_at is stored as SQLite's datetime('now')
    # (UTC, "YYYY-MM-DD HH:MM:SS") -- converted to epoch ms here so the AI
    # chat widget can compare it against Date.now() client-side without
    # any date-string parsing of its own (see analyze_chat_widget.js's
    # 24h prompting-window lockout).
    dt = datetime.strptime(created_at_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1000)


@app.route("/api/nav-state", methods=["GET", "POST"])
def api_nav_state():
    """One line in the server log saying whether in-place navigation is on.

    Built because there was no other way to find out. static/pagenav.js
    replaces the tab bar's page loads with an in-place swap, and every way it
    can decline to do that -- an unsupported browser, a missing element, a
    thrown error -- is silent by design: the tabs simply stay ordinary links
    and everything still works. That is the right behaviour and it is
    untraceable, and on a phone there is no console to ask.

    A screen recording (slop.mp4) showed the iPhone app still doing full page
    loads on every tab tap, an hour after the swap layer went live, with the
    correct scripts served on the page. Which of the bail-outs fired -- or
    whether pagenav.js threw on that WebKit -- could not be determined from
    here at all. So the page says which, once per load, and the answer lands
    in the Render logs where it can be read without touching the phone.

    POST as well as GET, and that is not decoration: the page sends this with
    navigator.sendBeacon, which is a POST. GET-only answered 405 and the
    report never arrived -- silence that looks exactly like "the phone never
    reported", which is the one answer this endpoint must never give by
    accident. Caught by running it, not by reading it.

    Deliberately minimal: no user id, no page, no body. The state string is
    capped and stripped of newlines so a log line stays a log line.
    """
    # Logged in only. It writes a line to the server log on every call, and
    # the only thing that sends it is pagenav.js, which ships in base.html --
    # i.e. app pages, all of which are already behind the login. Open, it is
    # a free way for a stranger to write to the logs this app is diagnosed
    # from.
    if not current_user():
        return ("", 401)
    state = (request.args.get("s") or "")[:120]
    state = re.sub(r"[^\x20-\x7e]", "", state).strip() or "unknown"
    # The iOS shell is the case this exists for; a desktop browser hitting it
    # is noise worth telling apart at a glance.
    #
    # Matched on the platform, not on an app name: Capacitor does not put one
    # in the user agent unless appendUserAgent is configured, and it is not --
    # so the first version of this check labelled the phone "browser" and
    # nearly sent the whole investigation back to the start. iPad included
    # because iPadOS is the same shell.
    ua = request.headers.get("User-Agent", "")
    agent = "ios" if ("iPhone" in ua or "iPad" in ua) else "other"
    # warning, not info: under gunicorn the app logger's effective level
    # leaves INFO on the floor, so the line is written and then dropped and
    # the logs stay empty -- which reads as "the phone never reported", the
    # exact wrong answer. Verified against production, not assumed: a probe
    # logged at INFO never appeared, and every other log call in this file is
    # a warning for the same reason.
    app.logger.warning("NAV_STATE %s agent=%s", state, agent)
    return ("", 204)


@app.route("/api/analyze/history", methods=["GET"])
def api_analyze_history():
    # The Analyze page's "Recent analyses" strip for logged-in users:
    # every stored analysis, newest first, each openable in full via
    # /api/analyze/history/<id> below.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    entries = [
        {
            "id": row["id"],
            "exercise_label": row["exercise_label"],
            "overall_score": row["overall_score"],
            "reps": row["reps"],
            "created_at": row["created_at"],
            "has_video": _analyze_video_available(row),
        }
        for row in get_analyze_results(user["id"], limit=ANALYZE_HISTORY_KEEP)
    ]
    return jsonify({"ok": True, "entries": entries})


@app.route("/api/analyze/history/<int:result_id>", methods=["GET"])
def api_analyze_history_detail(result_id):
    # One stored analysis in the exact shape the fresh-analysis JSON uses
    # (scores + pre-split sections + raw feedback), plus a video_url when
    # the clip it was run on is still on disk, so the client can render it
    # with the same result view.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    row = get_analyze_result(user["id"], result_id)
    if not row:
        return jsonify({"ok": False, "error": "Not found."}), 404
    return jsonify({
        "ok": True,
        "id": row["id"],
        "exercise_label": row["exercise_label"],
        "overall_score": row["overall_score"],
        "stretch_score": row["stretch_score"],
        "squeeze_score": row["squeeze_score"],
        "favored": row["favored"],
        "reps": row["reps"],
        "sections": split_feedback_sections(row["feedback_text"], row["overall_score"]),
        "feedback_text": row["feedback_text"],
        "created_at": row["created_at"],
        "created_at_ms": _analyze_created_at_ms(row["created_at"]),
        "video_url": url_for("analyze_video", result_id=row["id"]) if _analyze_video_available(row) else None,
    })


@app.route("/analyze/video/<int:result_id>", methods=["GET"])
def analyze_video(result_id):
    # Serves the trimmed clip an analysis was run on. Owner-checked, same
    # rule as /api/checkin/photo/<id> -- these files are never exposed via
    # a public static route. conditional=True enables HTTP Range requests,
    # which video elements need for seeking.
    user = current_user()
    if not user:
        return jsonify({"ok": False, "error": "Not logged in."}), 401
    row = get_analyze_result(user["id"], result_id)
    if not row or not row.get("video_filename"):
        return jsonify({"ok": False, "error": "Not found."}), 404
    path = ANALYZE_VIDEOS_DIR / row["video_filename"]
    if not path.exists():
        return jsonify({"ok": False, "error": "Not found."}), 404
    return send_file(path, conditional=True)


if __name__ == "__main__":
    # host="0.0.0.0" makes this reachable from other devices on the same
    # Wi-Fi network, not just this machine, at http://<this-pc's-LAN-IP>:5000
    #
    # HTTPS via ssl_context="adhoc" was tried here to enable the in-app
    # live-camera features (barcode/QR scanning need getUserMedia, which
    # requires a secure context off of localhost) -- reverted back to
    # plain HTTP because the self-signed cert's browser trust warning was
    # too much friction. Those camera features are commented out in
    # nutrition.html/friends.html to match (they fall back to photo
    # upload / manual entry instead, both of which work fine over plain
    # HTTP). Re-enable both together if camera scanning comes back:
    # app.run(host="0.0.0.0", port=5000, debug=True, ssl_context="adhoc")
    #
    # threaded=True matters beyond just responsiveness: the onboarding
    # wizard's save() fires several background saves (profile, nutrition
    # goals, split plan) right before navigating to a brand-new page that
    # itself needs an immediate response from this same server. Without
    # threading, Flask's dev server can only handle one request at a time,
    # so that in-flight burst could get starved by the next page's own
    # requests (or vice versa) — this was silently dropping some of the
    # onboarding saves, leaving onboarding_completed=1 with no profile or
    # split plan actually persisted, which then also made the app think
    # onboarding was already done next time (so it never re-asked to fix
    # itself either).
    # Port is env-overridable because the port was hardcoded and every git
    # worktree of this repo runs the SAME app.py -- so a second worktree
    # silently bound 5000 alongside the first instead of failing loudly
    # (Windows allows the duplicate bind; the OS then picks which process
    # answers). Each worktree carries its OWN repcheck.db, so requests
    # landed on an app whose database didn't have your account: you appear
    # logged out at random, saved data seems to vanish, and a check-in
    # can't complete because the session/profile it needs lives in the
    # other database. Set PORT=5050 (etc.) when running a worktree.
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=True, threaded=True)
