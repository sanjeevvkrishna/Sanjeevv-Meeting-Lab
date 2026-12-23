import base64
import http.client
import json
import urllib.error

import pytest

import main
from conftest import FakeResponse, chat_reply, http_error

GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai"
MESSAGES = [{"role": "user", "content": "hello"}]


def request(host, method, path, body=None, headers=None):
    conn = http.client.HTTPConnection(host, timeout=10)
    payload = json.dumps(body).encode() if isinstance(body, (dict, list)) else body
    hdrs = {"Content-Type": "application/json", **(headers or {})}
    conn.request(method, path, body=payload, headers=hdrs)
    response = conn.getresponse()
    raw = response.read()
    conn.close()
    try:
        return response.status, json.loads(raw)
    except ValueError:
        return response.status, raw


def chat(host, **overrides):
    body = {"api_key": "k", "base_url": GEMINI, "model": "gemini-3.8-flash", "messages": MESSAGES, **overrides}
    return request(host, "POST", "/api/chat", body)


# ---------- unit: helpers ----------

def test_model_rank_prefers_newer_stable_flash():
    names = ["gemini-2.5-pro", "gemini-3-flash-preview", "gemini-2.5-flash", "gemini-3-flash", "gemini-2.5-flash-lite"]
    ranked = sorted(names, key=main.model_rank, reverse=True)
    assert ranked[0] == "gemini-3-flash"
    assert ranked[-1] == "gemini-3-flash-preview"


def test_pick_models_filters_non_chat_and_prefix(upstream):
    rows = [{"id": "models/gemini-3.8-flash"}, {"id": "models/text-embedding-004"}, {"id": "models/gemini-2.5-flash"},
            {"id": "models/imagen-4"}, {"id": "models/gemini-live-2.5"}, {"id": "models/gemma-3"}]
    upstream.handler = lambda call: FakeResponse(json.dumps({"data": rows}).encode())
    picked = main.pick_models(GEMINI, "k", exclude="gemini-2.5-flash")
    assert picked == ["gemini-3.8-flash"]
    assert upstream.calls[0]["url"] == f"{GEMINI}/models"
    assert upstream.calls[0]["headers"]["authorization"] == "Bearer k"


def test_pick_models_returns_empty_on_error(upstream):
    upstream.handler = lambda call: http_error(500)
    assert main.pick_models("https://api.openai.com/v1", "k") == []


def test_multipart_builds_valid_body():
    body, content_type = main.multipart({"model": "m"}, "file", "a.wav", b"RIFF", "audio/wav")
    boundary = content_type.split("boundary=")[1]
    assert body.startswith(f"--{boundary}".encode())
    assert b'name="model"\r\n\r\nm' in body
    assert b'filename="a.wav"' in body and b"RIFF" in body
    assert body.rstrip().endswith(f"--{boundary}--".encode())


def test_push_and_pop_commands_validates_names():
    main.pop_commands()
    main.push_command("toggle-live")
    main.push_command("not-a-command")
    assert main.pop_commands() == ["toggle-live"]
    assert main.pop_commands() == []


def test_detect_meeting_non_windows(monkeypatch):
    monkeypatch.setattr(main.sys, "platform", "linux")
    assert main.detect_meeting() == {}


# ---------- integration: static files and simple routes ----------

def test_static_files_served(server):
    for path, marker in [("/", b"SANJEEVV KRISHNA MEETING LAB"), ("/app.js", b"renderPractice"),
                         ("/extras.js", b"runPrepBrief"), ("/interview.js", b"renderInterview"), ("/styles.css", b"--ink")]:
        status, body = request(server, "GET", path)
        assert status == 200 and marker in body, path


def test_commands_endpoint_drains_queue(server):
    main.pop_commands()
    main.push_command("suggest-now")
    assert request(server, "GET", "/api/commands") == (200, {"commands": ["suggest-now"]})
    assert request(server, "GET", "/api/commands") == (200, {"commands": []})


