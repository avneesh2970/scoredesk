from datetime import datetime, timedelta
from datetime import timezone

from models import Activity, Admin, Log, User, db
from utils.datetime_utils import IST


STALE_SESSION_SECONDS = 15 * 60
NO_HEARTBEAT_SESSION_SECONDS = 30 * 60
NEW_SESSION_GRACE_SECONDS = 5 * 60  # Do not close sessions younger than 5 minutes

def get_current_utc():
    return datetime.now(timezone.utc).replace(tzinfo=None)

def _parse_db_time(dt_val):
    if not dt_val:
        return None
    if isinstance(dt_val, str):
        try:
            return datetime.strptime(dt_val, '%Y-%m-%d %H:%M:%S')
        except ValueError:
            try:
                return datetime.fromisoformat(dt_val).replace(tzinfo=None)
            except ValueError:
                return None
    return dt_val.replace(tzinfo=None)

def parse_client_time(value):
    if not value:
        return get_current_utc()

    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value
        return value.astimezone(IST).replace(tzinfo=None)

    try:
        parsed = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        try:
            parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            return get_current_utc()

    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=IST)

    return parsed.astimezone(IST).replace(tzinfo=None)

def _find_actor(username, role=None):
    normalized_role = str(role or "").strip().lower()

    if normalized_role == "user":
        return User.query.filter_by(username=username).first()

    if normalized_role in {"superadmin", "admin", "mentor"}:
        return Admin.query.filter_by(username=username).first()

    return User.query.filter_by(username=username).first() or Admin.query.filter_by(username=username).first()

def _set_user_offline(username, role=None):
    user = _find_actor(username, role=role)
    if not user:
        return False

    user.status = "Offline"
    return True


def close_user_session(username, role=None, closed_at=None, action="logout",
                       commit=True, current_login_time=None):
    """
    Close the most recent open session for `username`.

    closed_at: the timestamp to record as logout_time for the OLD session.
               On auto-close (new login), pass 1 second BEFORE the new
               login_time so logout_time and the next login_time are never
               identical in the database.

    current_login_time: pass the login_time of the brand-new session so we
               skip it and only close the PREVIOUS open session. Without this,
               the query would grab the newly inserted row and stamp logout on
               it immediately, leaving the old session open forever.
    """
    if not username:
        return False

    if not _set_user_offline(username, role=role):
        return False

    close_time = parse_client_time(closed_at)

    # Build query for open sessions (no logout_time)
    query = Log.query.filter_by(username=username).filter(Log.logout_time == None)

    # KEY FIX: exclude the brand-new session row so we only find the previous one
    if current_login_time is not None:
        if isinstance(current_login_time, datetime):
            parsed_current = current_login_time.replace(tzinfo=None)
        else:
            parsed_current = _parse_db_time(current_login_time)

        if parsed_current:
            # Allow 5-second grace for tiny clock skew
            grace = timedelta(seconds=5)
            query = query.filter(
                db.or_(
                    Log.login_time == None,
                    Log.login_time < parsed_current - grace
                )
            )

    last_log = query.order_by(Log.login_time.desc()).first()

    if last_log:
        last_log.logout_time = close_time
        last_log.action = action
    else:
        # No previous open session found — nothing to close
        if commit:
            db.session.commit()
        return False

    if commit:
        db.session.commit()

    return True


def close_log_session(log, closed_at=None, action="logout"):
    if not log or log.logout_time is not None:
        return False

    username = (log.username or "").strip()
    if not username:
        return False

    _set_user_offline(username, role=log.role)
    log.logout_time = parse_client_time(closed_at)
    return True

def record_heartbeat(username, role=None, seen_at=None):
    if not username:
        return False

    seen_time = parse_client_time(seen_at)

    user = _find_actor(username, role=role)
    if user and user.status != "Deactivated":
        user.status = "Online"

    db.session.add(Activity(username=username, action="heartbeat", created_at=seen_time))
    
    from sqlalchemy import text
    time_str = seen_time.strftime('%Y-%m-%d %H:%M:%S')
    db.session.execute(
        text("UPDATE users SET status = 'Online', last_seen = :ts WHERE username = :uname AND status != 'Deactivated'"),
        {"ts": time_str, "uname": username}
    )
    db.session.execute(
        text("UPDATE admins SET status = 'Online', last_seen = :ts WHERE username = :uname AND status != 'Deactivated'"),
        {"ts": time_str, "uname": username}
    )
    
    db.session.commit()
    return True

def close_stale_sessions(
    stale_after_seconds=STALE_SESSION_SECONDS,
    no_heartbeat_after_seconds=NO_HEARTBEAT_SESSION_SECONDS,
):
    now = get_current_utc()
    cutoff = now - timedelta(seconds=stale_after_seconds)
    no_heartbeat_cutoff = now - timedelta(seconds=no_heartbeat_after_seconds)
    open_logs = Log.query.filter(Log.logout_time == None).all()
    closed_count = 0

    for log in open_logs:
        username = (log.username or "").strip()
        if not username:
            continue

        latest_heartbeat = Activity.query.filter(
            Activity.username == username,
            Activity.action == "heartbeat",
        ).order_by(Activity.created_at.desc()).first()

        login_time = _parse_db_time(log.login_time)

        # Never close a session that is younger than NEW_SESSION_GRACE_SECONDS
        if login_time and (now - login_time).total_seconds() < NEW_SESSION_GRACE_SECONDS:
            continue

        if not latest_heartbeat or not latest_heartbeat.created_at:
            # No heartbeat at all — only close if session is genuinely old
            if login_time and login_time <= no_heartbeat_cutoff:
                closed_at = login_time + timedelta(seconds=no_heartbeat_after_seconds)
                if close_log_session(log, closed_at=closed_at.isoformat(), action="logout"):
                    closed_count += 1
            continue

        latest_seen = _parse_db_time(latest_heartbeat.created_at)

        # If heartbeat is from BEFORE this login, treat it as no valid heartbeat
        # but only close if the session itself is old enough (no_heartbeat_cutoff)
        if login_time and latest_seen < login_time:
            if login_time <= no_heartbeat_cutoff:
                closed_at = login_time + timedelta(seconds=no_heartbeat_after_seconds)
                if close_log_session(log, closed_at=closed_at.isoformat(), action="logout"):
                    closed_count += 1
            continue

        # Heartbeat exists and is after login — only close if heartbeat is stale
        if latest_seen <= cutoff:
            if close_log_session(
                log,
                closed_at=latest_seen.isoformat(),
                action="logout",
            ):
                closed_count += 1

    if closed_count:
        db.session.commit()

    return closed_count