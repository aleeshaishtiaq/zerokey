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


def test_low_and_medium_leave_the_page_alone(ui):
    assert ui["low"]["chip"] == "ZeroKey risk: LOW | 93% like you"
    for state in ("low", "medium"):
        assert ui[state]["dialog"] is False and ui[state]["removed"] is False
        assert ui[state]["disabled"] == [False, False, True, False]  # as the portal had them
        assert ui[state]["blurred"] == [False, False] and ui[state]["held_events"] == 0


def test_high_removes_privileges_under_the_step_up_dialog(ui):
    assert ui["high"]["dialog"] is True and ui["high"]["removed"] is True
    assert ui["high"]["disabled"] == [True, True, True, False]  # search still takes typing
    assert ui["high"]["blurred"] == [True, True]


def test_very_high_disables_every_control_and_blurs_the_data(ui):
    very_high = ui["very_high"]
    assert very_high["dialog"] is False  # silent, no step-up box
    assert very_high["disabled"] == [True, True, True, False]  # topbar, export, billing; search types
    assert very_high["blurred"] == [True, True]  # KPI cards and table
    assert very_high["inner_blurred"] is False  # no double blur inside a blurred block
    assert very_high["heading_blurred"] is False  # page titles stay readable
    assert very_high["nav_disabled"] is False and very_high["held_events"] == 7
    assert very_high["watching"] is True
    assert ui["titles"]["export"] == "This action is not available right now."
    parts = ui["very_high_parts"]
    assert parts["feed_blurred"] is True  # dashboard payments, complaints, alerts
    assert parts["package_blurred"] is False  # packages stay readable
    assert parts["dropdown_disabled"] is True  # dropdown lists do not open
    # Search still types, but no customer data shows and no result opens.
    assert parts["search_typing"] is False
    assert parts["customer_hidden"] == [True, True, True]  # suggestions, profile, details
    assert parts["open_result"] == [True, True, True]


def test_very_high_holds_actions_but_keeps_navigation_and_telemetry(ui):
    events = ui["events"]
    assert events["nav_click"] is False  # sidebar still changes pages
    assert events["typing_letter"] is False  # keystrokes still reach the collector
    assert events["zerokey_dialog"] is False  # the step-up dialog keeps working
    for name in ("person_click", "blurred_click", "button_click", "submit",
                 "enter_on_field", "copy_blurred"):
        assert events[name] is True, name


def test_pages_rendered_later_are_locked_too(ui):
    assert ui["new_page"] == {"table_blurred": True, "button_disabled": True}


def test_popup_form_takes_input_and_closes_but_sends_nothing(ui):
    popup = ui["popup_open"]
    assert popup["fields"] == [False, False]  # name and notes take typing
    assert popup["dropdown"] is True  # area dropdown stays disabled
    assert popup["close"] == [False, False]  # X and Cancel still close it
    assert popup["send"] == [True, True]  # Register / Save stay disabled
    assert popup["marked_field"] is True  # a field marked sensitive stays locked
    events = popup["events"]
    for name in ("typing", "space_in_field", "click_field",
                 "cancel_click", "cancel_icon_click", "close_click"):
        assert events[name] is False, name
    for name in ("choose_area", "register_click", "enter_in_field", "submit"):
        assert events[name] is True, name
    assert popup["page_still_locked"] == [True, True, False, True]


def test_closed_popup_leaves_the_page_locked_as_before(ui):
    closed = ui["popup_closed"]
    assert closed["close"] == [True, True] and closed["send"] == [True, True]
    assert closed["dropdown"] is True
    assert closed["page_still_locked"] == [True, True, False, True]  # search still types
    assert ui["popup_reopened"]["close"] == [False, False]
    assert ui["popup_reopened"]["send"] == [True, True]


def test_low_gives_everything_back_as_it_was(ui):
    back = ui["back_to_low"]
    assert back["disabled"] == [False, False, True, False] and back["blurred"] == [False, False]
    assert back["held_events"] == 0 and back["watching"] is False and back["dialog"] is False
    restored = ui["restored"]
    assert restored["export_title"] == "Export CSV" and restored["quick_title"] is None
    assert restored["new_button"] is False and restored["new_table"] is False
    assert restored["leftover_marks"] == 0 and restored["button_click"] is False


def test_step_up_box_asks_for_the_authenticator_code(ui):
    html = ui["box_html"]
    assert 'autocomplete="one-time-code"' in html and 'maxlength="6"' in html
    assert "Cancel" in html and "Verify" in html
    assert "stays locked until you verify" in html
    assert ui["empty_code"] == {"open": True, "error": "Enter the 6-digit code.", "input": ""}
    assert ui["wrong_code"] == {"open": True, "error": "Wrong code.", "input": "", "removed": True}
    assert ui["enter_sent"] is True
    assert ui["right_code"]["open"] is False
    assert ui["right_code"]["chip"] == "ZeroKey risk: LOW | 90% like you"
    assert ui["right_code"]["removed"] is False  # correct code gives the page back
    assert ui["right_code"]["keystroke_hidden"] is True  # code typing is not telemetry
    # The empty code never reached the extension; Cancel sends nothing.
    assert ui["requests"] == [["s2", "000000"], ["s2", "123456"]]


def test_cancel_keeps_the_page_locked_without_ending_the_session(ui):
    cancel = ui["cancel"]
    assert cancel["open"] is False and cancel["blocked"] is False
    assert cancel["removed"] is True  # still blurred and disabled
    assert cancel["chip"] == "ZeroKey risk: HIGH | 20% like you | Click to verify"
    assert cancel["chip_role"] == "button"
    # The next HIGH window does not push the dialog back on the user.
    assert ui["next_high"] == {"open": False, "removed": True}
    assert ui["after_cancel_very_high"] == {
        "open": False, "chip": "ZeroKey risk: VERY HIGH | 10% like you"}
    # Clicking the chip opens the code dialog again.
    assert ui["chip_reopens"] == {"open": True, "chip": "ZeroKey risk: HIGH | 25% like you"}
    # After LOW, a new HIGH asks for the code again.
    assert ui["new_high_after_low"] is True
    # After Cancel, the same risk leaves the dialog closed; a higher risk asks again.
    assert ui["risk_rose"] == {"same_risk_open": False, "higher_risk_open": True}


def test_critical_blocks_the_page_for_good(ui):
    assert ui["critical"]["blocked"] is True and ui["blocked_calls"] == 1
    assert ui["after_critical"] == ui["critical"]
