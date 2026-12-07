SUBJECT_PLANS = {
    "mathematics": [
        "Mathematics focus: revise formulas, solve numerical problems daily, and maintain a mistake notebook.",
        "Practice mix: 10 concept questions, 10 application questions, and 5 timed problems after each unit.",
    ],
    "programming": [
        "Programming focus: practice coding problems daily and rebuild previous lab programs without seeing solutions.",
        "Practice mix: trace outputs, debug broken snippets, and write one clean program from scratch every day.",
    ],
    "database": [
        "Database focus: revise SQL joins, normalization, ER diagrams, transactions, and query optimization basics.",
        "Practice mix: write 10 SQL queries every alternate day and design one mini schema every week.",
    ],
    "theory": [
        "Theory focus: prepare short notes, revise definitions, draw diagrams, and practice previous-year questions.",
        "Practice mix: use active recall, unit summaries, and answer framing for long-form questions.",
    ],
}

STYLE_PLANS = {
    "visual": "Learning style: use flowcharts, mind maps, diagrams, and short video lectures before practice.",
    "practice": "Learning style: use quizzes, lab exercises, solved examples, and timed practice as the main method.",
    "reading": "Learning style: use textbook notes, summaries, flashcards, and active recall revision.",
    "mixed": "Learning style: combine short videos, notes, quizzes, and weekly self-tests.",
}


def build_learning_path(prediction, reasons, student):
    weak_subject = student["weak_subject"]
    learning_style = student["learning_style"]
    attendance = float(student["attendance"])
    study_hours = float(student["study_hours"])
    backlogs = int(student["backlogs"])
    previous_marks = float(student["previous_marks"])
    internal_score = float(student["internal_score"])

    path = []

    if prediction == "Low":
        path.append("Week 1 recovery: revise prerequisites, attend mentor discussion, and create a daily catch-up timetable.")
        path.append("Week 2 recovery: solve basic-to-medium questions and retake weak-topic quizzes.")
        path.append("Week 3 recovery: attempt unit tests, correct mistakes, and revisit low-scoring concepts.")
        path.append("Week 4 recovery: complete a full mock test and review it with a teacher or peer.")
    elif prediction == "Average":
        path.append("Week 1 improvement: revise weak concepts and finish pending assignments.")
        path.append("Week 2 improvement: practice topic-wise questions and take two short quizzes.")
        path.append("Week 3 improvement: attempt previous-year questions and track repeated mistakes.")
        path.append("Week 4 improvement: take a timed mock test and update the next study plan.")
    elif prediction == "Good":
        path.append("Maintain progress: keep the study routine and increase previous-year paper practice.")
        path.append("Score booster: spend extra time on weak areas that can move the student into Excellent.")
    else:
        path.append("Advanced plan: continue consistency and focus on high-difficulty questions, mock tests, and peer teaching.")
        path.append("Exam readiness: use timed papers and error analysis to protect the Excellent category.")

    path.extend(SUBJECT_PLANS.get(weak_subject, SUBJECT_PLANS["theory"]))

    if attendance < 75:
        path.append("Attendance action: attend the next 3 classes and collect missed notes before the next assessment.")

    if study_hours < 2.5:
        path.append("Study habit action: increase study time gradually to at least 3 focused hours per day.")
    elif study_hours > 6 and internal_score < 65:
        path.append("Efficiency action: reduce passive study and shift more time to quizzes, recall, and mistake correction.")

    if backlogs >= 2:
        path.append("Backlog action: reserve weekend slots for backlog subject revision and mentor discussion.")

    if previous_marks < 55:
        path.append("Foundation action: revise prerequisite chapters before starting advanced syllabus topics.")

    path.append(STYLE_PLANS.get(learning_style, STYLE_PLANS["mixed"]))

    if reasons:
        top_reason = reasons[0]["reason"]
        path.append(f"Priority action: start with the top risk factor - {top_reason}")

    return path