def test_meeting_status_endpoint(server, monkeypatch):
    monkeypatch.setattr(main, "detect_meeting", lambda: {"platform": "Zoom", "title": "Zoom Meeting"})
    assert request(server, "GET", "/api/meeting-status") == (200, {"platform": "Zoom", "title": "Zoom Meeting"})


def test_unknown_post_route_is_404(server):
    assert request(server, "POST", "/api/nope", {})[0] == 404


def test_foreign_origin_rejected(server, upstream):
    body = {"api_key": "k", "base_url": GEMINI, "model": "m", "messages": MESSAGES}
    status, _ = request(server, "POST", "/api/chat", body, {"Origin": "http://evil.example"})
    assert status == 403
    assert upstream.calls == []


# ---------- integration: /api/chat ----------

def test_chat_success_relays_request(server, upstream):
    upstream.handler = lambda call: chat_reply("Hi there")
    status, data = chat(server)
    assert (status, data) == (200, {"text": "Hi there"})
    call = upstream.calls[0]
    assert call["url"] == f"{GEMINI}/chat/completions"
    assert call["headers"]["authorization"] == "Bearer k"
    assert call["json"]["model"] == "gemini-3.8-flash" and call["json"]["messages"] == MESSAGES


@pytest.mark.parametrize("override", [
    {"api_key": ""}, {"model": ""}, {"messages": []}, {"messages": "nope"},
])
def test_chat_validation_errors(server, upstream, override):
    assert chat(server, **override)[0] == 400
    assert upstream.calls == []


def test_chat_rejects_http_base_url(server, upstream):
    status, data = chat(server, base_url="http://insecure.example/v1")
    assert status == 400 and "https" in data["error"]
    assert upstream.calls == []


def test_chat_rejects_bad_payloads(server, upstream):
    assert request(server, "POST", "/api/chat", b"not json")[0] == 400
    assert request(server, "POST", "/api/chat", {"api_key": "k"})[0] == 400
    assert request(server, "POST", "/api/chat", b"")[0] == 400


def test_chat_trailing_slash_in_base_url_is_normalised(server, upstream):
    chat(server, base_url=GEMINI + "/")
    assert upstream.calls[0]["url"] == f"{GEMINI}/chat/completions"


def test_chat_falls_back_to_model_suggested_in_error(server, upstream):
    msg = "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest"

    def handler(call):
        if call["json"] and call["json"]["model"] == "gemini-2.5-flash":
            return http_error(404, msg)
        if call["url"].endswith("/models"):
            return FakeResponse(json.dumps({"data": []}).encode())
        return chat_reply(f"answered by {call['json']['model']}")

    upstream.handler = handler
    status, data = chat(server, model="gemini-2.5-flash")
    assert (status, data) == (200, {"text": "answered by gemini-3.8-flash"})
    assert main.WORKING_MODELS[(GEMINI, "gemini-2.5-flash")] == "gemini-3.8-flash"

    before = len(upstream.calls)
    chat(server, model="gemini-2.5-flash")
    assert upstream.calls[before]["json"]["model"] == "gemini-3.8-flash"
    assert len(upstream.calls) == before + 1


def test_chat_falls_back_through_models_list_on_overload(server, upstream):
    rows = [{"id": "models/gemini-3-flash"}, {"id": "models/gemini-2.5-flash-lite"}]

    def handler(call):
        if call["url"].endswith("/models"):
            return FakeResponse(json.dumps({"data": rows}).encode())
        if call["json"]["model"] == "gemini-3.8-flash":
            return http_error(503, "overloaded")
        if call["json"]["model"] == "gemini-3-flash":
            return http_error(404, "gone")
        return chat_reply(f"from {call['json']['model']}")

    upstream.handler = handler
    status, data = chat(server)
    assert status == 200 and data["text"].startswith("from ")


def test_chat_reports_error_when_every_model_fails(server, upstream):
    upstream.handler = lambda call: FakeResponse(b'{"data": []}') if call["url"].endswith("/models") else http_error(404, "model missing")
    status, data = chat(server)
    assert status == 404 and "model missing" in data["error"]


