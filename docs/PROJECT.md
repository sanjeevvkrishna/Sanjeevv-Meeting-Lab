# SANJEEVV KRISHNA MEETING LAB

## Project Purpose
A lightweight self‑hosted meeting‑lab web application that provides a simple HTTP interface for:

* Serving a static front‑end (HTML/CSS/JS) located in the `static/` directory.
* Handling user authentication via environment‑variables (`LAB_USERNAME`, `LAB_PASSWORD_HASH`).
* Accepting meeting‑related commands (`toggle-live`, `suggest-now`, `toggle-panel`, `toggle-capture`).
* Proxying audio transcription and chat completion requests to external AI provider APIs (e.g., Gemini, OpenAI) while enforcing security and rate limits.
* Detecting active meeting platforms (Zoom, Microsoft Teams, Google Meet, Webex, etc.) via Windows PowerShell window inspection.

The server runs on a configurable host/port and enforces origin‑allowed CORS, session cookies, and login throttling.

## Technology Stack
| Layer | Technology | Details |
|-------|------------|---------|
| Language | Python 3.11+ | Standard library only (no external dependencies) |
| Web Server | `http.server` (SimpleHTTPRequestHandler) + `ThreadingHTTPServer` | Custom handler (`PracticeLabHandler`) for authentication and proxy logic |
| Authentication | PBKDF2‑SHA256 (240 k iterations) + HMAC‑SHA256 signatures | Passwords stored as `pbkdf2_sha256$iterations$salt$hash` |
| Session Management | Secure HttpOnly cookie (`lab_session`) with 12 h expiry | Signature based on expiry, username hash, and secret |
| AI Provider Integration | `urllib.request` (HTTPS) | Supports streaming and non‑streaming chat/completion endpoints |
| OS‑specific Features | Windows PowerShell subprocess call | Detects active meeting windows (Zoom, Teams, Meet, Webex) |
| Static Files | Served from `static/` directory (served directly by `SimpleHTTPRequestHandler`) | Max request body 4 MiB |
| Security | Origin whitelist (`LAB_ALLOWED_ORIGINS`), TLS enforcement via environment, private IP blocking | Only HTTPS base URLs allowed for AI provider calls |

## Project Structure
```
SANJEEVV KRISHNA MEETING LAB/
│
├─ main.py                # Entry point, HTTP server implementation
├─ static/                # Static front‑end assets (HTML, CSS, JS)
│   └─ ...                # (files not listed)
│
├─ docs/                  # Documentation (this file)
│   └─ PROJECT.md
│
└─ .env.example           # Example environment variables (not tracked)
```

*Only `main.py` and the `static/` directory are required for the app to run; the `docs/` folder is for documentation.*

## Architecture Overview (ASCII)

```
+-------------------+       +-------------------+       +-------------------+
|   Client (Browser)│ <---> │   HTTP Server     │ <---> │   AI Provider API │
| (static files,    │       | (PracticeLabHandler)│       | (e.g., Gemini)    │
|  commands)        │       +-------------------+       +-------------------+
+-------------------+               |                         |
          | HTTP/HTTPS               | POST/GET                 |
          v                           v                          v
+-------------------+       +-------------------+       +-------------------+
|   Entry Layer     |       |   Service Layer   |       |   Infra Layer     |
| (API endpoints)  |       | (auth, command    |       | (static file      |
|                   |       |  handling, AI proxy)│       |  serving,        |
|                   |       +-------------------+       |  transcription) |
+-------------------+       +-------------------+       +-------------------+
```

### Data Flow Diagram (major flows)

**1. Authentication / Login**  
```
User → POST /api/login (username, password)
   → Verify password (PBKDF2 hash) → Create session token → Set HttpOnly cookie
```

**2. Command Submission**  
```
User → POST /api/commands (JSON list)
   → Server validates origin → Populates COMMANDS list (thread‑safe) → Clients can read via GET /api/commands
```

**3. Meeting Status**  
```
GET /api/meeting-status
   → detect_meeting() runs PowerShell → Returns active platform(s) (Zoom, Teams, etc.)
```

**4. Audio Transcription**  
```
User → POST /api/transcribe (api_key, base_url, model, audio_base64)
   → Validate URL (HTTPS, public) → Build multipart request → Call provider /audio/transcriptions
   → Return transcribed text (or error)
```

**5. Chat Completion**  
```
User → POST /api/chat (api_key, base_url, model, messages [stream?])
   → Validate inputs → Select model (fallback logic) → Call provider /chat/completions
   → Return response (streamed or JSON)
```

## Component Descriptions

| Component | File | Responsibility |
|-----------|------|----------------|
| **Entry Point** | `main.py` | Starts `ThreadingHTTPServer` on `HOST:PORT`; loads static directory; runs server loop. |
| **Handler** | `PracticeLabHandler` (in `main.py`) | Custom `SimpleHTTPRequestHandler` that adds authentication, origin checks, and proxy logic for `/api/*` endpoints. |
| **Authentication** | Functions `hash_password`, `verify_password`, `auth_enabled`, session cookie utilities | Secure password storage (PBKDF2) and session validation via signed tokens. |
| **Command Management** | `COMMAND_NAMES`, `COMMANDS_LOCK`, `push_command`, `pop_commands` | Thread‑safe list of allowed commands; clients read via `/api/commands`. |
| **Meeting Detection** | `detect_meeting()` | Executes PowerShell to list active app windows; returns platform name and window title. |
| **AI Proxy** | `handle_transcribe`, `do_POST` (chat) | Validates AI provider URL, builds multipart or JSON request, forwards to provider, handles fallback model selection. |
| **Static File Serving** | `SimpleHTTPRequestHandler` (parent class) | Serves files from `static/` directory; restricted to allowed origins. |
| **Environment Configuration** | Variables (`HOST`, `PORT`, `LAB_ALLOWED_ORIGINS`, `LAB_USERNAME`, `LAB_PASSWORD_HASH`, etc.) | Externalize configuration; defaults to localhost:8000. |

