from flask import Blueprint, request, jsonify, session
from models import db, Admin, User, Log
from sqlalchemy import or_
from utils.datetime_utils import IST, now_ist_naive
from utils.session_tracking import close_user_session, record_heartbeat, parse_client_time
from sqlalchemy import text
from datetime import datetime, timezone, timedelta
import logging

auth_bp = Blueprint('auth_bp', __name__)

def _normalize_string(value, fallback=""):
    if value is None:
        return fallback
    text_value = str(value).strip()
    return text_value if text_value else fallback


def _get_user_log_domain(user):
    domain = _normalize_string(getattr(user, 'domain', None))
    designation = _normalize_string(getattr(user, 'designation', None))
    return domain or designation or "Unknown"


def _get_user_log_role(user):
    role = _normalize_string(getattr(user, 'role', None))
    if not role or role.lower() == 'user':
        # Default role depends on model type: Admins should map to 'Admin', others to 'Intern'
        try:
            from models import Admin as _Admin
            return 'Admin' if isinstance(user, _Admin) else 'Intern'
        except Exception:
            return 'Intern'
    return role.title()


def get_dynamic_status(last_seen):
    if last_seen is None:
        return 'Offline'

    if hasattr(last_seen, 'status'):
        if getattr(last_seen, 'status', None) == 'Deactivated':
            return 'Deactivated'
        return getattr(last_seen, 'status', 'Offline')

    try:
        if isinstance(last_seen, datetime):
            if last_seen.tzinfo is None:
                last_seen_dt = last_seen.replace(tzinfo=timezone.utc).astimezone(IST).replace(tzinfo=None)
            else:
                last_seen_dt = last_seen.astimezone(IST).replace(tzinfo=None)
        elif isinstance(last_seen, str) and last_seen.count(' ') == 1 and 'T' not in last_seen:
            cleaned = last_seen.split('.')[0].strip()
            last_seen_dt = datetime.strptime(cleaned, '%Y-%m-%d %H:%M:%S')
            last_seen_dt = last_seen_dt.replace(tzinfo=timezone.utc).astimezone(IST).replace(tzinfo=None)
        else:
            last_seen_dt = parse_client_time(last_seen)
    except Exception:
        return 'Offline'

    if not last_seen_dt:
        return 'Offline'

    elapsed_seconds = (now_ist_naive() - last_seen_dt).total_seconds()
    return 'Online' if elapsed_seconds <= 15 * 60 else 'Offline'


def _get_request_payload():
    if request.is_json:
        return request.get_json(silent=True) or {}
    if request.form:
        return request.form.to_dict()
    if request.data:
        raw_text = request.data.decode("utf-8", errors="ignore")
        if raw_text:
            try:
                from urllib.parse import parse_qs
                parsed = parse_qs(raw_text)
                return {key: values[-1] for key, values in parsed.items() if values}
            except Exception:
                return {}
    return {}


