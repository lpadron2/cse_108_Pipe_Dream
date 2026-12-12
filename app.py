import os

from flask import Flask, jsonify, render_template, request, send_from_directory, session
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import inspect, text
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = os.path.abspath(os.path.dirname(__file__))

app = Flask(__name__)
app.config["SECRET_KEY"] = "pipe-dream-dev-secret-key"
app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///" + os.path.join(BASE_DIR, "pipe_dream.db")
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

db = SQLAlchemy(app)


class User(db.Model):
    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    first_name = db.Column(db.String(80), nullable=False)
    username = db.Column(db.String(80), unique=True, nullable=False)
    password_hash = db.Column(db.String(256), nullable=False)
    is_admin = db.Column(db.Boolean, default=False, nullable=False)
    highest_level = db.Column(db.Integer, default=1, nullable=False)
    highest_score = db.Column(db.Integer, default=0, nullable=False)
    current_level = db.Column(db.Integer, default=1, nullable=False)
    current_score = db.Column(db.Integer, default=0, nullable=False)

    def to_dict(self):
        return {
            "id": self.id,
            "first_name": self.first_name,
            "username": self.username,
            "is_admin": self.is_admin,
            "highest_level": self.highest_level,
            "highest_score": self.highest_score,
            "current_level": self.current_level,
            "current_score": self.current_score,
        }


def init_db():
    with app.app_context():
        db.create_all()
        user_columns = {column["name"] for column in inspect(db.engine).get_columns(User.__tablename__)}
        with db.engine.begin() as connection:
            if "current_level" not in user_columns:
                connection.execute(text(
                    "ALTER TABLE users ADD COLUMN current_level INTEGER NOT NULL DEFAULT 1"
                ))
                connection.execute(text(
                    "UPDATE users SET current_level = highest_level"
                ))
            if "current_score" not in user_columns:
                connection.execute(text(
                    "ALTER TABLE users ADD COLUMN current_score INTEGER NOT NULL DEFAULT 0"
                ))
                connection.execute(text(
                    "UPDATE users SET current_score = highest_score"
                ))

        existing_admin = User.query.filter_by(username="admin").first()
        if not existing_admin:
            admin_user = User(
                first_name="Admin",
                username="admin",
                password_hash=generate_password_hash("123"),
                is_admin=True,
                highest_level=1,
                highest_score=0,
                current_level=1,
                current_score=0,
            )
            db.session.add(admin_user)
            db.session.commit()


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/audio/relax.mp3")
def relax_audio():
    return send_from_directory(os.path.join(app.root_path, "audio"), "relax.mp3", mimetype="audio/mpeg")


@app.route("/api/me", methods=["GET"])
def get_current_user():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"logged_in": False}), 200

    user = db.session.get(User, user_id)
    if not user:
        session.clear()
        return jsonify({"logged_in": False}), 200

    return jsonify({"logged_in": True, "user": user.to_dict()}), 200


@app.route("/api/register", methods=["POST"])
def register():
    data = request.get_json(silent=True) or {}
    first_name = (data.get("first_name") or "").strip()
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""

    if not first_name or not username or not password:
        return jsonify({"error": "First name, username, and password are required."}), 400

    if User.query.filter_by(username=username).first():
        return jsonify({"error": "That username is already taken."}), 409

    new_user = User(
        first_name=first_name,
        username=username,
        password_hash=generate_password_hash(password),
        is_admin=False,
        highest_level=1,
        highest_score=0,
        current_level=1,
        current_score=0,
    )
    db.session.add(new_user)
    db.session.commit()

    session["user_id"] = new_user.id
    session["is_admin"] = new_user.is_admin

    return jsonify({"message": "Account created.", "user": new_user.to_dict()}), 201


@app.route("/api/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""

    if not username or not password:
        return jsonify({"error": "Username and password are required."}), 400

    user = User.query.filter_by(username=username).first()
    if not user or not check_password_hash(user.password_hash, password):
        return jsonify({"error": "Invalid username or password."}), 401

    session["user_id"] = user.id
    session["is_admin"] = user.is_admin

    return jsonify({"message": "Logged in.", "user": user.to_dict()}), 200


@app.route("/api/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"message": "Logged out."}), 200


@app.route("/api/log_result", methods=["POST"])
def log_result():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Authentication required."}), 401

    user = db.session.get(User, user_id)
    if not user:
        return jsonify({"error": "User not found."}), 404

    data = request.get_json(silent=True) or {}
    level = int(data.get("level", 1))
    score = int(data.get("score", 0))
    won = bool(data.get("won", False))

    reached_level = level + 1 if won else level
    user.current_level = reached_level
    user.current_score = score
    if reached_level > user.highest_level:
        user.highest_level = reached_level
    if score > user.highest_score:
        user.highest_score = score

    db.session.commit()
    return jsonify({"message": "Stats updated.", "user": user.to_dict()}), 200


@app.route("/api/leaderboard", methods=["GET"])
def get_leaderboard():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Authentication required."}), 401

    user = db.session.get(User, user_id)
    if not user:
        session.clear()
        return jsonify({"error": "Authentication required."}), 401

    users = User.query.order_by(
        User.highest_score.desc(),
        User.highest_level.desc(),
        User.username.asc()
    ).all()
    leaderboard = [
        {
            "username": entry.username,
            "highest_level": entry.highest_level,
            "highest_score": entry.highest_score,
        }
        for entry in users
    ]
    return jsonify({"leaderboard": leaderboard}), 200


@app.route("/api/admin/users", methods=["GET"])
def admin_list_users():
    if not session.get("user_id") or not session.get("is_admin"):
        return jsonify({"error": "Admin access required."}), 403

    users = User.query.order_by(User.id.asc()).all()
    result = []
    for u in users:
        result.append(u.to_dict())

    return jsonify({"users": result}), 200


@app.route("/api/admin/users/<int:user_id>", methods=["DELETE"])
def admin_delete_user(user_id):
    if not session.get("user_id") or not session.get("is_admin"):
        return jsonify({"error": "Admin access required."}), 403

    if user_id == session.get("user_id"):
        return jsonify({"error": "You cannot delete your own account."}), 400

    user = db.session.get(User, user_id)
    if not user:
        return jsonify({"error": "User not found."}), 404

    db.session.delete(user)
    db.session.commit()
    return jsonify({"message": "User deleted."}), 200

init_db()

if __name__ == "__main__":
    app.run(debug=True)