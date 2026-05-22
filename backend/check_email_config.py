import smtplib

from config import Config
from utils.email_utils import _clean, _smtp_password


def main():
    mail_server = _clean(Config.MAIL_SERVER, "")
    port = int(Config.MAIL_PORT)
    username = _clean(Config.MAIL_USERNAME, "")
    password = _smtp_password(Config.MAIL_PASSWORD, mail_server)
    use_ssl = bool(Config.MAIL_USE_SSL)
    use_tls = bool(Config.MAIL_USE_TLS)

    if not mail_server or not username or not password:
        print("Email settings are incomplete. Check MAIL_SERVER, MAIL_USERNAME, and MAIL_PASSWORD.")
        return 1

    smtp_class = smtplib.SMTP_SSL if use_ssl else smtplib.SMTP
    try:
        with smtp_class(mail_server, port, timeout=15) as smtp:
            if use_tls and not use_ssl:
                smtp.starttls()
            smtp.login(username, password)
        print("Email login successful.")
        return 0
    except smtplib.SMTPAuthenticationError:
        print("Email login failed: Gmail rejected MAIL_USERNAME or MAIL_PASSWORD.")
        print("Create a new Gmail App Password, update backend/.env, then restart the backend.")
        return 2
    except Exception as exc:
        print(f"Email login failed: {exc}")
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
