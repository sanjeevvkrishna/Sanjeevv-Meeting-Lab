import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
import webbrowser
from functools import partial
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HOST = os.environ.get("LAB_HOST", "127.0.0.1")
PORT = int(os.environ.get("LAB_PORT", "8000"))
STATIC_DIR = Path(__file__).parent / "static"
MAX_BODY_BYTES = 4 * 1024 * 1024
UPSTREAM_TIMEOUT_SECONDS = 60
# On a public server set LAB_ALLOWED_ORIGINS="https://lab.example.com" (comma separated).
ALLOWED_ORIGINS = {f"http://{HOST}:{PORT}", f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"} | {
    origin.strip().rstrip("/") for origin in os.environ.get("LAB_ALLOWED_ORIGINS", "").split(",") if origin.strip()
}
COMMAND_NAMES = {"toggle-live", "suggest-now", "toggle-panel", "toggle-capture"}
DETECT_CACHE_SECONDS = 4

# ---- Login (enabled when LAB_USERNAME and a password are set) ----
SESSION_COOKIE = "lab_session"
SESSION_SECONDS = 12 * 3600
LOGIN_MAX_FAILS = 5
LOGIN_WINDOW_SECONDS = 300
PBKDF2_ITERATIONS = 240_000
_login_fails: dict[str, list[float]] = {}
_login_lock = threading.Lock()


def hash_password(password: str, salt: bytes | None = None, iterations: int = PBKDF2_ITERATIONS) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, iterations, salt, digest = stored.split("$")
        candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), int(iterations))
        return hmac.compare_digest(candidate.hex(), digest)
    except (ValueError, TypeError):
        return False


AUTH_USER = os.environ.get("LAB_USERNAME", "").strip()
AUTH_HASH = os.environ.get("LAB_PASSWORD_HASH", "").strip()
if not AUTH_HASH and os.environ.get("LAB_PASSWORD"):
    AUTH_HASH = hash_password(os.environ["LAB_PASSWORD"])
AUTH_SECRET = os.environ.get("LAB_SECRET", "").encode("utf-8") or secrets.token_bytes(32)


def auth_enabled() -> bool:
    return bool(AUTH_USER and AUTH_HASH)


def session_signature(expiry: str) -> str:
    message = f"{expiry}|{AUTH_USER}|{AUTH_HASH[-16:]}".encode("utf-8")
    return hmac.new(AUTH_SECRET, message, hashlib.sha256).hexdigest()


def make_session_token() -> str:
    expiry = str(int(time.time()) + SESSION_SECONDS)
    return f"{expiry}.{session_signature(expiry)}"


def valid_session_token(token: str) -> bool:
    expiry, _, signature = token.partition(".")
    return expiry.isdigit() and int(expiry) > time.time() and hmac.compare_digest(signature, session_signature(expiry))


def login_blocked(key: str) -> bool:
    now = time.time()
    with _login_lock:
        recent = [t for t in _login_fails.get(key, []) if now - t < LOGIN_WINDOW_SECONDS]
        _login_fails[key] = recent
        return len(recent) >= LOGIN_MAX_FAILS


def record_login_failure(key: str) -> None:
    with _login_lock:
        _login_fails.setdefault(key, []).append(time.time())


