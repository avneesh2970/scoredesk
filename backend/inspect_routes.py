from app import create_app
from config import Config
app = create_app(Config)
for rule in sorted(app.url_map.iter_rules(), key=lambda r: r.rule):
    if '/api/login' in rule.rule or '/api/session' in rule.rule:
        print(rule.rule, rule.endpoint, sorted(rule.methods))
