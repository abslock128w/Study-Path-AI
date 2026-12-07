const form = document.querySelector("#predictionForm");
const performanceLabel = document.querySelector("#performanceLabel");
const riskBadge = document.querySelector("#riskBadge");
const meterFill = document.querySelector("#meterFill");
const resultSummary = document.querySelector("#resultSummary");
const learningPath = document.querySelector("#learningPath");
const riskReasons = document.querySelector("#riskReasons");
const predictButton = document.querySelector("#predictButton");
const modelNameMetric = document.querySelector("#modelNameMetric");
const confidenceMetric = document.querySelector("#confidenceMetric");
const csvFile = document.querySelector("#csvFile");
const uploadCsvButton = document.querySelector("#uploadCsvButton");
const uploadStatus = document.querySelector("#uploadStatus");
const batchResultsBody = document.querySelector("#batchResultsBody");
const downloadBatchButton = document.querySelector("#downloadBatchButton");
const batchTotal = document.querySelector("#batchTotal");
const batchLow = document.querySelector("#batchLow");
const batchAverage = document.querySelector("#batchAverage");
const batchGood = document.querySelector("#batchGood");
const batchExcellent = document.querySelector("#batchExcellent");
const authScreen = document.querySelector("#authScreen");
const authTabs = document.querySelectorAll(".auth-tab");
const roleChoices = document.querySelectorAll(".role-choice");
const loginForm = document.querySelector("#loginForm");
const registerForm = document.querySelector("#registerForm");
const loginButton = document.querySelector("#loginButton");
const registerButton = document.querySelector("#registerButton");
const forgotButton = document.querySelector("#forgotButton");
const logoutButton = document.querySelector("#logoutButton");
const authMessage = document.querySelector("#authMessage");
const sessionRole = document.querySelector("#sessionRole");
const dashboardTitle = document.querySelector("#dashboardTitle");
const dashboardSubtitle = document.querySelector("#dashboardSubtitle");
const dashboardRole = document.querySelector("#dashboardRole");
const dashboardAction = document.querySelector("#dashboardAction");
let latestBatchResults = [];
let selectedRole = "student";
let mainIntroAnimated = false;
let scrollAnimationsReady = false;

const API_BASE = (() => {
  if (window.location.protocol.startsWith("http") && window.location.port === "5000") {
    return "";
  }
  return "http://127.0.0.1:5000";
})();

function apiUrl(path) {
  return `${API_BASE}${path}`;
}

if (riskBadge) {
  riskBadge.textContent = "Ready";
}