# =========================
# LOGIN
# =========================
@auth_bp.route('/login', methods=['POST'])
def login():
    data = request.get_json()

    if not data:
        return jsonify({"success": False, "message": "Request body must be JSON"}), 400

    identifier = data.get('username', '').strip() or data.get('email', '').strip()
    password = data.get('password', '').strip()
    requested_role = str(data.get("role", "")).strip().lower()

    if not identifier or not password:
        return jsonify({"success": False, "message": "Username and password are required"}), 400

    user = Admin.query.filter(
        or_(Admin.username == identifier, Admin.email == identifier)
    ).first()

    if user and not user.check_password(password):
        user = None

    if not user:
        user = User.query.filter(
            or_(User.username == identifier, User.email == identifier)
        ).first()

    if not user:
        return jsonify({"success": False, "message": "Invalid username or password"}), 401

    if not user.check_password(password):
        return jsonify({"success": False, "message": "Invalid username or password"}), 401

    if getattr(user, 'status', None) == "Deactivated":
        return jsonify({
            "success": False,
            "message": "Account is deactivated. Please contact administrator."
        }), 403

    # ── Timestamps ──────────────────────────────────────────────────────────
    current_time    = now_ist_naive()                       # new session login_time
    old_logout_time = current_time - timedelta(seconds=1)  # old session logout_time (T-1s)
    current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
    old_logout_str   = old_logout_time.strftime('%Y-%m-%d %H:%M:%S')

    print(f"\n========== LOGIN DEBUG for {identifier} ==========")
    print(f"  new login_time       : {current_time_str}")
    print(f"  old session logout   : {old_logout_str}  (1 second earlier)")

    try:
        normalized_role   = _get_user_log_role(user)
        normalized_domain = _get_user_log_domain(user)

        if not _normalize_string(getattr(user, 'role', None)) or str(user.role).strip().lower() == "user":
            # Preserve admin identity: if the DB row is an Admin, default to 'Admin', else 'Intern'
            if isinstance(user, Admin):
                user.role = "Admin"
                normalized_role = "Admin"
            else:
                user.role = "Intern"
                normalized_role = "Intern"
        if not _normalize_string(getattr(user, 'domain', None)) and _normalize_string(getattr(user, 'designation', None)):
            user.domain = _normalize_string(getattr(user, 'designation', None))

        # ── Deduplication check ──────────────────────────────────────────────
        is_duplicate   = False
        last_login_log = Log.query.filter_by(username=user.username, action="login").order_by(Log.id.desc()).first()
        if last_login_log and last_login_log.login_time:
            try:
                last_time_obj = datetime.strptime(str(last_login_log.login_time)[:19], '%Y-%m-%d %H:%M:%S')
                diff = abs((current_time.replace(tzinfo=None) - last_time_obj).total_seconds())
                print(f"  last login was {diff:.1f}s ago  (id={last_login_log.id}, logout={last_login_log.logout_time})")
                if diff < 15:
                    is_duplicate = True
                    print(f"  → DUPLICATE — skipping new log row")
            except Exception as ex:
                print(f"  dedup check error: {ex}")

        if not is_duplicate:
            # ── Step 1: show open sessions before we close anything ──────────
            open_before = Log.query.filter_by(username=user.username).filter(Log.logout_time == None).all()
            print(f"  open sessions BEFORE close: {[(l.id, str(l.login_time)) for l in open_before]}")

            # ── Step 2: close old session with T-1s logout_time ─────────────
            closed = close_user_session(
                user.username,
                role=user.role,
                closed_at=old_logout_str,         # ← 1 second BEFORE new login
                action="Auto-closed on new login",
                commit=False,
                current_login_time=current_time,  # ← exclude brand-new row
            )
            print(f"  close_user_session returned: {closed}")

            # ── Step 3: show open sessions after close ───────────────────────
            open_after = Log.query.filter_by(username=user.username).filter(Log.logout_time == None).all()
            print(f"  open sessions AFTER  close: {[(l.id, str(l.login_time)) for l in open_after]}")

            # ── Step 4: insert new session row ───────────────────────────────
            new_log = Log(
                login_time  = current_time,
                username    = user.username,
                email       = user.email,
                domain      = normalized_domain,
                role        = normalized_role,
                designation = _normalize_string(getattr(user, 'designation', 'N/A')) or "N/A",
                action      = "login"
            )
            db.session.add(new_log)
            print(f"  new Log row queued: login_time={current_time_str}")

        is_admin = isinstance(user, Admin)
        if is_admin:
            db.session.execute(
                text("UPDATE admins SET status = 'Online', last_seen = :ts WHERE username = :uname"),
                {"ts": current_time_str, "uname": user.username}
            )
        else:
            db.session.execute(
                text("UPDATE users SET status = 'Online', last_seen = :ts WHERE username = :uname"),
                {"ts": current_time_str, "uname": user.username}
            )

        user.status = "Online"
        db.session.commit()

        # ── Step 5: verify what actually landed in DB after commit ───────────
        last_two = Log.query.filter_by(username=user.username).order_by(Log.id.desc()).limit(2).all()
        print(f"  DB rows after commit:")
        for row in last_two:
            print(f"    id={row.id}  login={row.login_time}  logout={row.logout_time}  action={row.action}")
        print(f"========== END LOGIN DEBUG ==========\n")

    except Exception as e:
        db.session.rollback()
        logging.error(f"Authentication failure during login persistence: {e}")
        return jsonify({
            "success": False,
            "message": "Login failed while recording activity. Please try again."
        }), 500

    try:
        session.clear()
        session.permanent = True
        session["user_id"]    = user.id
        session["username"]   = user.username
        session["role"]       = user.role
        session["auth_table"] = "admins" if isinstance(user, Admin) else "users"
        session.modified = True
    except Exception as e:
        logging.error(f"Session setup error: {e}")
        return jsonify({"success": False, "message": "Session setup failed"}), 500

    return jsonify({
        "success": True,
        "message": "Login successful",
        "user": user.to_dict()
    }), 200


# =========================
# SESSION CHECK
# =========================
@auth_bp.route('/session', methods=['GET'])
def get_session():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"authenticated": False, "message": "No active session"}), 401

    role       = str(session.get("role", "")).strip().lower()
    auth_table = str(session.get("auth_table", "")).strip().lower()

    if auth_table == "admins":
        user = Admin.query.get(user_id)
    elif auth_table == "users":
        user = User.query.get(user_id)
    elif role in {"superadmin", "admin", "mentor"}:
        user = Admin.query.get(user_id)
    else:
        user = User.query.get(user_id)

    if not user:
        user = Admin.query.get(user_id) or User.query.get(user_id)

    if not user:
        session.clear()
        return jsonify({"authenticated": False, "message": "User not found"}), 401

    if getattr(user, "status", None) not in ["Deactivated", "Online"]:
        user.status = "Online"
        db.session.commit()

    if getattr(user, "status", None) != "Deactivated":
        record_heartbeat(user.username, role=user.role)

    return jsonify({"authenticated": True, "user": user.to_dict()}), 200


