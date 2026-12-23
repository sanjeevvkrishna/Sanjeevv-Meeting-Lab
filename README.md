# SANJEEVV KRISHNA MEETING LAB

A local-first interview practice studio for preparing, rehearsing, and reviewing
your own answers. It is an independent practice tool, not affiliated with
ParakeetAI.

## Run

Requires Python 3.12 or newer; there are no third-party dependencies.

```powershell
python main.py
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). Press `Ctrl+C` in the
terminal to stop the server.

## What it includes

- Create and organize mock interview sessions by role and interview type.
- Practice with prompts, a session timer, answer notes, and self-reflection.
- Use browser speech recognition to dictate an answer when supported.
- Add text reference files for your own preparation.
- Export a practice-session recap as a text file.

- Connect your own LLM from the "AI settings" page in the sidebar. Add up to 5
  API keys in one of two modes: one provider with several keys, or up to 5
  different providers (Gemini, Groq, OpenRouter, Mistral, Cerebras, GitHub
  Models, OpenAI, or any OpenAI-compatible API) each with its own model. When a
  key hits its limit (HTTP 429) or is rejected, requests automatically move to
  the next key; paused keys are retried after 10 minutes. Then use "Get AI
  feedback" on a practice answer.

- Paste a job description when creating a session and the AI writes tailored questions.
- Tick your reference documents (resume, notes) so AI feedback and follow-ups use them.
- "Interviewer follow-up" asks a probing next question; "AI summary" on a finished session gives strengths, improvements and next steps.
- Live assistant: with a visible "Listening" badge, it transcribes your microphone, drafts a reply when it hears a question (using the documents you tick), and keeps running notes you can save to Meeting notes. It stops when you leave the page.
- Meeting platforms: the Live assistant page links to Zoom, Google Meet, Teams, Webex, Discord, Whereby, Jitsi and Slack. "Capture meeting audio" uses your browser's standard screen-share prompt (choose the meeting tab with "Also share tab audio", or the entire screen with system audio) so the other speakers are transcribed too. Audio is sent in 10-second chunks to your Gemini key (the only provider here that accepts audio); the browser shows its own sharing indicator while capturing. Chrome or Edge on desktop.
- Meeting notes: capture your microphone (consent checkbox required, visible recording indicator) or paste a transcript, then get an AI summary and action items.

Sessions, reference text, meeting notes, and your API key are stored in this browser's local
storage. Requests for AI feedback go from the local server (`/api/chat`) to the
provider you chose, only when you click the button. The app does not provide
covert live-call assistance.

## Added features

- **Meeting prep**: briefing pack, likely questions and answers, follow-up drafts.
- **Coding help**: paste, upload or screen-capture a problem; **Resume & cover letter** tools.
- **Live assistant**: language selection, approximate speaker labels, Whisper transcription (Groq/OpenAI keys) or Gemini audio, floating panel, in-page shortcuts (Alt+Shift+L/S/M/P).
- **Meeting detection** (Windows): a visible banner when a Zoom/Meet/Teams/Webex window is open; you choose whether to start.
- **Desktop launcher**: `python desktop.py` opens an app window and registers global hotkeys Ctrl+Alt+L/S/P/M (Windows).
- **AI settings**: free-key link list and local backup/import (no accounts or cloud sync).
- There is no hidden or undetectable mode.