function titleCase(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function canAnimate() {
  return Boolean(window.gsap) && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function animateAuthIntro() {
  if (!canAnimate() || authScreen.classList.contains("hidden")) {
    return;
  }

  const items = [
    ".auth-brand-row > *",
    ".auth-copy .eyebrow",
    ".auth-copy h1",
    ".auth-copy > p",
    ".auth-highlights span",
    ".auth-preview",
    ".auth-card"
  ];

  gsap.fromTo(".auth-frame", {
    opacity: 0,
    y: 24,
    scale: 0.985
  }, {
    opacity: 1,
    y: 0,
    scale: 1,
    duration: 0.85,
    ease: "power3.out"
  });

  gsap.fromTo(items, {
    opacity: 0,
    y: 26
  }, {
    opacity: 1,
    y: 0,
    duration: 0.72,
    stagger: 0.055,
    delay: 0.12,
    ease: "power3.out"
  });

  gsap.fromTo(".preview-chart span", {
    scaleY: 0.16,
    transformOrigin: "bottom"
  }, {
    scaleY: 1,
    duration: 0.8,
    stagger: 0.055,
    delay: 0.58,
    ease: "back.out(1.7)"
  });
}

function animateFormSwap(formElement) {
  if (!canAnimate()) {
    return;
  }

  gsap.fromTo(formElement, {
    opacity: 0,
    y: 12
  }, {
    opacity: 1,
    y: 0,
    duration: 0.32,
    ease: "power2.out"
  });
}

function setupContinuousMotion() {
  if (!canAnimate()) {
    return;
  }

  gsap.to(".hero-tools span, .ghost-panel", {
    y: -8,
    duration: 2.4,
    ease: "sine.inOut",
    stagger: 0.18,
    repeat: -1,
    yoyo: true
  });

  gsap.to(".dashboard-window, .auth-preview", {
    y: -6,
    duration: 3.4,
    ease: "sine.inOut",
    repeat: -1,
    yoyo: true
  });
}

function setupScrollAnimations() {
  if (!canAnimate() || scrollAnimationsReady || !window.ScrollTrigger) {
    return;
  }

  gsap.registerPlugin(ScrollTrigger);
  scrollAnimationsReady = true;

  const revealItems = gsap.utils.toArray([
    ".section-heading",
    ".dashboard-card",
    ".prediction-form",
    ".result-panel",
    ".model-card",
    ".feature-rank",
    ".graph-gallery article",
    ".upload-panel",
    ".batch-summary",
    ".batch-results",
    ".timeline div",
    ".about > *"
  ].join(","));

  revealItems.forEach((item, index) => {
    gsap.fromTo(item, {
      opacity: 0,
      y: 30
    }, {
      opacity: 1,
      y: 0,
      duration: 0.68,
      delay: (index % 4) * 0.035,
      ease: "power3.out",
      scrollTrigger: {
        trigger: item,
        start: "top 88%",
        once: true
      }
    });
  });
}

function animateMainIntro() {
  if (!canAnimate() || mainIntroAnimated) {
    return;
  }

  mainIntroAnimated = true;
  gsap.fromTo([
    ".topbar",
    ".hero-copy .eyebrow",
    ".hero-copy h1",
    ".hero-text",
    ".hero-actions",
    ".hero-tools",
    ".dashboard-window",
    ".ghost-panel"
  ], {
    opacity: 0,
    y: 34
  }, {
    opacity: 1,
    y: 0,
    duration: 0.78,
    stagger: 0.06,
    ease: "power3.out"
  });

  gsap.fromTo(".bars span", {
    scaleY: 0.12,
    transformOrigin: "bottom"
  }, {
    scaleY: 1,
    duration: 0.8,
    stagger: 0.06,
    delay: 0.42,
    ease: "back.out(1.7)"
  });

  if (window.ScrollTrigger) {
    ScrollTrigger.refresh();
  }
}

function hideAuthWithMotion(onComplete) {
  if (!canAnimate() || authScreen.classList.contains("hidden")) {
    onComplete();
    return;
  }

  gsap.to(authScreen, {
    opacity: 0,
    y: -18,
    duration: 0.45,
    ease: "power2.inOut",
    onComplete: () => {
      authScreen.classList.add("hidden");
      gsap.set(authScreen, { clearProps: "opacity,transform" });
      onComplete();
    }
  });
}

function animatePredictionOutput(score) {
  if (!canAnimate()) {
    meterFill.style.width = `${score}%`;
    return;
  }

  gsap.fromTo(meterFill, {
    width: "0%"
  }, {
    width: `${score}%`,
    duration: 0.85,
    ease: "power2.out"
  });

  gsap.fromTo([
    ".result-header",
    "#resultSummary",
    ".result-metrics div",
    ".recommendation"
  ], {
    opacity: 0,
    y: 16
  }, {
    opacity: 1,
    y: 0,
    duration: 0.45,
    stagger: 0.045,
    ease: "power2.out"
  });
}

function bootAnimations() {
  if (!canAnimate()) {
    return;
  }

  gsap.defaults({
    ease: "power3.out",
    duration: 0.7
  });

  animateAuthIntro();
  setupContinuousMotion();
  setupScrollAnimations();
}

function setAuthMode(mode) {
  authTabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.authMode === mode);
  });
  loginForm.classList.toggle("hidden", mode !== "login");
  registerForm.classList.toggle("hidden", mode !== "register");
  animateFormSwap(mode === "login" ? loginForm : registerForm);
}

function setSelectedRole(role) {
  selectedRole = role;
  roleChoices.forEach((choice) => {
    choice.classList.toggle("active", choice.dataset.roleChoice === role);
  });

  document.querySelectorAll(".student-register-field").forEach((field) => {
    field.classList.toggle("hidden", role !== "student");
  });
  document.querySelectorAll(".teacher-register-field").forEach((field) => {
    field.classList.toggle("hidden", role === "student");
  });
}

function applyRoleView(role) {
  document.body.dataset.role = role;
  sessionRole.textContent = titleCase(role);
  dashboardRole.textContent = titleCase(role);

  if (role === "student") {
    dashboardTitle.textContent = "Student Dashboard";
    dashboardSubtitle.textContent = "Predict your academic performance and view personalized learning guidance.";
    dashboardAction.textContent = "Single Prediction";
  } else if (role === "teacher") {
    dashboardTitle.textContent = "Teacher Analytics Dashboard";
    dashboardSubtitle.textContent = "Upload student CSV or Excel files, identify risk levels, and review batch learning paths.";
    dashboardAction.textContent = "Batch Prediction";
  } else {
    dashboardTitle.textContent = "Admin Analytics Dashboard";
    dashboardSubtitle.textContent = "Review overall project analytics, model outputs, and batch prediction summaries.";
    dashboardAction.textContent = "System Analytics";
  }

  hideAuthWithMotion(() => {
    document.body.classList.remove("auth-locked");
    authScreen.classList.add("hidden");
    animateMainIntro();
  });
}

