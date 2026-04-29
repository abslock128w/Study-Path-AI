def build_learning_path(prediction, reasons, student):
    weak_subject = student["weak_subject"]
    learning_style = student["learning_style"]
    attendance = float(student["attendance"])
    study_hours = float(student["study_hours"])
    backlogs = int(student["backlogs"])

    path = []

    if prediction in ["Low", "Average"]:
        path.append("Follow a 4-week recovery plan: revise concepts, practice questions, take a weekly test, and correct mistakes.")
    else:
        path.append("Continue regular preparation and start solving previous-year questions to improve exam confidence.")

    if weak_subject == "mathematics":
        path.append("Mathematics: revise formulas, solve numerical problems daily, and maintain a mistake notebook.")
    elif weak_subject == "programming":
        path.append("Programming: practice coding problems daily and rebuild previous lab programs without seeing solutions.")
    elif weak_subject == "database":
        path.append("Database: focus on SQL joins, normalization, ER diagrams, transactions, and query practice.")
    else:
        path.append("Theory: prepare short notes, revise definitions, draw diagrams, and practice previous-year questions.")

    if attendance < 75:
        path.append("Attendance alert: attend the next 3 classes and collect missed notes before the next assessment.")

    if study_hours < 2.5:
        path.append("Study habit: increase study time gradually to at least 3 focused hours per day.")

    if backlogs >= 2:
        path.append("Backlog focus: reserve weekend slots for backlog subject revision and mentor discussion.")

    if learning_style == "visual":
        path.append("Learning style: use flowcharts, mind maps, diagrams, and short video lectures.")
    elif learning_style == "practice":
        path.append("Learning style: use quizzes, lab exercises, solved examples, and timed practice.")
    elif learning_style == "reading":
        path.append("Learning style: use textbook notes, summaries, and active recall revision.")
    else:
        path.append("Learning style: combine videos, notes, quizzes, and weekly self-tests.")

    if reasons:
        top_reason = reasons[0]["reason"]
        path.append(f"Priority action: start with the top risk factor - {top_reason}.")

    return path
