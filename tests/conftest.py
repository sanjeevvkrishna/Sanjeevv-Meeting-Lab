import io
import json
import sys
import threading
import urllib.error
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import main  # noqa: E402


class FakeResponse:
    def __init__(self, body: bytes, status: int = 200):
        self._body = body
        self.status = status

    def read(self):
        return self._body

    def close(self):
        pass

    def __iter__(self):
        return iter(self._body.splitlines(keepends=True))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def http_error(code: int, message: str = "error") -> urllib.error.HTTPError:
    body = json.dumps({"error": {"code": code, "message": message}}).encode()
    return urllib.error.HTTPError("https://upstream.test", code, message, {}, io.BytesIO(body))


def chat_reply(text: str) -> FakeResponse:
    return FakeResponse(json.dumps({"choices": [{"message": {"content": text}}]}).encode())


class Upstream:
    """Scriptable stand-in for the AI provider; records every request the server relays."""

    def __init__(self):
        self.calls: list[dict] = []
        self.handler = lambda call: chat_reply("ok")

    def __call__(self, request, timeout=None):
        data = request.data
        is_json = request.headers.get("Content-type", "").startswith("application/json")
        call = {
            "url": request.full_url,
            "headers": {k.lower(): v for k, v in request.header_items()},
            "data": data,
            "json": json.loads(data) if data and is_json else None,
            "method": request.get_method(),
        }
        self.calls.append(call)
        result = self.handler(call)
        if isinstance(result, Exception):
            raise result
        return result


@pytest.fixture()
def upstream(monkeypatch):
    fake = Upstream()
    monkeypatch.setattr(main.urllib.request, "urlopen", fake)
    return fake


@pytest.fixture()
def server(monkeypatch):
    main.WORKING_MODELS.clear()
    handler = partial(main.PracticeLabHandler, directory=str(main.STATIC_DIR))
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    monkeypatch.setattr(main, "ALLOWED_ORIGINS", {f"http://127.0.0.1:{port}"})
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"127.0.0.1:{port}"
    httpd.shutdown()
    httpd.server_close()
