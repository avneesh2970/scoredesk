from app import create_app
from config import Config
from models import db, Log, User

app = create_app(Config)
with app.app_context():
    sample_user = User.query.filter(User.role.ilike('%user%')).first()
    print('sample user:', sample_user.username if sample_user else 'NONE')
    print('sample user role:', sample_user.role if sample_user else 'NONE')
    print('logs count:', Log.query.count())
    print('sample log rows:')
    for log in Log.query.order_by(Log.id.desc()).limit(10).all():
        print(log.id, log.username, log.role, log.action, log.login_time, log.logout_time)
