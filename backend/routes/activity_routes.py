# backend/routes/activity_routes.py

from flask import Blueprint, jsonify, request, session
from models import db, Activity, User, Admin
from config import Config
from utils.datetime_utils import now_ist, now_ist_iso, now_ist_naive, ensure_ist
from utils.session_tracking import close_user_session
from datetime import datetime, timedelta
from sqlalchemy import text
import json
import os
import base64
from auth_middleware import login_required

activity_bp = Blueprint('activity', __name__)


def get_actor_details(username, payload):
    actor = Admin.query.filter_by(username=username).first() or \
            User.query.filter_by(username=username).first()

    actual_role = getattr(actor, 'role', 'User')
    if not actual_role or str(actual_role).lower() == 'user':
        actual_role = 'Intern'
    elif actual_role:
        actual_role = str(actual_role).title()

    return {
        "email": getattr(actor, 'email', payload.get("email") or "system@gmail.com"),
        "domain": getattr(actor, 'domain', payload.get("domain") or "Agent"),
        "role": actual_role,
        "designation": getattr(actor, 'designation', payload.get("designation") or ""),
    }


def parse_client_datetime(value):
    if not value:
        return None

    if isinstance(value, datetime):
        return ensure_ist(value)

    text = str(value).strip()
    if not text or text.upper() == "NULL":
        return None

    normalized = text.replace(" ", "T")

    try:
        return ensure_ist(datetime.fromisoformat(normalized))
    except ValueError:
        pass

    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            return ensure_ist(datetime.strptime(text, fmt))
        except ValueError:
            continue

    return None


def get_event_time(metadata, *keys):
    for key in keys:
        parsed = parse_client_datetime(metadata.get(key))
        if parsed is not None:
            return parsed
    return now_ist()


@activity_bp.route("/activity", methods=["GET"])
@login_required
def get_activity():
    try:
        activities = Activity.query.order_by(Activity.id.desc()).all()
        return jsonify([activity.to_dict() for activity in activities]), 200
    except Exception:
        return jsonify({"error": "Failed to fetch activity."}), 500


