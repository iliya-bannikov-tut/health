"""Exercise the exact inline parser without credentials or network."""
import textwrap
from pathlib import Path

source = Path(".github/workflows/diagnostics.yml").read_text().split("run: |\n")[1]
scope = {"__name__": "test"}
exec(textwrap.dedent(source), scope)
parse = scope["parse"]
sample = b"2\n0.00 0.10 0.20\nMemAvailable:  2345678 kB\nSwapFree: 0 kB\n50000\noom_kill 0\n"
assert parse(sample) == ("2", "0.00", "0.10", "0.20", "2345678", "0", "50000", "0")
for bad in [b"", sample[:-1], sample + b"extra", sample.replace(b"0.10", b"NaN"),
            sample.replace(b"50000", b"0" * 300), sample.replace(b"kB", b"MB")]:
    try:
        parse(bad)
    except ValueError:
        continue
    raise AssertionError("Unexpected summary accepted")

# Exercise public output with mock SSH. Never use runner secrets or the network.
import base64
import contextlib
import io
import json
import os
import subprocess
from unittest.mock import patch

def encode(value):
    return base64.b64encode(value).decode("ascii")

bundle = encode(json.dumps({"key": encode(b"synthetic"),
    "pin": "192.0.2.1 ssh-ed25519 " + encode(bytes(51))}).encode())

for raw, expected in [(sample, True), (sample.replace(b"2345678", b"1"), False),
                      (sample.replace(b"50000", b"100"), False),
                      (b"1" + sample[1:], False), (sample[:-2] + b"1\n", False),
                      (sample + b"unexpected", False)]:
    output = io.StringIO()
    results = [subprocess.CompletedProcess([], 64, b"", b""),
               subprocess.CompletedProcess([], 0, raw, b"")]
    with patch.dict(os.environ, {"BUNDLE": bundle}), patch.object(
            subprocess, "run", side_effect=results) as ssh, contextlib.redirect_stdout(output):
        try:
            scope["check"]()
        except ValueError:
            assert not expected
        else:
            assert expected
        assert [call.args[0][-1] for call in ssh.call_args_list] == ["id", "summary"]
    assert output.getvalue() == ("Restricted checks passed\n" if expected else "")
