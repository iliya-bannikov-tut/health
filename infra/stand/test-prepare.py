# Synthetic first-install checks. Do not print generated configuration.
import re
import stat
import tempfile
import uuid
from pathlib import Path
from prepare import stage

with tempfile.TemporaryDirectory() as root:
    target = Path(root) / "stage"
    for invalid in ("", "localhost", "192.0.2.1", "a..example.org", "../a.org",
                    "ok.example.org;return 200", "bad.example.org\n", "*.example.org"):
        try:
            stage(invalid, target)
        except ValueError:
            assert not target.exists()
        else:
            raise AssertionError("Invalid hostname accepted")
    host = "preview.example.net"
    stage(host, target)
    assert stat.S_IMODE(target.stat().st_mode) == 0o700
    assert all(stat.S_IMODE(p.stat().st_mode) == 0o600 for p in target.iterdir())
    config = (target / "runtime.env").read_text()
    data = dict(line.split("=", 1) for line in config.splitlines())
    assert data["HUB_HOST"] == host and uuid.UUID(data["WORKER_OWNER_ID"]).version == 4
    passwords = {data[k] for k in ("POSTGRES_PASSWORD", "DB_PASSWORD", "REDIS_PASSWORD")}
    assert len(passwords) == 3 and all(re.fullmatch("[0-9a-f]{64}", p) for p in passwords)
    http = (target / "acme.conf").read_text()
    https = (target / "https.conf").read_text()
    assert "return 404;" in http and "proxy_pass" not in http and "listen 443" not in http
    assert "acme-challenge" in http and "return 308" not in http
    assert "hub.example.org" not in https and f"server_name {host};" in https
    assert f"/live/{host}/" in https and "proxy_pass http://127.0.0.1:13461;" in https
    try:
        stage(host, target)
    except FileExistsError:
        assert (target / "runtime.env").read_text() == config
    else:
        raise AssertionError("Replaced existing credentials")
