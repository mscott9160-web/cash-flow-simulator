import re
from pathlib import Path

import pytest


ROOT = Path(__file__).parents[2]


@pytest.mark.parametrize("name", ["requirements", "requirements-audit"])
def test_every_python_package_has_an_exact_version_and_hashes(name):
    wanted = re.findall(r"^[\w.-]+", (ROOT / f"backend/{name}.in").read_text(encoding="utf-8"), re.MULTILINE)
    packages = re.split(r"^(?=\w)", (ROOT / f"backend/{name}.txt").read_text(encoding="utf-8"), flags=re.MULTILINE)[1:]
    for package in packages:
        assert re.match(r"[\w.-]+(\[\w+\])?==[\w.]+ .*\\\n +--hash=sha256:[0-9a-f]{64}", package), package.splitlines()[0]
    assert {package.lower() for package in wanted} <= {re.match(r"[\w.-]+", package)[0] for package in packages}


def test_every_action_is_fixed_to_a_commit():
    for workflow in (ROOT / ".github/workflows").glob("*.yml"):
        for action in re.findall(r"uses: (.+)", workflow.read_text(encoding="utf-8")):
            assert re.fullmatch(r"[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+", action), f"{workflow.name}: {action}"