@pytest.mark.parametrize("code", [401, 403])
def test_chat_auth_errors_do_not_trigger_fallback(server, upstream, code):
    upstream.handler = lambda call: http_error(code, "bad key")
    status, data = chat(server)
    assert status == code and "bad key" in data["error"]
    assert len(upstream.calls) == 1


def test_chat_unreachable_provider_is_502(server, upstream):
    upstream.handler = lambda call: urllib.error.URLError("dns failure")
    status, data = chat(server)
    assert status == 502 and "Could not reach" in data["error"]


def test_chat_unexpected_provider_body_is_502(server, upstream):
    upstream.handler = lambda call: FakeResponse(b'{"unexpected": true}')
    assert chat(server)[0] == 502


def test_chat_streaming_relays_event_stream(server, upstream):
    upstream.handler = lambda call: FakeResponse(b'data: {"x":1}\n\ndata: [DONE]\n\n')
    conn = http.client.HTTPConnection(server, timeout=10)
    body = {"api_key": "k", "base_url": GEMINI, "model": "m", "messages": MESSAGES, "stream": True}
    conn.request("POST", "/api/chat", body=json.dumps(body), headers={"Content-Type": "application/json"})
    response = conn.getresponse()
    assert response.status == 200 and response.getheader("Content-Type") == "text/event-stream"
    assert b"[DONE]" in response.read()
    conn.close()


# ---------- integration: /api/transcribe ----------

def test_transcribe_success(server, upstream):
    upstream.handler = lambda call: FakeResponse(b'{"text": "hello world"}')
    audio = base64.b64encode(b"RIFFdata").decode()
    status, data = request(server, "POST", "/api/transcribe", {
        "api_key": "k", "base_url": "https://api.groq.com/openai/v1", "model": "whisper-large-v3", "audio_base64": audio, "language": "en"})
    assert (status, data) == (200, {"text": "hello world"})
    call = upstream.calls[0]
    assert call["url"].endswith("/audio/transcriptions")
    assert call["headers"]["authorization"] == "Bearer k"
    assert b"RIFFdata" in call["data"] and b'name="language"' in call["data"]


@pytest.mark.parametrize("body", [
    {"api_key": "k"},
    {"api_key": "k", "base_url": "http://x.test", "model": "m", "audio_base64": "QQ=="},
    {"api_key": "", "base_url": GEMINI, "model": "m", "audio_base64": "QQ=="},
    {"api_key": "k", "base_url": GEMINI, "model": "m", "audio_base64": "***not base64***"},
])
def test_transcribe_validation(server, upstream, body):
    assert request(server, "POST", "/api/transcribe", body)[0] == 400
    assert upstream.calls == []


def test_transcribe_provider_error_passthrough(server, upstream):
    upstream.handler = lambda call: http_error(429, "quota")
    status, data = request(server, "POST", "/api/transcribe", {
        "api_key": "k", "base_url": GEMINI, "model": "m", "audio_base64": "QQ=="})
    assert status == 429 and "quota" in data["error"]


@pytest.mark.parametrize("url", [
    "http://example.com/v1", "https://localhost/v1", "https://127.0.0.1/v1", "https://10.0.0.5/v1",
    "https://192.168.1.1/v1", "https://169.254.169.254/latest", "https://[::1]/v1", "https://db.internal/v1", "https://box.local/v1",
])
def test_provider_url_rejects_private_and_non_https(url):
    assert main.provider_url_ok(url) is False


def test_provider_url_accepts_public_https():
    assert main.provider_url_ok("https://8.8.8.8/v1") is True


def test_chat_rejects_private_base_url(server):
    status, body = request(server, "POST", "/api/chat", {
        "api_key": "k", "base_url": "https://169.254.169.254/v1", "model": "m", "messages": MESSAGES,
    }, {"Origin": f"http://{server}"})
    assert status == 400 and "https" in body["error"]


# ---------------- login ----------------

