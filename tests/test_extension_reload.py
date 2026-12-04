"""Collection keeps working across an extension reload or update."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

HARNESS = Path(__file__).with_name("extension_reload_harness.js")
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


@pytest.fixture(scope="module")
def result():
    output = subprocess.run(["node", str(HARNESS)], capture_output=True, text=True, check=True)
    return json.loads(output.stdout)


def test_open_portal_tabs_are_refreshed_after_install_or_update(result):
    assert "https://portal.test/*" in result["background"]["queried"]
    assert result["background"]["reloaded"] == [7, 9]


def test_old_page_stops_with_a_refresh_hint_instead_of_crashing(result):
    assert result["page"]["threw"] is False
    assert "Refresh this page" in result["page"]["status"]
