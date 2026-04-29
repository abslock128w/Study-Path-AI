const form = document.querySelector("#predictionForm");
const performanceLabel = document.querySelector("#performanceLabel");
const riskBadge = document.querySelector("#riskBadge");
const meterFill = document.querySelector("#meterFill");
const resultSummary = document.querySelector("#resultSummary");
const learningPath = document.querySelector("#learningPath");
const riskReasons = document.querySelector("#riskReasons");
const predictButton = document.querySelector("#predictButton");

if (riskBadge) {
  riskBadge.textContent = "Ready JS";
}

const subjectPlans = {
  mathematics: [
    "Revise formulas and core problem patterns for 30 minutes daily.",
    "Practice 15 numerical problems after every concept revision.",
    "Create a mistake notebook for repeated calculation and logic errors."
  ],
  programming: [
    "Practice one coding problem daily using loops, arrays, and functions.",
    "Rebuild previous lab programs without seeing the solution.",
    "Spend weekends on debugging and tracing output questions."
  ],
  database: [
    "Revise ER diagrams, normalization, SQL joins, and transactions.",
    "Practice 10 SQL queries from easy to complex every alternate day.",
    "Create mini schema designs for college, library, and shopping systems."
  ],
  theory: [
    "Prepare short notes for each unit with definitions and diagrams.",
    "Use active recall: close the book and explain each topic in your own words.",
    "Attempt previous-year questions after completing every unit."
  ]
};

const styleAdvice = {
  visual: "Use flowcharts, mind maps, and short video explanations for difficult topics.",
  practice: "Focus on solved examples, quizzes, lab exercises, and timed practice.",
  reading: "Use textbook notes, summaries, and repeated revision checkpoints.",
  mixed: "Combine short videos, notes, quizzes, and weekly self-tests."
};

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getNumber(id) {
  return Number(document.querySelector(`#${id}`).value);
}

function buildPrediction(data) {
  const positiveScore =
    data.attendance * 0.2 +
    data.previousMarks * 0.28 +
    data.studyHours * 7 +
    data.assignmentScore * 0.17 +
    data.internalScore * 0.22;

  const penalty = data.backlogs * 8;
  const score = clamp(Math.round(positiveScore - penalty), 0, 100);

  if (score >= 82) {
    return {
      score,
      label: "Excellent",
      risk: "Low Risk",
      summary: "The student is performing strongly and should focus on advanced practice and consistency."
    };
  }

  if (score >= 65) {
    return {
      score,
      label: "Good",
      risk: "On Track",
      summary: "The student is doing well, with a few improvement areas that can raise the final outcome."
    };
  }

  if (score >= 45) {
    return {
      score,
      label: "Average",
      risk: "Needs Improvement",
      summary: "The student needs a structured study plan, regular revision, and closer attention to weak topics."
    };
  }

  return {
    score,
    label: "At Risk",
    risk: "High Risk",
    summary: "The student may need mentoring, attendance improvement, and a focused recovery plan."
  };
}

function renderLearningPath(data, prediction) {
  const plan = [...subjectPlans[data.weakSubject]];

  if (data.attendance < 75) {
    plan.unshift("Improve attendance first; low attendance is a major performance risk factor.");
  }

  if (data.studyHours < 2.5) {
    plan.push("Increase study time gradually to at least 3 focused hours per day.");
  }

  if (prediction.score < 65) {
    plan.push("Follow a 4-week recovery plan: concept revision, practice, test, and correction.");
  } else {
    plan.push("Attempt previous-year papers weekly to convert good preparation into exam confidence.");
  }

  plan.push(styleAdvice[data.learningStyle]);

  learningPath.innerHTML = plan.map((item) => `<li>${item}</li>`).join("");
}

async function predictPerformance(event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }

  const data = {
    attendance: getNumber("attendance"),
    previous_marks: getNumber("previousMarks"),
    study_hours: getNumber("studyHours"),
    assignment_score: getNumber("assignmentScore"),
    internal_score: getNumber("internalScore"),
    backlogs: getNumber("backlogs"),
    weak_subject: document.querySelector("#weakSubject").value,
    learning_style: document.querySelector("#learningStyle").value
  };

  resultSummary.textContent = "Predicting with Flask ML model...";

  try {
    const response = await fetch("http://127.0.0.1:5000/predict", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(data)
    });

    const result = await response.json();

    performanceLabel.textContent = result.prediction;

    let score = 75;
    let risk = "On Track";

    if (result.prediction === "Low") {
      score = 35;
      risk = "High Risk";
      riskBadge.style.background = "#e7604a";
    } else if (result.prediction === "Average") {
      score = 58;
      risk = "Needs Improvement";
      riskBadge.style.background = "#e5a83b";
    } else if (result.prediction === "Good") {
      score = 76;
      risk = "On Track";
      riskBadge.style.background = "#0f8b8d";
    } else {
      score = 92;
      risk = "Low Risk";
      riskBadge.style.background = "#2d9d68";
    }

    riskBadge.textContent = risk;
    meterFill.style.width = `${score}%`;
    resultSummary.textContent = `ML model predicted student performance as ${result.prediction}. Prediction saved with ID ${result.prediction_id}.`;

    riskReasons.innerHTML = result.reasons
      .map((item) => `<li><strong>${item.impact.toUpperCase()}:</strong> ${item.reason}</li>`)
      .join("");

    learningPath.innerHTML = result.learning_path
      .map((item) => `<li>${item}</li>`)
      .join("");
  } catch (error) {
    performanceLabel.textContent = "Error";
    riskBadge.textContent = "API Error";
    riskBadge.style.background = "#e7604a";
    resultSummary.textContent = "Backend is not connected. Make sure Flask is running on http://127.0.0.1:5000";
    riskReasons.innerHTML = "<li>No reason output available.</li>";
    learningPath.innerHTML = "<li>Check backend terminal and try again.</li>";
  }
}

window.predictPerformance = predictPerformance;

if (predictButton) {
  predictButton.addEventListener("click", predictPerformance);
}
