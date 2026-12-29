"""Stage a first installation under a new private directory. Never activate services."""
import os
import re
import secrets
import sys
import uuid
from pathlib import Path


def stage(host, dest):
    labels = host.split(".")
    if (len(labels) < 2 or len(host) > 253 or labels[-1].isdigit() or
            not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", s)
                    for s in labels)):
        raise ValueError("Invalid hostname")
    template = Path(__file__).with_name("nginx.conf").read_text(encoding="utf-8")
    http, sep, tls = template.partition("\nserver {\n    listen 443 ssl;")
    redirect = "return 308 https://hub.example.org$uri;"
    if not sep or http.count(redirect) != 1 or "listen 80;" not in http:
        raise ValueError("Unexpected vhost template")
    if os.name != "posix":
        raise SystemExit("POSIX file permissions required")
    dest.mkdir(mode=0o700)
    def write(name, data):
        with (dest / name).open("x", encoding="utf-8", newline="\n") as file:
            os.fchmod(file.fileno(), 0o600)
            file.write(data)
    write("hostname", host + "\n")
    write("acme.conf", http.replace(redirect, "return 404;").replace("hub.example.org", host) + "\n")
    write("https.conf", template.replace("hub.example.org", host))
    passwords = ("POSTGRES_PASSWORD", "DB_PASSWORD", "REDIS_PASSWORD")
    write("runtime.env", "".join(f"{key}={secrets.token_hex(32)}\n" for key in passwords)
          + f"WORKER_OWNER_ID={uuid.uuid4()}\nHUB_HOST={host}\n")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Expected a hostname and a new staging directory")
    os.umask(0o077)
    stage(sys.argv[1], Path(sys.argv[2]))
