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
