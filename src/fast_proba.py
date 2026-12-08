"""A faster ``predict_proba`` for the deployed SVM, used by the explanations.

Why this exists
---------------
One explanation needs the model's probabilities for 256 x 64 = 16,384 rows
(see explainability.py). The deployed model is an RBF support vector machine
whose pairwise margins feed a small logistic regression. scikit-learn computes
those margins one row at a time on one core, which takes about 0.45 s for a
batch that size. The same arithmetic written as two matrix products takes
about a third of that.

What it computes
----------------
Exactly what the fitted scikit-learn objects compute, in the same order:

    features -> preprocessor -> RBF kernel against the support vectors
             -> one-vs-one margins -> final logistic regression

Nothing is approximated. Rows that repeat (about a third of an explanation
batch does) are computed once and copied. Before the fast function is handed out it is checked
against ``model.predict_proba`` on the rows it is given; if the two differ by
more than 1e-9, or the model is not the expected shape, ``build`` returns None
and the caller keeps using scikit-learn.
"""

import logging

import numpy as np

logger = logging.getLogger(__name__)

CHUNK_ROWS = 4096      # keeps the kernel matrix near 40 MB instead of 170 MB
TOLERANCE = 1e-9


def _parts(pipeline):
    """Return (preprocessor, svc, final_estimator) or None if the model is another shape."""
    try:
        from sklearn.ensemble import StackingClassifier
        from sklearn.pipeline import Pipeline
        from sklearn.svm import SVC
    except ImportError:
        return None
    if not isinstance(pipeline, Pipeline) or len(pipeline.steps) != 2:
        return None
    preprocessor, stack = pipeline.steps[0][1], pipeline.steps[1][1]
    if not isinstance(stack, StackingClassifier) or getattr(stack, "passthrough", False):
        return None
    estimators = getattr(stack, "estimators_", None)
    if not estimators or len(estimators) != 1 or list(getattr(stack, "stack_method_", [])) != ["decision_function"]:
        return None
    svc = estimators[0]
    if not isinstance(svc, SVC) or svc.kernel != "rbf" or svc.decision_function_shape != "ovo":
        return None
    if len(svc.classes_) < 3 or hasattr(svc.support_vectors_, "toarray"):
        return None
    return preprocessor, svc, stack.final_estimator_


def _pair_weights(svc):
    """Matrix W (support vectors x class pairs) so that margins = K @ W + intercept."""
    n_classes = len(svc.classes_)
    starts = np.concatenate([[0], np.cumsum(svc.n_support_)])
    weights = np.zeros((svc.support_vectors_.shape[0], n_classes * (n_classes - 1) // 2))
    pair = 0
    for i in range(n_classes):
        for j in range(i + 1, n_classes):
            rows_i = slice(starts[i], starts[i + 1])
            rows_j = slice(starts[j], starts[j + 1])
            weights[rows_i, pair] = svc.dual_coef_[j - 1, rows_i]
            weights[rows_j, pair] = svc.dual_coef_[i, rows_j]
            pair += 1
    return weights


def build(pipeline, check_frame):
    """Return a function ``frame -> probabilities`` equal to ``pipeline.predict_proba``, or None.

    check_frame: a feature frame used to verify the fast function against
    scikit-learn before it is trusted.
    """
    parts = _parts(pipeline)
    if parts is None:
        return None
    preprocessor, svc, final = parts
    try:
        vectors = np.ascontiguousarray(svc.support_vectors_, dtype=float)
        gamma = float(svc._gamma)
        weights = _pair_weights(svc)
        intercept = np.asarray(svc.intercept_, dtype=float)
        vector_norms = np.einsum("ij,ij->i", vectors, vectors)

        projection = np.random.default_rng(0).standard_normal(vectors.shape[1])

        def predict_proba(frame):
            X = np.asarray(preprocessor.transform(frame), dtype=float)
            # Group identical rows through a one-number summary of each row, then
            # confirm the groups really are identical before relying on them.
            _, first, inverse = np.unique(X @ projection, return_index=True, return_inverse=True)
            if len(first) < 0.9 * len(X) and np.array_equal(X[first][inverse], X):
                return _proba(X[first])[inverse]
            return _proba(X)

        def _proba(X):
            margins = np.empty((X.shape[0], weights.shape[1]))
            for start in range(0, X.shape[0], CHUNK_ROWS):
                rows = X[start:start + CHUNK_ROWS]
                kernel = rows @ vectors.T
                kernel *= 2.0
                kernel -= np.einsum("ij,ij->i", rows, rows)[:, None]
                kernel -= vector_norms[None, :]
                kernel *= gamma
                np.exp(kernel, out=kernel)
                margins[start:start + CHUNK_ROWS] = kernel @ weights
            margins += intercept
            return final.predict_proba(margins)

        difference = np.abs(predict_proba(check_frame) - pipeline.predict_proba(check_frame)).max()
    except Exception:
        logger.warning("Fast SVM probabilities could not be built; using scikit-learn's.", exc_info=True)
        return None
    if not difference <= TOLERANCE:
        logger.warning("Fast SVM probabilities differ from scikit-learn's by %.3g; using scikit-learn's.", difference)
        return None
    return predict_proba
