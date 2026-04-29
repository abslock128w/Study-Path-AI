from pathlib import Path
import sqlite3


BASE_DIR = Path(__file__).resolve().parent.parent
DB_DIR = Path.home() / "AppData" / "Local" / "StudentPerformancePredictor"
DB_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DB_DIR / "student_predictions.db"


def init_db():
    with sqlite3.connect(DB_PATH) as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS predictions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                attendance REAL NOT NULL,
                previous_marks REAL NOT NULL,
                study_hours REAL NOT NULL,
                assignment_score REAL NOT NULL,
                internal_score REAL NOT NULL,
                backlogs INTEGER NOT NULL,
                weak_subject TEXT NOT NULL,
                learning_style TEXT NOT NULL,
                prediction TEXT NOT NULL,
                reasons TEXT NOT NULL,
                learning_path TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        connection.commit()


def save_prediction(student, prediction, reasons, learning_path):
    with sqlite3.connect(DB_PATH) as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO predictions (
                attendance,
                previous_marks,
                study_hours,
                assignment_score,
                internal_score,
                backlogs,
                weak_subject,
                learning_style,
                prediction,
                reasons,
                learning_path
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                float(student["attendance"]),
                float(student["previous_marks"]),
                float(student["study_hours"]),
                float(student["assignment_score"]),
                float(student["internal_score"]),
                int(student["backlogs"]),
                student["weak_subject"],
                student["learning_style"],
                prediction,
                " | ".join(item["reason"] for item in reasons),
                " | ".join(learning_path),
            ),
        )
        connection.commit()
        return cursor.lastrowid


def get_recent_predictions(limit=10):
    with sqlite3.connect(DB_PATH) as connection:
        connection.row_factory = sqlite3.Row
        cursor = connection.cursor()
        cursor.execute(
            """
            SELECT *
            FROM predictions
            ORDER BY created_at DESC
            LIMIT ?
            """,
            (limit,),
        )
        return [dict(row) for row in cursor.fetchall()]
