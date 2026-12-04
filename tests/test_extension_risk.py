"""The extension passes the API risk decision on and runs the step-up (TOTP code)."""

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


def test_step_up_sends_the_code_with_the_current_token(result):
    assert result["passed"] == {"ok": True, "risk": {"risk_state": "LOW", "code_accepted": True}}
    report = result["passed_report"]
    assert report["body"] == {"session_id": "s1", "code": "123456"}
    assert report["auth"] == f"Bearer {result['token']}"
    assert result["passed_sign_in"] is False  # no Auth0 sign-in any more


def test_wrong_code_keeps_the_box_open_without_a_count(result):
    assert result["wrong"]["ok"] is False
    assert result["wrong"]["error"] == "Wrong code."
    assert result["wrong"]["risk"]["risk_state"] == "HIGH"
    assert result["last_try"]["error"] == \
        "Wrong code. Last try: another wrong code ends this session."


def test_not_enrolled_leaves_the_session_unchanged(result):
    assert result["not_enrolled"] == {
        "ok": False, "error": "no authenticator is set up for this account", "risk": None}


def test_cancelled_step_up_is_reported_without_a_code(result):
    assert result["cancelled"]["ok"] is False
    assert result["cancelled"]["risk"]["risk_state"] == "CRITICAL"
    assert result["cancelled_report"]["body"] == {"session_id": "s1"}


def test_malformed_code_is_refused_before_the_api(result):
    assert result["invalid"] == {"ok": False, "error": "Invalid step-up request."}
    assert result["invalid_report"] is None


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


def test_step_up_box_asks_for_the_authenticator_code(ui):
    html = ui["box_html"]
    assert 'autocomplete="one-time-code"' in html and 'maxlength="6"' in html
    assert "Cancel" in html and "Verify" in html
    assert ui["empty_code"] == {"open": True, "error": "Enter the 6-digit code.", "input": ""}
    assert ui["wrong_code"] == {"open": True, "error": "Wrong code.", "input": ""}
    assert ui["enter_sent"] is True
    assert ui["right_code"]["open"] is False
    assert ui["right_code"]["chip"] == "ZeroKey risk: LOW | 90% like you"
    assert ui["right_code"]["keystroke_hidden"] is True  # code typing is not telemetry
    # The empty code never reached the extension; Cancel sends no code.
    assert ui["requests"] == [["s2", "000000"], ["s2", "123456"], ["s3", None]]


def test_critical_blocks_the_page_for_good(ui):
    assert ui["critical"]["blocked"] is True and ui["blocked_calls"] == 1
    assert ui["after_critical"] == ui["critical"]
