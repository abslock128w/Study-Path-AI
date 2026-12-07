"""Loading the trained model safely and turning students into predictions.

Why the hash check: a .pkl file is unpickled, and unpickling can run arbitrary
code. We compare the SHA-256 of the exact bytes we are about to unpickle with
ml/model_manifest.json and refuse to start if the manifest or its entry is
missing, malformed or different (fail closed). The file is read into memory
once and those same bytes are hashed and loaded, so the file cannot be swapped
between the check and the load. This is the only place the backend unpickles
the model; explanations reuse the verified in-memory bundle.

Development escape hatch: STUDYPATH_ALLOW_UNVERIFIED_MODEL=1 loads the model
even when the check fails, with a loud warning. Never set it in production.
"""

from pathlib import Path
import hashlib
import hmac
import io
import json
import logging
import os

import joblib
import numpy as np

import explainability
import learning_path as learning_path_module
from guardrails import PERFORMANCE_ORDER, academic_advisories, risk_level_for_prediction
from model_features import RAW_INPUT_COLUMNS, build_feature_frame

logger = logging.getLogger("studypath.model")

REQUIRED_BUNDLE_KEYS = ("model", "performance_encoder")
ALLOW_UNVERIFIED_ENV = "STUDYPATH_ALLOW_UNVERIFIED_MODEL"

# Verified bundles keyed by their SHA-256, so creating several apps (tests, the
# reloader) does not unpickle the same 25 MB file again.
_VERIFIED_BUNDLES = {}


class ModelIntegrityError(RuntimeError):
    """The model file does not match the manifest; we must not unpickle it."""


class ModelUnavailableError(RuntimeError):
    """No model is loaded, so predictions cannot be made."""


def unverified_model_allowed():
    return os.environ.get(ALLOW_UNVERIFIED_ENV, "").strip() == "1"


def expected_sha256(manifest_path, model_filename):
    """Return the expected hash from the manifest; ModelIntegrityError if there is none."""
    manifest_path = Path(manifest_path)
    if not manifest_path.exists():
        raise ModelIntegrityError(f"No model manifest at {manifest_path.name}; refusing to load {model_filename}.")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        expected = manifest[model_filename]["sha256"]
    except (ValueError, KeyError, TypeError) as error:
        raise ModelIntegrityError(
            f"{manifest_path.name} has no valid sha256 entry for {model_filename}."
        ) from error
    if not isinstance(expected, str) or len(expected) != 64:
        raise ModelIntegrityError(f"{manifest_path.name} has a malformed sha256 for {model_filename}.")
    return expected.lower()


def load_verified_bundle(model_path, manifest_path):
    model_path = Path(model_path)
    data = model_path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    try:
        expected = expected_sha256(manifest_path, model_path.name)
        if not hmac.compare_digest(digest, expected):
            raise ModelIntegrityError(
                f"SHA-256 of {model_path.name} does not match {Path(manifest_path).name}; refusing to load it."
            )
    except ModelIntegrityError as error:
        if not unverified_model_allowed():
            raise
        logger.warning(
            "%s Loading it WITHOUT integrity check because %s=1 (development only).",
            error, ALLOW_UNVERIFIED_ENV,
        )

    if digest not in _VERIFIED_BUNDLES:
        bundle = joblib.load(io.BytesIO(data))
        if not isinstance(bundle, dict) or any(key not in bundle for key in REQUIRED_BUNDLE_KEYS):
            raise ModelIntegrityError(f"{model_path.name} is not a valid model package.")
        _VERIFIED_BUNDLES[digest] = bundle
    return _VERIFIED_BUNDLES[digest]


def load_metrics(metrics_path):
    metrics_path = Path(metrics_path)
    if not metrics_path.exists():
        return {}
    try:
        return json.loads(metrics_path.read_text(encoding="utf-8"))
    except ValueError:
        logger.warning("Could not parse %s; serving empty metrics.", metrics_path.name)
        return {}