def provider_url_ok(base_url: str) -> bool:
    """Only public https hosts: stops the relay from being aimed at private or internal addresses."""
    parsed = urlparse(base_url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not host or host == "localhost" or host.endswith((".local", ".internal")):
        return False
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(host, parsed.port or 443, proto=socket.IPPROTO_TCP)}
    except OSError:
        return True  # unresolved here; the upstream request will fail on its own
    for address in addresses:
        ip = ipaddress.ip_address(address.split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return False
    return True

COMMANDS: list[str] = []
COMMANDS_LOCK = threading.Lock()
_detect_cache = {"at": 0.0, "value": {}}
_detect_lock = threading.Lock()


def push_command(name: str) -> None:
    if name in COMMAND_NAMES:
        with COMMANDS_LOCK:
            COMMANDS.append(name)


def pop_commands() -> list[str]:
    with COMMANDS_LOCK:
        items = COMMANDS[:]
        COMMANDS.clear()
    return items


# Meeting window detection: Windows only, reads visible window titles of running apps.
def detect_meeting() -> dict:
    if sys.platform != "win32":
        return {}
    with _detect_lock:
        if time.time() - _detect_cache["at"] < DETECT_CACHE_SECONDS:
            return _detect_cache["value"]
        found: dict = {}
        try:
            output = subprocess.run(
                ["powershell", "-NoProfile", "-Command",
                 "Get-Process | Where-Object {$_.MainWindowTitle} | Select-Object ProcessName,MainWindowTitle | ConvertTo-Json -Compress"],
                capture_output=True, text=True, timeout=10, creationflags=0x08000000,
            ).stdout.strip()
            rows = json.loads(output) if output else []
            rows = [rows] if isinstance(rows, dict) else rows
            for row in rows:
                process = str(row.get("ProcessName", "")).lower()
                title = str(row.get("MainWindowTitle", ""))
                lowered = title.lower()
                if process == "zoom" and "zoom" in lowered and "workplace" not in lowered:
                    found = {"platform": "Zoom", "title": title}
                elif process in {"ms-teams", "teams"} and "meeting" in lowered:
                    found = {"platform": "Microsoft Teams", "title": title}
                elif process in {"webex", "ciscocollabhost", "atmgr"} and "webex" in lowered:
                    found = {"platform": "Webex", "title": title}
                elif process in {"chrome", "msedge", "firefox", "brave"}:
                    if lowered.startswith("meet - ") or "meet.google.com" in lowered:
                        found = {"platform": "Google Meet", "title": title}
                    elif "zoom meeting" in lowered or "| zoom" in lowered:
                        found = {"platform": "Zoom (browser)", "title": title}
                if found:
                    break
        except (OSError, ValueError, subprocess.SubprocessError):
            found = {}
        _detect_cache.update(at=time.time(), value=found)
        return found


def multipart(fields: dict, file_field: str, filename: str, content: bytes, content_type: str) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    parts = []
    for name, value in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
        f"Content-Type: {content_type}\r\n\r\n".encode() + content + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


WORKING_MODELS: dict = {}
FALLBACK_CODES = (400, 404, 429, 500, 502, 503, 504)
NON_CHAT_WORDS = ("embed", "whisper", "tts", "image", "vision-preview", "audio", "live", "guard", "moderation",
                  "imagen", "veo", "aqa", "robotics", "computer-use", "transcribe", "dall", "davinci", "babbage")


def model_rank(model_id: str) -> tuple:
    name = model_id.lower()
    numbers = [int(n) for n in re.findall(r"\d+", name)[:2]]
    stable = not any(w in name for w in ("preview", "exp", "latest-", "-0"))
    speed = 2 if "flash" in name and "lite" not in name else 1 if "lite" in name or "mini" in name else 0
    return (stable, speed, numbers)


def pick_models(base_url: str, api_key: str, exclude: str = "", limit: int = 4) -> list[str]:
    """Lists the models this key can use and returns the best chat-capable ones, newest stable first."""
    request = urllib.request.Request(
        f"{base_url}/models",
        headers={"Authorization": f"Bearer {api_key}", "User-Agent": "practice-lab/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            rows = json.loads(response.read()).get("data", [])
    except (urllib.error.URLError, TimeoutError, ValueError, AttributeError):
        rows = []
    if not rows and "generativelanguage" in base_url:
        rows = [{"id": name} for name in ("gemini-3.8-flash", "gemini-flash-latest", "gemini-2.5-flash-lite")]
    ids = []
    for row in rows:
        raw = str(row.get("id", "")) if isinstance(row, dict) else ""
        name = raw.removeprefix("models/")
        if name and name != exclude and not any(w in name.lower() for w in NON_CHAT_WORDS):
            ids.append(name)
    if "generativelanguage" in base_url:
        ids = [n for n in ids if n.startswith("gemini")]
    return sorted(set(ids), key=model_rank, reverse=True)[:limit]


class PracticeLabHandler(SimpleHTTPRequestHandler):
    """Serves the static app and relays requests to the AI provider using the caller's own key."""

    def origin_allowed(self) -> bool:
        origin = self.headers.get("Origin")
        return origin is None or origin in ALLOWED_ORIGINS

    def is_authenticated(self) -> bool:
        if not auth_enabled():
            return True
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        morsel = cookie.get(SESSION_COOKIE)
        return bool(morsel) and valid_session_token(morsel.value)

    def client_key(self) -> str:
        ip = self.client_address[0]
        forwarded = self.headers.get("X-Forwarded-For", "")
        if ip in ("127.0.0.1", "::1") and forwarded:
            return forwarded.split(",")[-1].strip()
        return ip

    def cookie_header(self, value: str, max_age: int) -> str:
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
        return f"{SESSION_COOKIE}={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}{secure}"

    def redirect(self, location: str) -> None:
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def end_headers(self) -> None:
        sent = b"".join(getattr(self, "_headers_buffer", []))
        if auth_enabled() and b"Cache-Control" not in sent:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_HEAD(self) -> None:
        if not self.is_authenticated():
            self.send_json(401, {"error": "Login required."})
            return
        super().do_HEAD()

    def handle_login(self) -> None:
        if not auth_enabled():
            self.send_json(200, {"ok": True})
            return
        key = self.client_key()
        if login_blocked(key):
            self.send_json(429, {"error": "Too many attempts. Try again in a few minutes."})
            return
        payload = self.read_json_body()
        if payload is None:
            return
        username = str(payload.get("username", "")) if isinstance(payload, dict) else ""
        password = str(payload.get("password", "")) if isinstance(payload, dict) else ""
        password_ok = verify_password(password, AUTH_HASH)
        user_ok = hmac.compare_digest(username.encode("utf-8"), AUTH_USER.encode("utf-8"))
        if not (password_ok and user_ok):
            record_login_failure(key)
            self.send_json(401, {"error": "Wrong username or password."})
            return
        self.send_json(200, {"ok": True}, {"Set-Cookie": self.cookie_header(make_session_token(), SESSION_SECONDS)})

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/session":
            self.send_json(200, {"authRequired": auth_enabled(), "authenticated": self.is_authenticated()})
            return
        if not self.is_authenticated():
            if path == "/banner.jpg":
                super().do_GET()
            elif path in ("/login", "/login.html"):
                self.path = "/login.html"
                super().do_GET()
            elif path.startswith("/api/"):
                self.send_json(401, {"error": "Login required."})
            else:
                self.redirect("/login")
            return
        if path in ("/login", "/login.html") and auth_enabled():
            self.redirect("/")
            return
        if self.path == "/api/meeting-status":
            self.send_json(200, detect_meeting())
        elif self.path == "/api/commands":
            self.send_json(200, {"commands": pop_commands()})
        else:
            super().do_GET()

    def read_json_body(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY_BYTES:
            self.send_json(400, {"error": "Request body is missing or too large."})
            return None
        try:
            return json.loads(self.rfile.read(length))
        except ValueError:
            self.send_json(400, {"error": "Invalid payload format."})
            return None

    def handle_transcribe(self) -> None:
        payload = self.read_json_body()
        if payload is None:
            return
        try:
            api_key = str(payload["api_key"]).strip()
            base_url = str(payload["base_url"]).strip().rstrip("/")
            model = str(payload["model"]).strip()
            audio = base64.b64decode(payload["audio_base64"])
            language = str(payload.get("language", "")).strip()
        except (KeyError, TypeError, ValueError):
            self.send_json(400, {"error": "Send api_key, base_url, model, and audio_base64."})
            return
        parsed = urlparse(base_url)
        if not (api_key and model and audio) or not provider_url_ok(base_url):
            self.send_json(400, {"error": "A key, model, audio and an https base URL are required."})
            return
        fields = {"model": model, "response_format": "json"}
        if language:
            fields["language"] = language
        body, content_type = multipart(fields, "file", "audio.wav", audio, "audio/wav")
        request = urllib.request.Request(
            f"{base_url}/audio/transcriptions",
            data=body,
            headers={"Content-Type": content_type, "Authorization": f"Bearer {api_key}", "User-Agent": "practice-lab/1.0"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=UPSTREAM_TIMEOUT_SECONDS) as response:
                text = json.loads(response.read()).get("text", "")
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[:500]
            self.send_json(error.code, {"error": f"Provider returned {error.code}: {detail}"})
            return
        except (urllib.error.URLError, TimeoutError) as error:
            self.send_json(502, {"error": f"Could not reach the provider: {error}"})
            return
        except (ValueError, AttributeError):
            self.send_json(502, {"error": "Unexpected response from the provider."})
            return
        self.send_json(200, {"text": text})

    def do_POST(self) -> None:
        if not self.origin_allowed():
            self.send_json(403, {"error": "Requests must come from this app."})
            return
        if self.path == "/api/login":
            self.handle_login()
            return
        if self.path == "/api/logout":
            self.send_json(200, {"ok": True}, {"Set-Cookie": self.cookie_header("", 0)})
            return
        if not self.is_authenticated():
            self.send_json(401, {"error": "Login required."})
            return
        if self.path == "/api/transcribe":
            self.handle_transcribe()
            return
        if self.path != "/api/chat":
            self.send_json(404, {"error": "Not found."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY_BYTES:
            self.send_json(400, {"error": "Request body is missing or too large."})
            return
        try:
            payload = json.loads(self.rfile.read(length))
            api_key = str(payload["api_key"]).strip()
            base_url = str(payload["base_url"]).strip().rstrip("/")
            model = str(payload["model"]).strip()
            messages = payload["messages"]
            stream = bool(payload.get("stream", False))
        except (ValueError, KeyError, TypeError):
            self.send_json(400, {"error": "Invalid payload format."})
            return

        if not (api_key and model and isinstance(messages, list) and messages):
            self.send_json(400, {"error": "API key, model, and messages are required."})
            return

        if not provider_url_ok(base_url):
            self.send_json(400, {"error": "The base URL must be an https URL."})
            return

        def open_chat(model_name: str):
            request = urllib.request.Request(
                f"{base_url}/chat/completions",
                data=json.dumps({"model": model_name, "messages": messages, "stream": stream}).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {api_key}",
                    "User-Agent": "practice-lab/1.0",
                },
                method="POST",
            )
            return urllib.request.urlopen(request, timeout=UPSTREAM_TIMEOUT_SECONDS)

        try:
            try:
                response = open_chat(WORKING_MODELS.get((base_url, model), model))
            except urllib.error.HTTPError as error:
                if error.code not in FALLBACK_CODES:
                    raise
                body = error.read().decode("utf-8", errors="replace")
                last_code = error.code
                # Providers often name the replacement model in the error itself; try it first.
                suggested = re.findall(r"use\s+(?:models/)?([A-Za-z0-9._\-]+)", body)
                candidates = list(dict.fromkeys(
                    suggested + pick_models(base_url, api_key, exclude=model)
                    + (["gemini-3.8-flash", "gemini-flash-latest"] if "generativelanguage" in base_url else [])
                ))
                response = None
                for candidate in candidates:
                    if candidate == model:
                        continue
                    try:
                        response = open_chat(candidate)
                        WORKING_MODELS[(base_url, model)] = candidate
                        break
                    except urllib.error.HTTPError as retry_error:
                        if retry_error.code not in FALLBACK_CODES:
                            raise
                        body = retry_error.read().decode("utf-8", errors="replace")
                        last_code = retry_error.code
                    except (urllib.error.URLError, TimeoutError):
                        continue
                if response is None:
                    self.send_json(last_code, {"error": f"Provider returned {last_code}: {body[:500]}"})
                    return
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[:500]
            self.send_json(error.code, {"error": f"Provider returned {error.code}: {detail}"})
            return
        except (urllib.error.URLError, TimeoutError) as error:
            self.send_json(502, {"error": f"Could not reach the provider: {error}"})
            return

        if stream:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            try:
                for line in response:
                    if line:
                        self.wfile.write(line)
                        self.wfile.flush()
            except (ConnectionError, BrokenPipeError):
                pass
            finally:
                response.close()
        else:
            try:
                body = json.loads(response.read())
                text = body["choices"][0]["message"]["content"]
                self.send_json(200, {"text": text})
            except (ValueError, KeyError, IndexError, TypeError):
                self.send_json(502, {"error": "Unexpected response from the provider."})
            finally:
                response.close()

    def send_json(self, status: int, body: dict, headers: dict | None = None) -> None:
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

def main() -> None:
    if "--hash-password" in sys.argv:
        import getpass
        first = getpass.getpass("New password: ")
        if len(first) < 8 or first != getpass.getpass("Repeat password: "):
            sys.exit("Passwords differ or are shorter than 8 characters.")
        print("Put this in LAB_PASSWORD_HASH:\n" + hash_password(first))
        return
    if not auth_enabled() and HOST not in ("127.0.0.1", "localhost", "::1"):
        sys.exit("Refusing to listen on a public address without a login. Set LAB_USERNAME and LAB_PASSWORD_HASH.")
    handler = partial(PracticeLabHandler, directory=str(STATIC_DIR))
    server = ThreadingHTTPServer((HOST, PORT), handler)
    url = f"http://{'127.0.0.1' if HOST in ('0.0.0.0', '::') else HOST}:{PORT}"
    print(f"SANJEEVV KRISHNA MEETING LAB is running at {url}")
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping SANJEEVV KRISHNA MEETING LAB.")
    finally:
        server.server_close()

if __name__ == "__main__":
    main()