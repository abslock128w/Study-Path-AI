"""StudyPath AI Flask backend.

The shared ML helpers in ``src/`` (model_features, explainability, ...) are
plain modules, not a package, and the ML scripts import them by their short
names. We put ``src/`` on ``sys.path`` once here so the backend imports them the
same way.
"""

from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = PROJECT_ROOT / "src"

if str(SRC_DIR) not in sys.path:
    sys.path.append(str(SRC_DIR))
