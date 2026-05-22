from flask import Blueprint, request, jsonify, session
from models import db, Log, Activity
from auth_middleware import login_required, role_required
from utils.datetime_utils import now_ist, now_ist_naive, ensure_ist
from utils.session_tracking import close_stale_sessions
from sqlalchemy import text
from datetime import datetime, timezone

logs_bp = Blueprint('logs', __name__)


def _attach_idle_times(logs):
    usernames = {
        (log.username or "").strip().lower()
        for log in logs
        if (log.username or "").strip()
    }

    if not usernames:
        return [log.to_dict() for log in logs]

    idle_activities = (
        Activity.query.filter(
            db.func.lower(Activity.username).in_(usernames),
            Activity.idle_time.isnot(None),
            Activity.idle_time > 0,
        )
        .order_by(Activity.created_at.asc())
        .all()
    )

    activity_map = {}
    for activity in idle_activities:
        key = (activity.username or "").strip().lower()
        activity_map.setdefault(key, []).append(activity)

    enriched_logs = []

    for log in logs:
        serialized = log.to_dict()
        username_key = (log.username or "").strip().lower()
        session_start = ensure_ist(log.login_time)
        session_end = ensure_ist(log.logout_time)
        total_idle_time = 0

        if session_start and username_key in activity_map:
            if session_end:
                # Closed session: only count idle within [login, logout]
                for activity in activity_map[username_key]:
                    activity_time = ensure_ist(activity.created_at)
                    if activity_time and session_start <= activity_time <= session_end:
                        total_idle_time += activity.idle_time or 0
            else:
                # Open session (no logout yet): only count idle on the same day
                session_date = session_start.date()
                for activity in activity_map[username_key]:
                    activity_time = ensure_ist(activity.created_at)
                    if activity_time and activity_time.date() == session_date and activity_time >= session_start:
                        total_idle_time += activity.idle_time or 0

        serialized["idle_time"] = total_idle_time
        enriched_logs.append(serialized)

    return enriched_logs

@logs_bp.route("/logs", methods=["GET"])
@logs_bp.route("/admin/logs", methods=["GET"])
@login_required
def get_all_logs():
    """Fetch all activity logs. Requires login."""
    try:
        close_stale_sessions()
        latest_only = request.args.get("latest", "").lower() in {"1", "true", "yes"}
        role_filter = request.args.get("role", "").strip()

        if latest_only:
            logs = Log.query.from_statement(text("""
                SELECT l.*
                FROM logs l
                WHERE l.username IS NOT NULL
                  AND l.username <> ''
                  AND l.id = (
                      SELECT l2.id
                      FROM logs l2
                      WHERE l2.username = l.username
                      ORDER BY COALESCE(l2.login_time, l2.logout_time, l2.created_at) DESC, l2.id DESC
                      LIMIT 1
                  )
                ORDER BY COALESCE(l.login_time, l.logout_time, l.created_at) DESC, l.id DESC
            """)).all()
        else:
            query = Log.query
            if role_filter:
                query = query.filter(Log.role.ilike(role_filter))
            logs = query.order_by(
                db.func.coalesce(Log.login_time, Log.logout_time, Log.created_at).desc()
            ).all()

        return jsonify(_attach_idle_times(logs)), 200
    except Exception as e:
        print(f"DEBUG: Error fetching logs: {e}")
        return jsonify({"error": "Failed to fetch logs."}), 500

@logs_bp.route("/logs", methods=["POST"])
@login_required
def create_log():
    """Manually create a log entry."""
    data = request.json
    try:
        action = data.get("action", "No action specified")
        
        # Prevent frontend from duplicating native login/logout logs
        if action.lower() in {"login", "logout", "user logged in", "user logged out"}:
            return jsonify({"success": True, "message": "Action natively handled"}), 200

        # 1. Isolate User Session: Pull directly from Flask session, not the payload
        session_username = session.get("username")
        if not session_username:
            return jsonify({"error": "Unauthorized"}), 401

        # 2. Verify Intern vs Admin Identity
        from models import Admin, User
        user = Admin.query.filter_by(username=session_username).first() or \
               User.query.filter_by(username=session_username).first()

        role_to_log = getattr(user, 'role', session.get("role", "Intern"))
        designation = getattr(user, 'designation', '') or ''
        
        if not role_to_log or str(role_to_log).lower() == "user":
            role_to_log = "Intern"
        elif role_to_log:
            role_to_log = str(role_to_log).title()

        new_log = Log(
            login_time=datetime.now(timezone.utc).replace(tzinfo=None),
            username=session_username,
            email=getattr(user, 'email', data.get("email")),
            domain=getattr(user, 'domain', data.get("domain", "")),
            role=role_to_log,
            designation=designation or data.get("designation", ""),
            action=action
        )
        db.session.add(new_log)
        db.session.commit()
        return jsonify(new_log.to_dict()), 201
    except Exception:
        db.session.rollback()
        return jsonify({"error": "Failed to create log."}), 500

@logs_bp.route("/logs/clear", methods=["DELETE"])
@login_required
@role_required("superadmin")
def clear_all_logs():
    """Delete all log entries. Superadmin only."""
    try:
        db.session.query(Log).delete()
        db.session.commit()
        return jsonify({"message": "All logs cleared successfully"}), 200
    except Exception:
        db.session.rollback()
        return jsonify({"error": "Failed to clear logs."}), 500
