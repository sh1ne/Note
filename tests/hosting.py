"""Verify the public Noter deployment without signing in or reading user data."""
import hashlib
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from email.parser import Parser
from pathlib import Path
from tempfile import TemporaryDirectory

ORIGIN = "https://noter.ryankrajniak.com"
ROOT = Path(__file__).resolve().parents[1]
POLICIES = Parser().parsestr("\n".join(
    line.strip() for line in (ROOT / "cloudflare/_headers").read_text().splitlines()
    if line.startswith("  ")
))
if POLICIES.get("X-Noter-Host") != "cloudflare-pages":
    raise ValueError("Missing Cloudflare Pages marker in the local headers file")
FILES = ("manifest.json", "sw.js", "recover.html", "icon-180.png", "icon-192.png", "icon-512.png")


def request(path):
    with TemporaryDirectory() as folder:
        headers = Path(folder, "headers")
        body = Path(folder, "body")
        result = subprocess.check_output([
            "curl", "-q", "--fail", "--silent", "--show-error", "--max-time", "30",
            "--proto", "=https", "--dump-header", str(headers), "--output", str(body),
            "--write-out", "%{http_code}", ORIGIN + path,
        ], text=True)
        # A proxy may include an initial CONNECT response.
        block = headers.read_text().strip().split("\n\n")[-1]
        return int(result), Parser().parsestr(block.partition("\n")[2]), body.read_bytes()


def verify(path):
    status, headers, body = request(path)
    target = {"/signup": "/login", "/recover.html": "/recover"}.get(path)
    if target and status in (301, 302, 307, 308):
        if headers.get("Location") not in (target, ORIGIN + target):
            raise ValueError(f"{path} has an unexpected redirect")
        status, headers, body = request(target)
    elif path == "/signup":
        raise ValueError("Signup should redirect to login")
    if status != 200 or not body:
        raise ValueError(f"{path} returned HTTP {status} or an empty response")
    for name, value in POLICIES.items():
        if headers.get(name) != value:
            raise ValueError(f"{path} has a missing or changed {name} header")
    if path[1:] in FILES:
        expected = (ROOT / "public" / path[1:]).read_bytes()
        if path == "/sw.js":
            version = hashlib.sha256(request("/")[2]).hexdigest().encode("ascii")
            expected = expected.replace(b"const build = '';", b"const build = '" + version + b"';")
        if body != expected:
            raise ValueError(f"{path} differs from this checkout")
    elif b"<title>Noter</title>" not in body:
        raise ValueError(f"{path} did not return the Noter page")
    if path in ("/login", "/signup"):
        # The login screen waits for Firebase to restore any previous session.
        script = re.search(rb'src="(/_next/static/chunks/app/[^"]+/login/page-[a-f0-9]+[.]js)"', body)
        if b"Checking sign-in" not in body or not script:
            raise ValueError(f"{path} did not load the sign-in page")
        code, _, login = request(script.group(1).decode("ascii"))
        if code != 200 or b"Owner sign-in only" not in login or b"noter-sign-in" not in login:
            raise ValueError(f"{path} did not load the owner sign-in form")
    if path == "/manifest.json" and json.loads(body)["start_url"] != "/base/now":
        raise ValueError("Unexpected Home Screen route")
    return path


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        output = Path(folder, "response")
        for route in ('/api/backup', '/api/widget'):
            code = subprocess.check_output([
                "curl", "-q", "-sS", "--max-time", "20", "--proto", "=https", "-o", str(output),
                "-w", "%{http_code}", ORIGIN + route
            ], text=True)
            if code != "401" or output.read_bytes() != b"{}":
                raise ValueError(f"Signed-out requests must be denied at {route}")
            print("PASS", route, "signed out")
    code, _, script = request('/noter-widget.js')
    if code != 200 or not script.startswith(b'// Noter Scratch for Scriptable'):
        raise ValueError("Missing Scriptable widget")
    print("PASS /noter-widget.js")
    routes = ["/", "/base/now", "/notebook", "/login", "/signup", *("/" + f for f in FILES)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        for route in pool.map(verify, routes):
            print("PASS", route)
