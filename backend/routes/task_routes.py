from datetime import datetime
from types import SimpleNamespace
from flask import Blueprint, request, jsonify, current_app
from sqlalchemy import text
from models import db
from utils.email_utils import send_task_assignment_email
import threading

# Run the ALTER TABLE checks only once per process to avoid costly repeated DDL on every request
_schema_checked = False

tasks_bp = Blueprint('tasks_routes', __name__)

@tasks_bp.route('/tasks', methods=['POST'])
def assign_task():
    data = request.get_json()
    intern_username = data.get("username", "").strip()
    intern_email = data.get("internEmail", "").strip()

    if not intern_username and not intern_email:
        return jsonify({"error": "Intern username or email is required"}), 400

    try:
        # 1. Add extra columns to the tasks table if not present (only once per process)
        global _schema_checked
        if not _schema_checked:
            alter_statements = [
                "ALTER TABLE tasks ADD COLUMN assignedBy VARCHAR(100)",
                "ALTER TABLE tasks ADD COLUMN assignedTo VARCHAR(100)",
                "ALTER TABLE tasks ADD COLUMN email VARCHAR(150)",
                "ALTER TABLE tasks ADD COLUMN domain VARCHAR(150)",
                "ALTER TABLE tasks ADD COLUMN deadline DATE",
                "ALTER TABLE tasks ADD COLUMN priority VARCHAR(50) DEFAULT 'Medium'",
                "ALTER TABLE tasks ADD COLUMN createdAt VARCHAR(50)",
                "ALTER TABLE tasks ADD COLUMN userId VARCHAR(100)"
            ]

            for stmt in alter_statements:
                try:
                    db.session.execute(text(stmt))
                    db.session.commit()
                except Exception:
                    db.session.rollback()  # Ignore if column already exists

            _schema_checked = True

        # 2. Look up the intern's login username from users table using username or email
        if intern_username:
            query = text("SELECT username, email FROM users WHERE username = :username OR custom_id = :username")
            user_row = db.session.execute(query, {"username": intern_username}).fetchone()
        else:
            query = text("SELECT username, email FROM users WHERE LOWER(email) = LOWER(:email)")
            user_row = db.session.execute(query, {"email": intern_email}).fetchone()
        
        if not user_row:
            return jsonify({"error": "Intern not found in the system"}), 404
            
        actual_username = user_row[0]
        actual_email = user_row[1] or intern_email

        # 3. Insert the new task using the actual intern username as the task userId
        insert_query = text("""
            INSERT INTO tasks (
                userId, title, description, status, createdAt,
                assignedBy, assignedTo, email, domain, deadline, priority
            )
            VALUES (
                :userId, :title, :description, :status, :createdAt,
                :assignedBy, :assignedTo, :email, :domain, :deadline, :priority
            )
        """)
        
        db.session.execute(insert_query, {
            "userId": actual_username,
            "title": data.get("title", "").strip(),
            "description": data.get("description", "").strip(),
            "status": data.get("status", "Pending").strip(),
            "createdAt": datetime.now().isoformat(),
            "createdAt": datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
            "assignedBy": data.get("assignedBy", "").strip(),
            "assignedTo": data.get("assignedTo", "").strip(),
            "email": actual_email,
            "domain": data.get("domain", "").strip(),
            "deadline": data.get("deadline") or None,
            "priority": data.get("priority", "Medium").strip()
        })
        db.session.commit()

        # 4. Send email asynchronously so the HTTP response isn't blocked by SMTP/network latency
        email_message = "Assignment email queued for delivery."
        try:
            task_obj = SimpleNamespace(**data, email=actual_email)
            thread = threading.Thread(target=send_task_assignment_email, args=(task_obj, current_app.config), daemon=True)
            thread.start()
        except Exception as email_err:
            email_message = "Task created, but failed to queue assignment email."
            print(email_message, email_err)

        return jsonify({"message": "Task assigned successfully", "emailNotification": {"message": email_message}}), 201

    except Exception as e:
        db.session.rollback()
        return jsonify({"error": str(e)}), 500

@tasks_bp.route('/tasks', methods=['GET'])
def get_tasks():
    try:
        query = text("SELECT * FROM tasks ORDER BY id DESC")
        result = db.session.execute(query)
        columns = result.keys()
        tasks = []
        for row in result.fetchall():
            task = dict(zip(columns, row))
            if 'created_at' in task and isinstance(task['created_at'], datetime):
                task['created_at'] = task['created_at'].isoformat()
            if 'deadline' in task and task['deadline']:
                task['deadline'] = str(task['deadline'])
            tasks.append(task)
        return jsonify(tasks), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@tasks_bp.route('/tasks/<int:task_id>', methods=['PUT'])
def update_task_status(task_id):
    data = request.get_json()
    new_status = data.get("status")
    if not new_status:
        return jsonify({"error": "Status is required"}), 400
    try:
        query = text("UPDATE tasks SET status = :status WHERE id = :task_id")
        db.session.execute(query, {"status": new_status, "task_id": task_id})
        db.session.commit()
        return jsonify({"message": "Task updated successfully"}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({"error": str(e)}), 500

@tasks_bp.route('/tasks/<int:task_id>', methods=['DELETE'])
def delete_task(task_id):
    try:
        query = text("DELETE FROM tasks WHERE id = :task_id")
        db.session.execute(query, {"task_id": task_id})
        db.session.commit()
        return jsonify({"message": "Task deleted successfully"}), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({"error": str(e)}), 500