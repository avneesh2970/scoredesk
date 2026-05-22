from app import create_app
from config import Config
from models import db, Log, User

app = create_app(Config)
with app.app_context():
    print('User rows with role User:')
    for u in User.query.filter(User.role.ilike('user')).limit(20).all():
        print('USER:', u.id, u.username, u.email, u.domain, u.status)

    print('\nRecent user logs:')
    for log in Log.query.filter(Log.role.ilike('user')).order_by(Log.id.desc()).limit(20).all():
        print(log.id, log.username, log.email, log.domain, log.role, log.action, log.login_time, log.logout_time)
