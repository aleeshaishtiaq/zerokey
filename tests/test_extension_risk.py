"""The extension passes the API risk decision on and runs the step-up."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

HARNESS = Path(__file__).with_name("risk_step_up_harness.js")
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


@pytest.fixture(scope="module")
def result():
    output = subprocess.run(["node", str(HARNESS)], capture_output=True, text=True,
                            encoding="utf-8", check=True)
    return json.loads(output.stdout)


def test_telemetry_response_risk_reaches_the_portal(result):
    assert result["window_risk"] == {"risk_state": "HIGH", "action": "STEP_UP"}


def test_step_up_asks_for_a_fresh_sign_in_and_reports_a_pass(result):
    assert result["passed"]["ok"] is True
    assert result["passed"]["risk"]["risk_state"] == "LOW"
    params = result["passed_authorize"]
    assert params["prompt"] == "login" and params["max_age"] == "0"
    assert params["zerokey_step_up"] == "1"
    report = result["passed_report"]
    assert report["body"] == {"session_id": "s1", "passed": True}
    assert report["auth"] == f"Bearer {result['new_token']}"
    assert result["token_after"] == result["new_token"]


def test_cancelled_step_up_is_reported_as_failed(result):
    assert result["cancelled"]["ok"] is False
    assert result["cancelled"]["risk"]["risk_state"] == "CRITICAL"
    assert result["cancelled_report"]["body"] == {"session_id": "s1", "passed": False}


@pytest.fixture(scope="module")
def ui():
    harness = Path(__file__).with_name("risk_ui_harness.js")
    output = subprocess.run(["node", str(harness)], capture_output=True, text=True,
                            encoding="utf-8", check=True)
    return json.loads(output.stdout)


def test_low_and_high_show_status_and_step_up_dialog(ui):
    assert ui["low"]["chip"] == "ZeroKey risk: LOW | 93% like you"
    assert ui["low"]["dialog"] is False
    assert ui["high"]["dialog"] is True and ui["high"]["disabled"] == [False, True]


def test_very_high_disables_sensitive_controls_until_verified(ui):
    assert ui["very_high"]["disabled"] == [True, True] and ui["very_high"]["blockers"] == 3
    assert ui["very_high"]["dialog"] is False  # silent, no step-up box
    assert ui["very_high"]["blurred"] == [True, True]
    assert ui["back_to_low"]["blurred"] == [False, False]
    # Back to LOW: controls return to how the portal had them.
    assert ui["back_to_low"]["disabled"] == [False, True] and ui["back_to_low"]["blockers"] == 0
    assert ui["back_to_low"]["dialog"] is False


def test_critical_blocks_the_page_for_good(ui):
    assert ui["critical"]["blocked"] is True and ui["blocked_calls"] == 1
    assert ui["after_critical"] == ui["critical"]