class ModelService:
    """Wraps the model bundle and exposes batch-friendly prediction helpers."""

    def __init__(self, bundle=None, metrics=None):
        self.bundle = bundle
        self.metrics = metrics or {}
        if bundle is None:
            self.model = None
            self.model_name = "Unavailable"
            self.version = "-"
            self.feature_columns = []
            self.classes = list(PERFORMANCE_ORDER)
            return

        self.model = bundle["model"]
        encoder = bundle["performance_encoder"]
        self.model_name = str(bundle.get("model_name", "Best Model"))
        self.version = str(bundle.get("version", "2.0"))
        self.feature_columns = list(bundle.get("feature_columns", RAW_INPUT_COLUMNS))
        self.classes = list(bundle.get("classes", encoder.classes_.tolist()))
        # Labels in the same order as the columns of predict_proba().
        model_classes = getattr(self.model, "classes_", encoder.classes_)
        if len(model_classes) and isinstance(model_classes[0], str):
            self.column_labels = [str(label) for label in model_classes]
        else:
            self.column_labels = [str(label) for label in encoder.inverse_transform(np.asarray(model_classes))]
        self.encoder = encoder

    @classmethod
    def from_files(cls, model_path, manifest_path, metrics_path):
        metrics = load_metrics(metrics_path)
        if not Path(model_path).exists():
            logger.error("Model file %s not found; predictions are disabled.", model_path)
            return cls(None, metrics)
        # ModelIntegrityError is deliberately not caught: the app must not start.
        return cls(load_verified_bundle(model_path, manifest_path), metrics)

    @property
    def loaded(self):
        return self.model is not None

    # ----------------------------------------------------------------------

    def model_outputs(self, students):
        """Run the model ONCE for a list of normalised students.

        Returns a list of (model_label, probability_dict_or_None). The label is
        the arg-max of predict_proba, which is exactly what predict() returns
        for these classifiers, so we avoid running the ensemble twice.
        """
        if not self.loaded:
            raise ModelUnavailableError("The prediction model is not loaded.")
        if not students:
            return []

        frame = build_feature_frame(students)
        if hasattr(self.model, "predict_proba"):
            matrix = np.asarray(self.model.predict_proba(frame), dtype=float)
            outputs = []
            for row in matrix:
                label = self.column_labels[int(np.argmax(row))]
                probabilities = {name: 0.0 for name in PERFORMANCE_ORDER}
                for name, value in zip(self.column_labels, row):
                    if name in probabilities:
                        probabilities[name] = round(float(value), 4)
                outputs.append((label, probabilities))
            return outputs

        encoded = self.model.predict(frame)
        labels = [
            value if isinstance(value, str) else self.encoder.inverse_transform([int(value)])[0]
            for value in encoded
        ]
        return [(str(label), None) for label in labels]

    def predict_students(self, students, reasons="model"):
        """Model prediction + advisories (+ reasons and learning path) for many students.

        The prediction is always the model's own; the academic rules only add
        advisories (see src/guardrails.py for why they no longer override).

        reasons chooses how "reasons" (and the learning path built from them)
        are produced:
          "model" - explain_prediction(): model-based, a few ms per student.
                    Used for a single /api/predict.
          "quick" - quick_reasons(): rule-based, microseconds. Used for batch
                    uploads, where 10,000 model explanations would take minutes.
          None    - no reasons or learning path at all (/api/simulate).
        """
        results = []
        for student, (prediction, probabilities) in zip(students, self.model_outputs(students)):
            result = {
                "prediction": prediction,
                "model_prediction": prediction,  # kept for API compatibility; always equal
                "risk_level": risk_level_for_prediction(prediction),
                "confidence": confidence_for(prediction, probabilities),
                "class_probabilities": probabilities or {name: 0.0 for name in PERFORMANCE_ORDER},
                "prediction_adjustments": [],  # kept for API compatibility; always empty
                "advisories": academic_advisories(student),
            }
            if reasons is not None:
                student_reasons = self.explain(student) if reasons == "model" else self.quick_reasons(student)
                result["reasons"] = student_reasons
                result["learning_path"] = learning_path_module.build_learning_path(
                    prediction, student_reasons, student
                )
            results.append(result)
        return results

    def explain(self, student):
        """Reasons for one student, computed with OUR verified model bundle.

        The bundle is always passed in, so explainability never loads a model
        from disk on the backend's behalf.
        """
        if self.bundle is None:
            raise ModelUnavailableError("The prediction model is not loaded.")
        return explainability.explain_prediction(student, bundle=self.bundle)

    def quick_reasons(self, student):
        """Cheap rule-based reasons; falls back to explain() if not available."""
        quick = getattr(explainability, "quick_reasons", None)
        if quick is None:
            return self.explain(student)
        return quick(student)

    def predict_one(self, student):
        """Full single prediction including the optional ML extras."""
        result = self.predict_students([student], reasons="model")[0]
        result["contributions"] = optional_list(
            explainability, "feature_contributions", student, self.bundle
        )
        result["learning_plan"] = optional_list(
            learning_path_module, "build_learning_plan", result["prediction"], result["reasons"], student
        )
        return result


def confidence_for(prediction, probabilities):
    """Probability (0-100) the model gives its own predicted category."""
    if not probabilities:
        return None
    if prediction in probabilities:
        return round(probabilities[prediction] * 100, 2)
    return round(max(probabilities.values()) * 100, 2)


def optional_list(module, function_name, *args):
    """Call a helper the ML engineer may or may not have added yet.

    Missing function or any error -> [] so the main prediction still works.
    """
    function = getattr(module, function_name, None)
    if function is None:
        return []
    try:
        value = function(*args)
        if not isinstance(value, list):
            return []
        # Round-trip through JSON so numpy numbers become plain numbers and
        # anything that cannot be sent to the browser fails here, not later.
        return json.loads(json.dumps(value, default=_numpy_to_builtin, allow_nan=False))
    except Exception:
        logger.warning("%s.%s failed; returning []", module.__name__, function_name, exc_info=True)
        return []


def _numpy_to_builtin(value):
    if isinstance(value, np.generic):
        return value.item()
    raise TypeError(f"{type(value).__name__} is not JSON serialisable")