@activity_bp.route("/activity", methods=["POST", "PATCH"])
@login_required
def save_activity():
    data = request.json or {}
    print("Incoming Activity:", data)

    # SECURITY FIX: Force username from server-side session to prevent "Super Admin" spoofing from React fallback
    session_username = session.get("username")
    username = session_username

    action = data.get("action")
    metadata = data.get("metadata") or {}

    if not username:
        return jsonify({"success": False, "error": "Unauthorized"}), 401
    
    try:
        screenshot_data = metadata.get("screenshot") or data.get("screenshot")
        file_path = None

        if screenshot_data:
            image_bytes = base64.b64decode(screenshot_data)
            os.makedirs(Config.SCREENSHOT_FOLDER, exist_ok=True)
            filename = f"{username}_{int(now_ist().timestamp())}.png"
            file_path = os.path.join(Config.SCREENSHOT_FOLDER, filename)

            with open(file_path, "wb") as f:
                f.write(image_bytes)

        if action == "login":
            actor_details = get_actor_details(username, data)
            login_time = get_event_time(metadata, "login_time", "timestamp")

            time_threshold = (now_ist_naive() - timedelta(seconds=10)).strftime('%Y-%m-%d %H:%M:%S')
            insert_query = text("""
                INSERT INTO activity (username, action, login_time, screenshot_path, created_at)
                SELECT :username, :action, :login_time, :screenshot_path, :created_at
                WHERE NOT EXISTS (
                    SELECT 1 FROM activity 
                    WHERE username = :username 
                    AND action = 'login' 
                    AND created_at >= :time_threshold
                )
            """)
            db.session.execute(insert_query, {
                "username": username,
                "action": "login",
                "login_time": login_time,
                "screenshot_path": file_path,
                "created_at": login_time,
                "time_threshold": time_threshold
            })

        elif action == "logout":
            actor_details = get_actor_details(username, data)
            logout_time = get_event_time(metadata, "logout_time", "timestamp")

            # ✅ FIXED: Use Activity model instead of Log
            last_login = Activity.query.filter(
                Activity.username == username,
                Activity.action == "login",
                Activity.logout_time == None
            ).order_by(Activity.id.desc()).first()

            if last_login:
                last_login.logout_time = logout_time.replace(tzinfo=None)

            time_threshold = (now_ist_naive() - timedelta(seconds=10)).strftime('%Y-%m-%d %H:%M:%S')
            insert_query = text("""
                INSERT INTO activity (username, action, logout_time, idle_time, screenshot_path, created_at)
                SELECT :username, :action, :logout_time, :idle_time, :screenshot_path, :created_at
                WHERE NOT EXISTS (
                    SELECT 1 FROM activity 
                    WHERE username = :username 
                    AND action = 'logout' 
                    AND created_at >= :time_threshold
                )
            """)
            db.session.execute(insert_query, {
                "username": username,
                "action": "logout",
                "logout_time": logout_time,
                "idle_time": metadata.get("idle_time"),
                "screenshot_path": file_path,
                "created_at": logout_time,
                "time_threshold": time_threshold
            })

        elif action == "idle_start":
            idle_start = get_event_time(metadata, "idle_start", "timestamp")

            idle_activity = Activity(
                username=username,
                action="idle",
                idle_time=None,
                activity_metadata=json.dumps({
                    "idle_start": idle_start.isoformat()
                }),
                created_at=idle_start
            )
            db.session.add(idle_activity)

        elif action == "idle_end":
            duration = data.get("duration") or metadata.get("duration")
            idle_start = metadata.get("idle_start")
            idle_end = get_event_time(metadata, "idle_end", "timestamp")

            last_idle = Activity.query.filter(
                Activity.username == username,
                Activity.action == "idle",
                Activity.idle_time == None
            ).order_by(Activity.id.desc()).first()

            payload_metadata = json.dumps({
                "idle_start": idle_start,
                "idle_end": idle_end.isoformat(),
                "duration": duration
            })

            if last_idle:
                last_idle.idle_time = duration
                last_idle.activity_metadata = payload_metadata
                last_idle.created_at = idle_end
            else:
                activity = Activity(
                    username=username,
                    action="idle",
                    idle_time=duration,
                    activity_metadata=payload_metadata,
                    created_at=idle_end
                )
                db.session.add(activity)

        elif action == "app_usage":
            event_time = get_event_time(metadata, "timestamp")

            activity = Activity(
                username=username,
                action="app_usage",
                app_url=data.get("app_url") or metadata.get("app_url"),
                created_at=event_time
            )
            db.session.add(activity)

        elif action == "screenshot":
            event_time = get_event_time(metadata, "timestamp")

            activity = Activity(
                username=username,
                action="screenshot",
                screenshot_path=file_path,
                created_at=event_time
            )
            db.session.add(activity)

        elif action == "heartbeat":
            event_time = get_event_time(metadata, "timestamp")

            # ✅ ADDED: Handle heartbeat action
            activity = Activity(
                username=username,
                action="heartbeat",
                created_at=event_time
            )
            db.session.add(activity)
            
            time_str = event_time.strftime('%Y-%m-%d %H:%M:%S')
            db.session.execute(
                text("UPDATE users SET status = 'Online', last_seen = :ts WHERE username = :uname AND status != 'Deactivated'"),
                {"ts": time_str, "uname": username}
            )
            db.session.execute(
                text("UPDATE admins SET status = 'Online', last_seen = :ts WHERE username = :uname AND status != 'Deactivated'"),
                {"ts": time_str, "uname": username}
            )

        db.session.commit()
        print(f"✅ Activity recorded: {action}")

        # ✅ Self-healing cleanup for concurrent race condition duplicates
        if action in {"login", "logout"}:
            recent_acts = Activity.query.filter_by(username=username, action=action).order_by(Activity.id.desc()).limit(5).all()
            if len(recent_acts) > 1:
                base_time = datetime.strptime(str(recent_acts[0].created_at)[:19], '%Y-%m-%d %H:%M:%S')
                for dup in recent_acts[1:]:
                    if dup.created_at:
                        dup_time = datetime.strptime(str(dup.created_at)[:19], '%Y-%m-%d %H:%M:%S')
                        if abs((base_time - dup_time).total_seconds()) < 5:
                            db.session.delete(dup)
                db.session.commit()

        return jsonify({"success": True}), 200

    except Exception as e:
        db.session.rollback()
        print("❌ ERROR in save_activity:", e)
        return jsonify({
            "success": False,
            "error": str(e)
        }), 500