function saveDemoUser(user) {
  const users = JSON.parse(localStorage.getItem("studypathUsers") || "[]");
  const normalizedEmail = user.email.toLowerCase();
  const identifier = user.usn || user.employeeId;
  const duplicate = users.some((item) => {
    const existingIdentifier = item.usn || item.employeeId;
    return item.email?.toLowerCase() === normalizedEmail || (identifier && existingIdentifier === identifier);
  });

  if (duplicate) {
    return false;
  }

  users.push(user);
  localStorage.setItem("studypathUsers", JSON.stringify(users));
  return true;
}

function findAccount(email, password) {
  const registeredUsers = JSON.parse(localStorage.getItem("studypathUsers") || "[]");
  const demoUsers = [
    { email: "student@demo.com", password: "demo123", role: "student", name: "Student User" },
    { email: "teacher@demo.com", password: "demo123", role: "teacher", name: "Teacher User" },
    { email: "admin@demo.com", password: "demo123", role: "admin", name: "Admin User" }
  ];

  return [...registeredUsers, ...demoUsers].find((item) =>
    item.email?.toLowerCase() === email.toLowerCase() && item.password === password
  );
}

function loginUser() {
  const email = document.querySelector("#loginEmail").value.trim();
  const password = document.querySelector("#loginPassword").value.trim();

  if (!email || !password) {
    authMessage.textContent = "Please enter email and password.";
    return;
  }

  const user = findAccount(email, password);

  if (!user) {
    authMessage.textContent = "Incorrect email or password. Register an account or use the matching demo account.";
    return;
  }

  if (user.role !== selectedRole) {
    authMessage.textContent = `This account is registered as a ${titleCase(user.role)}. Select that role to log in.`;
    return;
  }

  if (document.querySelector("#rememberUser").checked) {
    localStorage.setItem("studypathSession", JSON.stringify(user));
  }

  applyRoleView(user.role);
}

function registerUser() {
  const name = document.querySelector("#registerName").value.trim();
  const email = document.querySelector("#registerEmail").value.trim();
  const password = document.querySelector("#registerPassword").value.trim();
  const department = document.querySelector("#registerDepartment").value.trim();
  const usn = document.querySelector("#registerUsn").value.trim();
  const employeeId = document.querySelector("#registerEmployeeId").value.trim();
  const semester = document.querySelector("#registerSemester").value;

  if (!name || !email || !password || !department) {
    authMessage.textContent = "Please fill all required fields.";
    return;
  }

  if (selectedRole === "student" && !usn) {
    authMessage.textContent = "Student registration requires USN.";
    return;
  }

  if (selectedRole !== "student" && !employeeId) {
    authMessage.textContent = "Teacher/Admin registration requires Employee ID.";
    return;
  }

  const saved = saveDemoUser({
    name,
    email,
    password,
    role: selectedRole,
    department,
    usn: selectedRole === "student" ? usn : "",
    employeeId: selectedRole !== "student" ? employeeId : "",
    semester: selectedRole === "student" ? semester : ""
  });

  if (!saved) {
    authMessage.textContent = "Email or USN already exists in this browser.";
    return;
  }

  authMessage.textContent = "Account created. You can login now.";
  setAuthMode("login");
}

function logoutUser() {
  localStorage.removeItem("studypathSession");
  document.body.classList.add("auth-locked");
  document.body.dataset.role = "";
  authScreen.classList.remove("hidden");
  sessionRole.textContent = "Guest";
  mainIntroAnimated = false;
  animateAuthIntro();
}

authTabs.forEach((tab) => {
  tab.addEventListener("click", () => setAuthMode(tab.dataset.authMode));
});

roleChoices.forEach((choice) => {
  choice.addEventListener("click", () => setSelectedRole(choice.dataset.roleChoice));
});

if (loginButton) {
  loginButton.addEventListener("click", loginUser);
}

if (registerButton) {
  registerButton.addEventListener("click", registerUser);
}

if (forgotButton) {
  forgotButton.addEventListener("click", () => {
    authMessage.textContent = "Demo reset: use student@demo.com, teacher@demo.com, or admin@demo.com with password demo123.";
  });
}

if (logoutButton) {
  logoutButton.addEventListener("click", logoutUser);
}

const existingSession = JSON.parse(localStorage.getItem("studypathSession") || "null");
const sessionUser = existingSession?.email && existingSession?.password
  ? findAccount(existingSession.email, existingSession.password)
  : null;
