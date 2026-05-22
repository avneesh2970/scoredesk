# Trigger reload
import os
try:
    from dotenv import load_dotenv
except ModuleNotFoundError:
    def load_dotenv(dotenv_path=None, override=False):
        if not dotenv_path or not os.path.exists(dotenv_path):
            return False
        with open(dotenv_path, encoding="utf-8") as env_file:
            for raw_line in env_file:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                value = value.strip().strip('"').strip("'")
                if override or key not in os.environ:
                    os.environ[key] = value
        return True


load_dotenv(os.path.join(os.path.dirname(__file__), ".env"), override=True)

BASE_DIR = os.path.abspath(os.path.dirname(__file__))


def _get_bool(name, default=False):
    raw_value = os.environ.get(name)
    if raw_value is None:
        return default
    return raw_value.strip().lower() in {"true", "1", "yes", "on"}


def _get_int(name, default):
    raw_value = os.environ.get(name)
    if raw_value is None or not raw_value.strip():
        return default
    return int(raw_value)


def _normalize_database_url(database_url):
    if not database_url:
        sqlite_path = os.path.join(BASE_DIR, "database.db").replace("\\", "/")
        return f"sqlite:///{sqlite_path}"

    if database_url.startswith("postgres://"):
        return database_url.replace("postgres://", "postgresql+psycopg://", 1)

    if database_url.startswith("postgresql://") and "+psycopg" not in database_url:
        return database_url.replace("postgresql://", "postgresql+psycopg://", 1)

    return database_url


class Config:
    IS_PRODUCTION = _get_bool("IS_PRODUCTION", default=_get_bool("RENDER", default=False))
    DEBUG = _get_bool("DEBUG", default=False)

    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-key-change-me")
    JWT_SECRET_KEY = os.environ.get("JWT_SECRET_KEY", "dev-jwt-secret-change-me")

    _default_db_url = "postgresql://isms_517g_user:AonJM2Yb1svPntpGayNK2q4WOiEkChEB@dpg-d7u1t9vavr4c73d7gel0-a/isms_517g"
    SQLALCHEMY_DATABASE_URI = _normalize_database_url(os.environ.get("DATABASE_URL", _default_db_url))
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SQLALCHEMY_ENGINE_OPTIONS = {
        "pool_pre_ping": True,
        "pool_recycle": int(os.environ.get("DB_POOL_RECYCLE", 280)),
    }
    
    # Add a short timeout for MySQL to prevent the app from hanging endlessly
    _db_url = os.environ.get("DATABASE_URL", _default_db_url)
    if _db_url.startswith("mysql"):
        SQLALCHEMY_ENGINE_OPTIONS["connect_args"] = {"connection_timeout": 5}

    SCREENSHOT_FOLDER = os.path.join(
        BASE_DIR,
        os.environ.get("SCREENSHOT_FOLDER", "storage/screenshots"),
    )

    allowed_origins_env = os.environ.get(
        "ALLOWED_ORIGINS",
        "http://localhost:5173,http://localhost:3000",
    )
    ALLOWED_ORIGINS = [
        origin.strip().rstrip("/")
        for origin in allowed_origins_env.split(",")
        if origin.strip()
    ]

    PORT = int(os.environ.get("PORT", 5000))
    PREFERRED_URL_SCHEME = "https" if IS_PRODUCTION else "http"

    SESSION_COOKIE_NAME = os.environ.get("SESSION_COOKIE_NAME", "isms_session")
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SECURE = _get_bool("SESSION_COOKIE_SECURE", default=IS_PRODUCTION)
    SESSION_COOKIE_PARTITIONED = _get_bool(
        "SESSION_COOKIE_PARTITIONED",
        default=IS_PRODUCTION,
    )
    # Use SameSite=None by default in development so cross-port frontend/backend sessions work
    SESSION_COOKIE_SAMESITE = os.environ.get(
        "SESSION_COOKIE_SAMESITE",
        "None",
    )
    SESSION_PERMANENT = True
    SESSION_REFRESH_EACH_REQUEST = True

    JWT_ACCESS_TOKEN_EXPIRES = int(os.environ.get("JWT_ACCESS_TOKEN_EXPIRES", 3600))

    RAZORPAY_KEY_ID = os.environ.get("RAZORPAY_KEY_ID")
    RAZORPAY_KEY_SECRET = os.environ.get("RAZORPAY_KEY_SECRET")

    MAIL_SERVER = os.environ.get("MAIL_SERVER", "")
    MAIL_PORT = _get_int("MAIL_PORT", 587)
    MAIL_USERNAME = os.environ.get("MAIL_USERNAME", "")
    MAIL_PASSWORD = os.environ.get("MAIL_PASSWORD", "")
    MAIL_USE_TLS = _get_bool("MAIL_USE_TLS", default=True)
    MAIL_USE_SSL = _get_bool("MAIL_USE_SSL", default=False)
    MAIL_DEFAULT_SENDER = os.environ.get("MAIL_DEFAULT_SENDER") or MAIL_USERNAME
