"""The cursor wake of the particle field must be eased: nothing may jump between frames.

The wake is plain arithmetic in frontend/js/gl/cohort-wake.js, so it is checked
with Node (tests/js/wake_check.mjs). Skipped when Node is not installed.
"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")


@pytest.fixture(scope="module")
def wake(tmp_path_factory):
    if NODE is None:
        pytest.skip("node is not installed")
    module = tmp_path_factory.mktemp("wake") / "cohort-wake.mjs"   # .mjs: Node reads it as a module
    module.write_text((ROOT / "frontend/js/gl/cohort-wake.js").read_text())
    done = subprocess.run([NODE, str(ROOT / "tests/js/wake_check.mjs"), str(module)],
                          capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def test_wake_values_are_finite(wake):
    assert wake["finite"]


def test_wake_strength_never_jumps(wake):
    # The old wake dropped a new sample at full strength: 0.3 or more in one frame.
    assert wake["movingFade"] < 0.03


def test_wake_does_not_stutter_with_uneven_pointer_events(wake):
    # A 125 Hz mouse on a 240 Hz screen moves the cursor every other frame. Followed
    # directly, that is a velocity change of about 0.1 on this measure, every frame.
    assert wake["movingJerk"] < 0.02


def test_wake_head_stays_close_to_a_moving_cursor(wake):
    assert wake["movingLag"] < 0.5 * wake["radius"]


def test_wake_trails_behind_a_moving_cursor(wake):
    assert wake["movingTail"] > 0.1


def test_wake_is_a_single_gap_under_a_resting_cursor(wake):
    assert wake["restHead"] == pytest.approx(0.4, abs=0.01)
    assert wake["restChain"] < 0.001


def test_wake_closes_after_the_cursor_stops(wake):
    assert wake["stoppedChain"] < 0.01