if (sessionUser && sessionUser.role === existingSession.role) {
  setSelectedRole(sessionUser.role);
  applyRoleView(sessionUser.role);
} else if (existingSession) {
  localStorage.removeItem("studypathSession");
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
    const response = await fetch(apiUrl("/predict"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(data)
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Prediction failed.");
    }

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
    animatePredictionOutput(score);
    modelNameMetric.textContent = result.model_name || "ML API";
    confidenceMetric.textContent = typeof result.confidence === "number" ? `${result.confidence}%` : "--";
    resultSummary.textContent = `ML model predicted student performance as ${result.prediction}. Risk level: ${result.risk_level || risk}. Prediction saved with ID ${result.prediction_id}.`;

    const adjustmentItems = result.prediction_adjustments?.length
      ? result.prediction_adjustments.map((item) => `<li><strong>RULE:</strong> ${item}</li>`)
      : [];

    riskReasons.innerHTML = [
      ...result.reasons.map((item) => `<li><strong>${item.impact.toUpperCase()}:</strong> ${item.reason}</li>`),
      ...adjustmentItems
    ]
      .join("");

    learningPath.innerHTML = result.learning_path
      .map((item) => `<li>${item}</li>`)
      .join("");
  } catch (error) {
    performanceLabel.textContent = "Error";
    riskBadge.textContent = "API Error";
    riskBadge.style.background = "#e7604a";
    animatePredictionOutput(16);
    modelNameMetric.textContent = "Offline";
    confidenceMetric.textContent = "--";
    resultSummary.textContent = error.message || "Backend is not connected. Make sure Flask is running on http://127.0.0.1:5000";
    riskReasons.innerHTML = "<li>Start the Flask backend and try again.</li>";
    learningPath.innerHTML = "<li>Check backend terminal and try again.</li>";
  }
}

window.predictPerformance = predictPerformance;

if (predictButton) {
  predictButton.addEventListener("click", predictPerformance);
}

function escapeCell(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderBatchResults(payload) {
  const summary = payload.summary;
  latestBatchResults = payload.results;

  batchTotal.textContent = summary.total_students;
  batchLow.textContent = summary.low;
  batchAverage.textContent = summary.average;
  batchGood.textContent = summary.good;
  batchExcellent.textContent = summary.excellent;

  batchResultsBody.innerHTML = payload.results.map((item) => {
    const topReason = item.top_reasons?.[0] || "-";
    const pathPreview = item.learning_path?.slice(0, 2).join(" | ") || "-";

    return `
      <tr>
        <td>${escapeCell(item.name)}</td>
        <td>${escapeCell(item.usn)}</td>
        <td><strong>${escapeCell(item.prediction)}</strong></td>
        <td>${escapeCell(item.risk_level)}</td>
        <td>${typeof item.confidence === "number" ? `${item.confidence}%` : "-"}</td>
        <td>${escapeCell(topReason)}</td>
        <td>${escapeCell(pathPreview)}</td>
      </tr>
    `;
  }).join("");

  downloadBatchButton.disabled = payload.results.length === 0;
}

async function uploadCsvForPrediction() {
  if (!csvFile.files.length) {
    uploadStatus.textContent = "Please choose a CSV or Excel file first.";
    return;
  }

  const formData = new FormData();
  formData.append("file", csvFile.files[0]);
  const fileName = csvFile.files[0].name;
  uploadStatus.textContent = `Uploading ${fileName} and running ML predictions...`;

  try {
    const response = await fetch(apiUrl("/upload-csv"), {
      method: "POST",
      body: formData
    });

    const payload = await response.json();

    if (!response.ok) {
      const missing = payload.missing_columns ? ` Missing: ${payload.missing_columns.join(", ")}` : "";
      uploadStatus.textContent = `${payload.error || "File upload failed."}${missing}`;
      return;
    }

    renderBatchResults(payload);
    uploadStatus.textContent = `Completed ${payload.summary.total_students} student predictions.`;
  } catch (error) {
    uploadStatus.textContent = error.message || "Backend is not connected. Make sure Flask is running on http://127.0.0.1:5000";
  }
}

function downloadBatchCsv() {
  if (!latestBatchResults.length) {
    return;
  }

  const headers = ["name", "usn", "department", "semester", "prediction", "model_prediction", "risk_level", "confidence", "top_reason", "learning_path"];
  const rows = latestBatchResults.map((item) => [
    item.name,
    item.usn,
    item.department,
    item.semester,
    item.prediction,
    item.model_prediction,
    item.risk_level,
    item.confidence ?? "",
    item.top_reasons?.[0] || "",
    item.learning_path?.join(" | ") || ""
  ]);

  const csv = [headers, ...rows]
    .map((row) => row.map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(","))
    .join("\n");

  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "batch_prediction_results.csv";
  link.click();
  URL.revokeObjectURL(url);
}

if (uploadCsvButton) {
  uploadCsvButton.addEventListener("click", uploadCsvForPrediction);
}

if (downloadBatchButton) {
  downloadBatchButton.addEventListener("click", downloadBatchCsv);
}

bootAnimations();
