# At a Glance
| Item | Details |
|---|---|
| File | E:/NIIT CLASS/Video Recording/Sanjeevv Meeting Lab/main.py |
| Purpose | A self‑hosted web application that serves static files and provides API endpoints for authentication, command handling, meeting status detection, audio transcription, and chat completion, proxying requests to external AI services |
| Size | 529 physical lines |
| Entry point | Yes, at line 506 (main function) and line 528 (if __name__ == \"__main__\") |

# How It Works
- Imports standard library modules and defines configuration constants
- Sets up HTTP server on host/port with a custom request handler
- Handles GET requests: serves static files, enforces authentication, redirects to login when required, processes special API paths
- Handles POST requests: processes login, logout, transcription, and chat endpoints, validates inputs, proxies to external AI providers, and manages model fallback
- Uses threading to handle concurrent requests

# Dependencies and Usage
- Uses only Python standard library (no external packages)
- Relies on environment variables: LAB_HOST, LAB_PORT, LAB_ALLOWED_ORIGINS, LAB_USERNAME, LAB_PASSWORD_HASH, LAB_SECRET
- Run by setting the env vars and executing `python main.py`; optionally generate password hash with `python main.py --hash-password`

# Important Notes
- Meeting detection works only on Windows because it calls PowerShell
- Request bodies larger than 4 MiB are rejected
- No external dependencies, but secret values must be protected
- Server runs on plain HTTP; not hardened for production
- Input validation exists but could be strengthened

# Quick Summary
The script launches a threaded HTTP server that serves a static front‑end and provides protected API endpoints for login, command handling, meeting status, transcription, and chat, using environment‑based authentication and optional AI provider proxy.