## API Reference

| Endpoint | Method | Auth Required | Input | Output | Notes |
|----------|--------|---------------|-------|--------|-------|
| `/api/session` | GET | No | – | `{ "authRequired": bool, "authenticated": bool }` | Quick health check. |
| `/api/login` | POST | No | `{ "username": string, "password": string }` | `{ "ok": true }` + `Set-Cookie` | Returns 401 on bad credentials, 429 on rate‑limit. |
| `/api/logout` | POST | Yes | – | `{ "ok": true }` + `Set-Cookie` (empty) | Clears session cookie. |
| `/api/commands` | GET | Yes | – | `{ "commands": [ "toggle-live", ... ] }` | Returns currently queued commands. |
| `/api/meeting-status` | GET | Yes | – | `{ "platform": "Zoom", "title": "..." }` (or empty dict) | Detects active meeting windows. |
| `/api/transcribe` | POST | Yes | `{ "api_key": string, "base_url": string, "model": string, "audio_base64": string, "language": string? }` | `{ "text": string }` or error payload | Proxy to provider `/audio/transcriptions`. |
| `/api/chat` | POST | Yes | `{ "api_key": string, "base_url": string, "model": string, "messages": [{"role":"user","content":"..."}] , "stream": bool }` | `{ "text": string }` or streaming SSE | Supports fallback model selection. |

## Environment Variables

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `LAB_HOST` | No | `127.0.0.1` | Interface address to bind the server. |
| `LAB_PORT` | No | `8000` | Port number for the server. |
| `LAB_ALLOWED_ORIGINS` | No | (empty) | Comma‑separated list of origins allowed to access the server (e.g., `https://lab.example.com`). |
| `LAB_USERNAME` | No | `""` | Username for login (if set, `LAB_PASSWORD_HASH` must also be set). |
| `LAB_PASSWORD_HASH` | No | `""` | PBKDF2 hash of the password (generated via `--hash-password` or set manually). |
| `LAB_SECRET` | No | random 32‑byte secret | Secret key used to sign session tokens (defaults to `secrets.token_bytes(32)`). |
| `LAB_USERNAME` & `LAB_PASSWORD_HASH` | – | – | If `LAB_PASSWORD_HASH` is empty but `LAB_PASSWORD` is set, the password is hashed on startup. |

## Key Design Decisions

1. **No external Python packages** – keeps the deployment footprint minimal and avoids dependency conflicts.  
2. **PBKDF2‑SHA256 with high iteration count** – mitigates brute‑force attacks while remaining fast enough for typical use.  
3. **Signed session tokens** – prevents tampering and allows short‑lived, revocable sessions without server‑side storage.  
4. **Origin whitelist** – enforces CORS at the HTTP level, reducing risk of cross‑site request forgery.  
5. **PowerShell window detection** – leverages native Windows APIs to detect active meeting applications without additional services.  
6. **AI provider abstraction** – allows easy swapping of provider endpoints; fallback logic improves robustness when a model is unavailable.

## Error Handling & Edge Cases

* **Authentication failures** – 401 responses with clear error messages; login attempts are rate‑limited (5 failures per 5 min window).  
* **Invalid request bodies** – 400 responses for missing, malformed, or oversized payloads (>4 MiB).  
* **Provider errors** – Non‑fallback HTTP errors from the AI provider are passed through unchanged; fallback logic attempts alternative models before returning an error.  
* **Timeouts** – Upstream requests to AI providers timeout after 60 seconds; the server returns 502 on network‑level failures.  
* **Security** – Only HTTPS base URLs are accepted for AI provider calls (`provider_url_ok`), preventing relay attacks toward internal hosts.  
* **Static file size** – Request bodies exceeding 4 MiB are rejected to protect against DoS via large uploads.

## Running the Project

1. **Clone / copy the repository** to a directory on a Windows machine (required for meeting detection).  
2. **Create a virtual environment** (optional) and ensure Python 3.11+ is available.  
3. **Set environment variables** (example `.env` file):  
   ```bash
   set LAB_HOST=127.0.0.1
   set LAB_PORT=8000
   set LAB_USERNAME=admin
   set LAB_PASSWORD=SuperSecret123
   set LAB_ALLOWED_ORIGINS=http://localhost:8000
   ```
   *Generate the password hash:*  
   ```bash
   python main.py --hash-password
   ```  
   and copy the printed hash into `LAB_PASSWORD_HASH`.  
4. **Start the server:**  
   ```bash
   python main.py
   ```  
   The console will display the URL, e.g., `http://127.0.0.1:8000`. The browser will open automatically.  
5. **Access the application** via the displayed URL, log in, and use the available commands or API endpoints.  

> **Note:** The meeting detection feature only works on Windows because it relies on PowerShell. On other OSes the endpoint returns an empty dictionary.

---

*Document generated on 2026‑12‑23.*