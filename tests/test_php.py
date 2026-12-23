import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
LAB = ROOT / "hostinger_lab"
EMAIL = "sanjeevvkrishna@gmail.com"


def find_php():
    for candidate in (os.environ.get("PHP_BIN"), str(Path(os.environ.get("TEMP", "")) / "php-dl" / "php" / "php.exe"), shutil.which("php")):
        if candidate and Path(candidate).exists():
            return candidate
    return None


PHP = find_php()
pytestmark = pytest.mark.skipif(PHP is None, reason="PHP not available")


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Fake(BaseHTTPRequestHandler):
    calls = []

    def log_message(self, *a):
        pass

    def do_GET(self):
        body = json.dumps({"data": [{"id": "models/gemini-3.8-flash"}, {"id": "text-embedding-1"}]}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Fake.calls.append(payload["model"])
        if payload["model"] == "old-model":
            body, code = b'{"error":{"message":"no longer available, use models/new-model"}}', 404
        else:
            body, code = json.dumps({"choices": [{"message": {"content": "hi from " + payload["model"]}}]}).encode(), 200
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@pytest.fixture(scope="module")
def php(tmp_path_factory):
    data = tmp_path_factory.mktemp("labdata")
    up = HTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=up.serve_forever, daemon=True).start()
    port = free_port()
    env = dict(os.environ, LAB_DATA_DIR=str(data), LAB_MAIL_MODE="file", LAB_SITE_URL=f"http://127.0.0.1:{port}",
               LAB_TEST_ALLOW_HTTP_UPSTREAM="1", LAB_BASE_PATH="")
    proc = subprocess.Popen([PHP, "-S", f"127.0.0.1:{port}", "-t", str(LAB), str(LAB / "router.php")], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    yield {"port": port, "data": data, "upstream": f"http://127.0.0.1:{up.server_port}"}
    proc.terminate()
    up.shutdown()


def call(php, method, path, body=None, cookie=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", php["port"], timeout=20)
    h = dict(headers or {})
    if cookie:
        h["Cookie"] = cookie
    data = None
    if body is not None:
        data = json.dumps(body)
        h["Content-Type"] = "application/json"
    conn.request(method, path, data, h)
    r = conn.getresponse()
    raw = r.read()
    out = (r.status, dict((k.lower(), v) for k, v in r.getheaders()), raw)
    conn.close()
    return out


def outbox(php):
    p = php["data"] / "outbox.log"
    return [json.loads(x) for x in p.read_text().splitlines()] if p.exists() else []


def test_flow_and_protection(php):
    # logged out: redirect and 401
    s, h, _ = call(php, "GET", "/")
    assert s == 302 and h["location"].endswith("/login")
    assert call(php, "GET", "/api/commands")[0] == 401
    assert call(php, "POST", "/api/chat", {"x": 1})[0] == 401
    assert call(php, "GET", "/login")[0] == 200
    assert json.loads(call(php, "GET", "/api/auth/state")[2]) == {"passwordSet": False}
    # no password yet
    assert call(php, "POST", "/api/login", {"email": EMAIL, "password": "whatever123"})[0] == 409
    # wrong email gets same generic answer and sends no mail
    s, _, b = call(php, "POST", "/api/auth/request", {"email": "evil@example.com"})
    assert s == 200 and outbox(php) == []
    # setup link
    assert call(php, "POST", "/api/auth/request", {"email": EMAIL})[0] == 200
    mail = outbox(php)[-1]
    assert mail["to"] == EMAIL and "Create your password" in mail["subject"]
    token = re.search(r"token=([0-9a-f]{64})", mail["text"]).group(1)
    assert json.loads(call(php, "GET", "/api/auth/token?token=" + token)[2])["valid"] is True
    assert json.loads(call(php, "GET", "/api/auth/token?token=bad")[2])["valid"] is False
    # weak password rejected, token still usable
    assert call(php, "POST", "/api/auth/reset", {"token": token, "password": "short"})[0] == 400
    assert call(php, "POST", "/api/auth/reset", {"token": "bad", "password": "longenough123"})[0] == 400
    assert call(php, "POST", "/api/auth/reset", {"token": token, "password": "first-password-1"})[0] == 200
    # token single use
    assert call(php, "POST", "/api/auth/reset", {"token": token, "password": "another-password-1"})[0] == 400
    # wrong login, then right login
    assert call(php, "POST", "/api/login", {"email": EMAIL, "password": "nope"})[0] == 401
    assert call(php, "POST", "/api/login", {"email": "other@x.com", "password": "first-password-1"})[0] == 401
    s, h, _ = call(php, "POST", "/api/login", {"email": EMAIL.upper(), "password": "first-password-1"})
    assert s == 200
    cookie = h["set-cookie"].split(";")[0]
    assert "httponly" in h["set-cookie"].lower() and "samesite=strict" in h["set-cookie"].lower()
    # logged in
    assert call(php, "GET", "/api/session", cookie=cookie)[0] == 200
    assert json.loads(call(php, "GET", "/api/session", cookie=cookie)[2])["authenticated"] is True
    s, h, b = call(php, "GET", "/", cookie=cookie)
    assert s == 200 and b"<html" in b.lower() and h["cache-control"] == "no-store"
    assert call(php, "GET", "/app.js", cookie=cookie)[0] == 200
    assert call(php, "GET", "/login", cookie=cookie)[0] == 302
    # protected files
    for bad in ("/../config.php", "/%2e%2e/config.php", "/data/store.php", "/lib/auth.php", "/router.php", "/.htaccess"):
        assert call(php, "GET", bad, cookie=cookie)[0] == 404, bad
    # cross-site POST blocked
    assert call(php, "POST", "/api/logout", {}, cookie=cookie, headers={"Origin": "https://evil.example"})[0] == 403
    # forgot password: reset invalidates old session
    assert call(php, "POST", "/api/auth/request", {"email": EMAIL})[0] == 200
    mail = outbox(php)[-1]
    assert "Reset your password" in mail["subject"]
    token2 = re.search(r"token=([0-9a-f]{64})", mail["text"]).group(1)
    assert call(php, "POST", "/api/auth/reset", {"token": token2, "password": "second-password-2"})[0] == 200
    assert call(php, "GET", "/api/commands", cookie=cookie)[0] == 401
    assert call(php, "POST", "/api/login", {"email": EMAIL, "password": "first-password-1"})[0] == 401
    s, h, _ = call(php, "POST", "/api/login", {"email": EMAIL, "password": "second-password-2"})
    assert s == 200
    cookie = h["set-cookie"].split(";")[0]
    # relay with fallback to the model named in the error
    s, _, b = call(php, "POST", "/api/chat", {"api_key": "k", "base_url": php["upstream"], "model": "old-model",
                                              "messages": [{"role": "user", "content": "hi"}]}, cookie=cookie)
    assert s == 200 and json.loads(b)["text"] == "hi from new-model"
    # validation
    assert call(php, "POST", "/api/chat", {"api_key": "", "base_url": php["upstream"], "model": "m", "messages": []}, cookie=cookie)[0] == 400
    # logout
    assert call(php, "POST", "/api/logout", {}, cookie=cookie)[0] == 200
    assert call(php, "GET", "/api/commands", cookie=cookie)[0] == 401


def test_rate_limit_and_private_hosts(php):
    codes = [call(php, "POST", "/api/login", {"email": EMAIL, "password": "bad-guess"})[0] for _ in range(7)]
    assert codes[0] == 401 and codes[-1] == 429
    ok = call(php, "POST", "/api/login", {"email": EMAIL, "password": "second-password-2"})
    assert ok[0] == 429  # still locked even with the right password
