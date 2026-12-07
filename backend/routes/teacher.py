"""Teacher-only API. Every route here requires a login, and every unsafe
method also requires the CSRF header (checked in check_access below, so a new
route added to this blueprint is protected automatically)."""

from flask import Blueprint, current_app, jsonify, request

import database
from backend import auth
from backend.batch import predict_batch, read_upload
from backend.errors import ApiError
from backend.extensions import config_limit, limiter
from backend.security import require_csrf
from backend.validation import query_int

bp = Blueprint("teacher", __name__)


@bp.before_request
def check_access():
    user = auth.current_user()
    if user is None:
        raise ApiError(401, "auth_required", "Please log in as a teacher to use this feature.")
    if user["role"] not in auth.ROLES:
        raise ApiError(403, "forbidden", "Your account cannot use this feature.")
    require_csrf()


@bp.post("/api/batch")
@bp.post("/upload-csv")  # legacy alias
@limiter.limit(config_limit("RATE_LIMIT_BATCH"))
def batch():
    service = current_app.extensions["model_service"]
    if not service.loaded:
        raise ApiError(503, "model_unavailable", "The prediction model is not available right now.")
    frame = read_upload(request.files.get("file"), current_app.config)
    # Batch results are returned to the teacher only; they are not saved to history.
    return jsonify(predict_batch(frame, service))


@bp.get("/api/history")
@bp.get("/history")  # legacy alias
def history():
    max_limit = current_app.config["HISTORY_MAX_LIMIT"]
    limit = query_int("limit", 25, 1, max_limit)
    offset = query_int("offset", 0, 0, 10**9)
    items, total = database.list_predictions(current_app.config["DATABASE_PATH"], limit, offset)
    return jsonify({"items": items, "total": total, "limit": limit, "offset": offset})


@bp.get("/api/stats")
def stats():
    return jsonify(database.prediction_stats(current_app.config["DATABASE_PATH"]))
