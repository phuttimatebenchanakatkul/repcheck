"""The website's launch-day modes (MOBILE_APP_PLAN.md, "Launch day").

Set by the SITE_MODE environment variable on Render:

- unset or empty: the website as it always was.
- "read_only": the final export is being taken. Every page still opens and the owner can still sign in and download
  /admin/export-db, but nothing a person does is saved: any request that would write is refused with 503, new accounts
  (signup, and a first Google or Apple sign-in) are refused, and the hourly purge and page-view counting stop, so the
  database the export copies is the database the app gets.
- "moved": the switchover is done. Every page is the "RepCheck has a new app" page (the old iOS app, which loads this
  site, shows it too); /api/* answers 410. The owner can still sign in and download /admin/export-db for the 30-day
  rollback window.

Anything else is a typo, and the app refuses to start: Render then keeps the release before it, which the deploy
STATUS shows (CLAUDE.md), instead of quietly running a mode nobody chose.
"""

import os

NORMAL = ""
READ_ONLY = "read_only"
MOVED = "moved"
MODES = (NORMAL, READ_ONLY, MOVED)

# What still works in read_only and moved: the static files and shared libraries the pages need, the owner's
# sign-in and sign-out, and the owner's export. Everything else is refused (read_only: writes) or replaced (moved).
ALWAYS_OPEN_ENDPOINTS = frozenset({
    "static", "library_asset", "admin_export_db",
    "auth.login_page", "auth.login", "auth.logout", "auth.native_complete",
    "auth.google_login", "auth.google_callback", "auth.apple_login", "auth.apple_callback",
})

# Requests that change nothing, so read_only lets them through.
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

READ_ONLY_MESSAGE = "RepCheck is moving to its new app. Your data is safe, but changes are paused and won't be saved."
NEW_ACCOUNTS_PAUSED = "New accounts are paused while RepCheck moves to its new app."
MOVED_MESSAGE = "RepCheck has a new app. Update RepCheck in the App Store to keep going."


class SiteModeError(RuntimeError):
    pass


def from_env(env=None):
    """The mode SITE_MODE names, or SiteModeError naming what was wrong."""
    value = (os.environ if env is None else env).get("SITE_MODE", "").strip().lower().replace("-", "_")
    if value not in MODES:
        raise SiteModeError(f"SITE_MODE must be empty, {READ_ONLY!r} or {MOVED!r}, not {value!r}")
    return value