# =========================
# CLOSE SESSION
# =========================
@auth_bp.route('/session/close', methods=['POST'])
def close_session():
    data      = _get_request_payload()
    username  = session.get("username") or _normalize_string(data.get("username"))
    role      = session.get("role") or _normalize_string(data.get("role"))
    closed_at = data.get("closedAt") or data.get("logout_time") or data.get("timestamp")

    if not username:
        return jsonify({"success": False, "message": "Unauthorized"}), 401

    try:
        closed = close_user_session(
            username,
            role=role,
            closed_at=closed_at,
            action="Window Closed Logout",
        )
        return jsonify({"success": True, "closed": closed}), 200
    except Exception:
        db.session.rollback()
        return jsonify({"success": False, "message": "Server error while closing session"}), 500


# =========================
# HEARTBEAT
# =========================
@auth_bp.route('/heartbeat', methods=['POST'])
def dynamic_heartbeat():
    username = session.get("username")
    if not username:
        return jsonify({"success": False, "message": "Unauthorized"}), 401

    current_time = datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')

    def _execute_updates():
        db.session.execute(
            text("UPDATE users SET status = 'Online', last_seen = :ts WHERE username = :uname AND status != 'Deactivated'"),
            {"ts": current_time, "uname": username}
        )
        db.session.execute(
            text("UPDATE admins SET status = 'Online', last_seen = :ts WHERE username = :uname AND status != 'Deactivated'"),
            {"ts": current_time, "uname": username}
        )
        db.session.commit()

    try:
        _execute_updates()
        return jsonify({"success": True, "last_seen": current_time}), 200
    except Exception:
        db.session.rollback()
        try:
            dialect  = db.engine.dialect.name
            type_str = "TIMESTAMP" if dialect == "postgresql" else "DATETIME"
            try:
                db.session.execute(text(f"ALTER TABLE users ADD COLUMN last_seen {type_str} DEFAULT NULL"))
                db.session.commit()
            except Exception:
                db.session.rollback()
            try:
                db.session.execute(text(f"ALTER TABLE admins ADD COLUMN last_seen {type_str} DEFAULT NULL"))
                db.session.commit()
            except Exception:
                db.session.rollback()
            _execute_updates()
            return jsonify({"success": True, "last_seen": current_time}), 200
        except Exception:
            db.session.rollback()
            return jsonify({"success": False, "message": "Database error while updating heartbeat"}), 500


# =========================
# SESSION HEARTBEAT
# =========================
@auth_bp.route('/session/heartbeat', methods=['POST'])
def heartbeat():
    data     = _get_request_payload()
    username = session.get("username")
    role     = session.get("role")
    seen_at  = data.get("seenAt") or data.get("timestamp")

    if not username:
        return jsonify({"success": False, "message": "Unauthorized"}), 401

    try:
        recorded = record_heartbeat(username, role=role, seen_at=seen_at)
        return jsonify({"success": True, "recorded": recorded}), 200
    except Exception:
        db.session.rollback()
        return jsonify({"success": False, "message": "Server error while recording heartbeat"}), 500


# =========================
# LOGOUT
# =========================
@auth_bp.route('/logout', methods=['POST'])
def logout():
    try:
        data     = _get_request_payload()
        username = session.get("username") or _normalize_string(data.get("username"))
        role     = session.get("role") or _normalize_string(data.get("role"))

        if not username:
            return jsonify({"success": False, "message": "No active session"}), 401

        current_time     = now_ist_naive()
        current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')

        print(f"\n========== LOGOUT DEBUG for {username} ==========")
        open_sessions = Log.query.filter_by(username=username).filter(Log.logout_time == None).all()
        print(f"  open sessions before logout: {[(l.id, str(l.login_time)) for l in open_sessions]}")

        try:
            close_user_session(
                username,
                role=role,
                closed_at=data.get("logout_time") or data.get("timestamp") or current_time_str,
                action="logout",
            )
            print(f"  close_user_session called successfully")
        except Exception as e:
            logging.error(f"Database update failed for logout: {e}")
            print(f"  close_user_session FAILED: {e}")

        last_row = Log.query.filter_by(username=username).order_by(Log.id.desc()).first()
        if last_row:
            print(f"  last DB row: id={last_row.id} login={last_row.login_time} logout={last_row.logout_time}")
        print(f"========== END LOGOUT DEBUG ==========\n")

        try:
            db.session.execute(
                text("UPDATE users SET status = 'Offline', last_seen = :ts WHERE username = :uname"),
                {"ts": current_time_str, "uname": username}
            )
            db.session.execute(
                text("UPDATE admins SET status = 'Offline', last_seen = :ts WHERE username = :uname"),
                {"ts": current_time_str, "uname": username}
            )
            db.session.commit()
        except Exception as e:
            db.session.rollback()
            print(f"DEBUG: Error updating status on logout: {e}")

        session.clear()
        return jsonify({"success": True, "message": "Logged out successfully"}), 200

    except Exception as e:
        db.session.rollback()
        return jsonify({"success": False, "message": "Server error during logout"}), 500