@pytest.fixture()
def locked(monkeypatch):
    monkeypatch.setattr(main, "AUTH_USER", "sanjeev")
    monkeypatch.setattr(main, "AUTH_HASH", main.hash_password("correct horse 9"))
    main._login_fails.clear()


def login(host, username="sanjeev", password="correct horse 9"):
    conn = http.client.HTTPConnection(host, timeout=10)
    conn.request("POST", "/api/login", body=json.dumps({"username": username, "password": password}),
                 headers={"Content-Type": "application/json", "Origin": f"http://{host}"})
    response = conn.getresponse()
    body = json.loads(response.read())
    cookie = response.getheader("Set-Cookie")
    conn.close()
    return response.status, body, cookie


def raw_get(host, path, headers=None):
    conn = http.client.HTTPConnection(host, timeout=10)
    conn.request("GET", path, headers=headers or {})
    response = conn.getresponse()
    data = response.read()
    conn.close()
    return response.status, response.getheader("Location"), data


def test_password_hash_round_trip():
    stored = main.hash_password("secret-pass")
    assert main.verify_password("secret-pass", stored) and not main.verify_password("other", stored)
    assert not main.verify_password("x", "garbage")


def test_auth_disabled_by_default(server):
    assert request(server, "GET", "/api/session") == (200, {"authRequired": False, "authenticated": True})
    assert raw_get(server, "/")[0] == 200


def test_locked_app_redirects_pages_and_blocks_api(server, locked):
    status, location, _ = raw_get(server, "/")
    assert status == 302 and location == "/login"
    assert raw_get(server, "/app.js")[0] == 302
    assert raw_get(server, "/login")[0] == 200
    assert request(server, "GET", "/api/commands")[0] == 401
    status, _ = request(server, "POST", "/api/chat", {"api_key": "k", "base_url": GEMINI, "model": "m", "messages": MESSAGES},
                        {"Origin": f"http://{server}"})
    assert status == 401
    assert request(server, "GET", "/api/session") == (200, {"authRequired": True, "authenticated": False})


def test_wrong_credentials_rejected(server, locked):
    assert login(server, password="nope")[0] == 401
    assert login(server, username="intruder")[0] == 401


def test_login_sets_cookie_and_grants_access_then_logout(server, locked):
    status, _, cookie = login(server)
    assert status == 200 and "HttpOnly" in cookie and "SameSite=Strict" in cookie
    session = cookie.split(";")[0]
    assert raw_get(server, "/", {"Cookie": session})[0] == 200
    assert request(server, "GET", "/api/commands", headers={"Cookie": session})[0] == 200
    assert request(server, "GET", "/api/session", headers={"Cookie": session})[1]["authenticated"] is True
    assert raw_get(server, "/login", {"Cookie": session})[0] == 302


def test_forged_and_expired_tokens_rejected(server, locked, monkeypatch):
    assert raw_get(server, "/", {"Cookie": "lab_session=9999999999.deadbeef"})[0] == 302
    token = main.make_session_token()
    monkeypatch.setattr(main.time, "time", lambda: 10**10)
    assert raw_get(server, "/", {"Cookie": f"lab_session={token}"})[0] == 302


def test_changing_password_invalidates_sessions(server, locked, monkeypatch):
    session = login(server)[2].split(";")[0]
    monkeypatch.setattr(main, "AUTH_HASH", main.hash_password("a brand new one"))
    assert raw_get(server, "/", {"Cookie": session})[0] == 302


def test_login_is_rate_limited(server, locked):
    for _ in range(main.LOGIN_MAX_FAILS):
        assert login(server, password="bad")[0] == 401
    assert login(server, password="bad")[0] == 429
    assert login(server)[0] == 429


def test_logout_clears_cookie(server, locked):
    conn = http.client.HTTPConnection(server, timeout=10)
    conn.request("POST", "/api/logout", body=b"{}", headers={"Origin": f"http://{server}"})
    response = conn.getresponse()
    response.read()
    assert "Max-Age=0" in response.getheader("Set-Cookie")
    conn.close()
