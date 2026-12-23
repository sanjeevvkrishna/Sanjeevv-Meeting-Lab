"""End-to-end tests: drive the real UI in Edge against the real server, with a fake AI provider and fake speech APIs."""
import json
import re
import struct
import zlib
import pytest
from playwright.sync_api import expect, sync_playwright

import main
from conftest import FakeResponse, chat_reply, http_error

STATE_KEY = "practice-lab-state-v1"
LLM_KEY = "practice-lab-llm-v1"
IV_KEY = "practice-lab-voice-interview"
GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai"
QUESTIONS_JSON = json.dumps([f"Generated question {i}?" for i in range(1, 7)])

INIT_SCRIPT = """
window.__recs = [];
window.__spoken = [];
class FakeRec {
  constructor() { window.__recs.push(this); this.active = false; }
  start() { this.active = true; }
  stop() { this.active = false; if (this.onend) this.onend(); }
  abort() { this.active = false; }
}
window.SpeechRecognition = FakeRec;
window.webkitSpeechRecognition = FakeRec;
window.__say = (text, final = true) => {
  const rec = [...window.__recs].reverse().find((r) => r.active && r.onresult);
  if (!rec) return false;
  const item = Object.assign([{ transcript: text }], { isFinal: final });
  rec.onresult({ resultIndex: 0, results: [item] });
  return true;
};
const fakeSynth = {
  speaking: false, pending: false,
  cancel() {}, getVoices() { return []; },
  speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); },
};
Object.defineProperty(window, "speechSynthesis", { value: fakeSynth, configurable: true });
if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new Error("cancelled"));
window.__printed = 0;
"""


def default_ai(call):
    if call["url"].endswith("/models"):
        return FakeResponse(json.dumps({"data": []}).encode())
    messages = call["json"]["messages"]
    system = messages[0]["content"]
    if not isinstance(system, str):
        system = ""
    if "live spoken mock interview" in system:
        return chat_reply("NEXT")
    if "exactly one probing follow-up" in system:
        return chat_reply("Can you share a concrete metric?")
    if "mock-interview questions" in system:
        return chat_reply(QUESTIONS_JSON)
    return chat_reply(f"AI reply to: {system[:30]}")


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch(channel="msedge", headless=True)
        yield b
        b.close()


@pytest.fixture()
def app(browser, server, upstream):
    upstream.handler = default_ai
    context = browser.new_context(permissions=["clipboard-read", "clipboard-write"], accept_downloads=True)
    context.add_init_script(INIT_SCRIPT)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.dialog_handler = None
    page.goto(f"http://{server}/")
    page.wait_for_selector("#app .page-heading")
    page.errors = errors
    page.upstream = upstream
    page.server = server
    yield page
    assert errors == [], f"JS errors: {errors}"
    context.close()


def go(page, view):
    page.click(f'.nav-item[data-view="{view}"]')


def connect_ai(page, slots=1, mode="same"):
    keys = [{"provider": "gemini", "baseUrl": GEMINI, "model": "gemini-3.8-flash", "apiKey": f"key-{i + 1}"} for i in range(slots)]
    page.evaluate("([k, v]) => localStorage.setItem(k, v)", [LLM_KEY, json.dumps({"mode": mode, "slots": keys})])
    page.reload()
    page.wait_for_selector("#app .page-heading")


def toast(page):
    return page.locator("#toast")


def create_session(page, title="Mock", role="Engineer", fmt=None, jd=""):
    page.click('[data-action="new-session"] >> nth=0')
    page.fill("#session-title", title)
    page.fill("#session-role", role)
    if fmt:
        page.select_option("#session-type", fmt)
    if jd:
        page.fill("#session-jd", jd)
    page.click('#session-form button[type="submit"]')
    page.wait_for_selector("#iv-orb, #answer")


def typed_mode(page):
    page.evaluate("(k) => localStorage.setItem(k, 'off')", IV_KEY)


def state_of(page):
    return page.evaluate("(k) => JSON.parse(localStorage.getItem(k) || 'null')", STATE_KEY)


def ai_calls(page):
    return [c for c in page.upstream.calls if c["url"].endswith("/chat/completions")]


# ---------------- shell, navigation, modal ----------------

def test_every_nav_item_opens_its_page(app):
    labels = {"overview": "Overview", "practice": "Practice room", "sessions": "My sessions", "resources": "Reference library",
              "prep": "Meeting prep", "live": "Live assistant", "coding": "Coding help", "career": "Resume & cover letter",
              "meetings": "Meeting notes", "settings": "AI settings"}
    for view, heading in labels.items():
        go(app, view)
        expect(app.locator(f'.nav-item[data-view="{view}"]')).to_have_class(re.compile("active"))
        expect(app.locator("#page-label")).not_to_be_empty()
        assert app.locator("#app h1, #app .focus-panel, #app .empty-state").count() > 0, view
    go(app, "overview")


def test_brand_link_returns_to_overview(app):
    go(app, "settings")
    app.click("a.brand")
    expect(app.locator("#page-label")).to_have_text("Overview")


def test_about_modal_opens_and_closes_three_ways(app):
    for closer in ("button", "escape", "backdrop"):
        app.click(".help-button")
        expect(app.locator("#modal-backdrop")).to_be_visible()
        expect(app.locator("#modal-title")).to_contain_text("calmer way")
        if closer == "button":
            app.click('.modal-actions [data-action="close-modal"]')
        elif closer == "escape":
            app.keyboard.press("Escape")
        else:
            app.mouse.click(5, 5)
        expect(app.locator("#modal-backdrop")).to_be_hidden()
    app.click(".help-button")
    app.click(".modal-close")
    expect(app.locator("#modal-backdrop")).to_be_hidden()


def test_overview_buttons_navigate(app):
    app.click('#app [data-view="practice"]')
    expect(app.locator("#page-label")).to_have_text("Practice room")
    go(app, "overview")
    app.click('#app [data-action="new-session"] >> nth=0')
    expect(app.locator("#session-form")).to_be_visible()


def test_overlay_mode_button_toggles_compact_layout(app):
    shell = app.locator("#app-shell")
    app.click("#overlay-mode-toggle")
    expect(shell).to_have_class(re.compile("overlay-mode"))
    expect(app.locator(".sidebar")).to_be_hidden()
    app.click("#overlay-mode-toggle")
    expect(shell).not_to_have_class(re.compile("overlay-mode"))
    expect(app.locator(".sidebar")).to_be_visible()


# ---------------- AI settings ----------------

def test_settings_validation_and_connect_and_disconnect(app):
    go(app, "settings")
    expect(app.locator("#ai-status")).to_have_text("Off")
    app.click('#llm-form button[type="submit"]')
    expect(app.locator("#llm-error")).to_contain_text("at least one API key")

    app.fill("#slot-key-0", "abc")
    app.select_option("#shared-model", "__custom__")
    app.fill("#shared-fields .f-model-custom", "")
    app.click('#llm-form button[type="submit"]')
    expect(app.locator("#llm-error")).to_contain_text("Choose a model")

    app.select_option("#shared-model", "gemini-3.8-flash")
    app.fill("#shared-base", "http://insecure.example")
    app.click('#llm-form button[type="submit"]')
    expect(app.locator("#llm-error")).to_contain_text("https://")

    app.fill("#shared-base", GEMINI)
    app.click('#llm-form button[type="submit"]')
    expect(app.locator("#ai-status")).to_have_text("On")
    saved = app.evaluate("(k) => JSON.parse(localStorage.getItem(k))", LLM_KEY)
    assert saved["slots"][0]["apiKey"] == "abc" and saved["slots"][0]["model"] == "gemini-3.8-flash"

    app.click('[data-action="clear-llm"]')
    expect(app.locator("#ai-status")).to_have_text("Off")
    assert app.evaluate("(k) => localStorage.getItem(k)", LLM_KEY) is None


def test_settings_default_gemini_model_and_provider_switch(app):
    go(app, "settings")
    expect(app.locator("#shared-model")).to_have_value("gemini-3.8-flash")
    app.select_option("#shared-provider", "groq")
    expect(app.locator("#shared-base")).to_have_value("https://api.groq.com/openai/v1")
    app.select_option("#shared-provider", "custom")
    expect(app.locator("#shared-fields .f-model-custom")).to_be_visible()


def test_settings_multi_key_mode_and_dedupe(app):
    go(app, "settings")
    app.check('input[name="llm-mode"][value="multi"]')
    expect(app.locator("#shared-fields")).to_be_hidden()
    app.fill("#slot-key-0", "same-key")
    app.fill("#slot-key-1", "same-key")
    app.fill("#slot-key-2", "other-key")
    app.select_option("#slot2-provider", "groq")
    app.click('#llm-form button[type="submit"]')
    expect(app.locator("#ai-status")).to_have_text("On · 2")
    saved = app.evaluate("(k) => JSON.parse(localStorage.getItem(k))", LLM_KEY)
    assert saved["mode"] == "multi" and saved["slots"][1]["provider"] == "groq"


def test_ai_failover_to_next_key_on_error(app):
    connect_ai(app, slots=2)
    seen = []

    def handler(call):
        if call["url"].endswith("/models"):
            return FakeResponse(b'{"data": []}')
        key = call["headers"]["authorization"]
        seen.append(key)
        if key.endswith("key-1"):
            return http_error(429, "limit")
        return chat_reply("from second key")

    app.upstream.handler = handler
    go(app, "career")
    app.fill("#career-resume", "My resume")
    app.click('[data-x="career-run"]')
    expect(app.locator("#career-out")).to_contain_text("from second key")
    expect(app.locator("#career-out")).not_to_contain_text("Answered by")
    assert seen[0].endswith("key-1") and seen[-1].endswith("key-2")


# ---------------- reference library ----------------

def test_library_add_open_remove_resource(app, tmp_path):
    go(app, "resources")
    expect(app.locator(".empty-state")).to_contain_text("library is empty")
    note = tmp_path / "notes.txt"
    note.write_text("Prep note content here")
    app.set_input_files("#resource-file", str(note))
    expect(app.locator(".resource-name")).to_have_text("notes.txt")
    app.click('[data-action="view-resource"]')
    expect(app.locator(".resource-content")).to_have_text("Prep note content here")
    app.click('.modal-actions [data-action="close-modal"]')
    app.click('[data-action="remove-resource"]')
    expect(app.locator(".empty-state")).to_contain_text("library is empty")


def test_library_accepts_any_file_and_rejects_over_5mb(app, tmp_path):
    go(app, "resources")
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"%PDF-1.4 test")
    app.set_input_files("#resource-file", str(pdf))
    expect(app.locator(".resource-row")).to_have_count(1)
    big = tmp_path / "big.bin"
    big.write_bytes(b"0" * (5 * 1024 * 1024 + 1))
    app.set_input_files("#resource-file", str(big))
    expect(app.locator(".resource-row")).to_have_count(1)


# ---------------- practice room: typed mode ----------------

def test_new_session_modal_cancel_and_create(app):
    typed_mode(app)
    app.click('#app [data-action="new-session"] >> nth=0')
    app.click('#session-form [data-action="close-modal"]')
    expect(app.locator("#modal-backdrop")).to_be_hidden()
    create_session(app, title="Warm-up", role="Designer", fmt="Technical interview")
    expect(app.locator("#session-count")).to_have_text("1")
    expect(app.locator("#answer")).to_be_visible()
    assert state_of(app)["sessions"][0]["type"] == "Technical interview"


def test_typed_answer_word_count_timer_rating_and_navigation(app):
    typed_mode(app)
    create_session(app)
    first_question = app.locator(".question-text").inner_text()
    app.fill("#answer", "one two three four")
    expect(app.locator("#word-count")).to_contain_text("4 words")
    assert state_of(app)["sessions"][0]["answers"][0]["text"] == "one two three four"

    app.click("#timer-button")
    expect(app.locator("#timer-button")).to_have_text("Pause timer")
    app.wait_for_timeout(1300)
    assert not app.locator("#timer").inner_text().startswith("0:00") and not app.locator("#timer").inner_text().startswith("00:00")
    app.click("#timer-button")
    expect(app.locator("#timer-button")).to_have_text("Start timer")

    app.click('[data-action="rate-answer"][data-rating="2"]')
    expect(app.locator('[data-rating="2"]')).to_have_class(re.compile("selected"))
    assert state_of(app)["sessions"][0]["answers"][0]["rating"] == 2

    expect(app.locator('[data-action="previous-question"]')).to_be_disabled()
    app.click('[data-action="next-question"]')
    assert app.locator(".question-text").inner_text() != first_question
    expect(app.locator("#answer")).to_have_value("")
    app.click('[data-action="previous-question"]')
    expect(app.locator(".question-text")).to_have_text(first_question)
    expect(app.locator("#answer")).to_have_value("one two three four")


def test_typed_ai_feedback_and_followup_buttons(app):
    connect_ai(app)
    typed_mode(app)
    create_session(app)
    app.click('[data-action="get-feedback"]')
    expect(app.locator("#toast")).to_contain_text("Write a few thoughts")
    app.fill("#answer", "I led a migration and cut costs by 30 percent.")
    app.click('[data-action="get-feedback"]')
    expect(app.locator("#ai-feedback")).to_contain_text("AI reply to: You are a supportive interview coach"[:35])
    app.click('[data-action="get-followup"]')
    expect(app.locator("#ai-feedback")).to_contain_text("Can you share a concrete metric?")


def test_typed_ai_buttons_without_key_redirect_to_settings(app):
    typed_mode(app)
    create_session(app)
    app.fill("#answer", "answer")
    app.click('[data-action="get-feedback"]')
    expect(app.locator("#page-label")).to_have_text("AI settings")


def test_dictate_button_fills_answer(app):
    typed_mode(app)
    create_session(app)
    app.click('[data-action="dictate"]')
    assert app.evaluate("window.__say('spoken words here', true)")
    expect(app.locator("#answer")).to_have_value("spoken words here")
    app.click('[data-action="dictate"]')
    expect(app.locator("#toast")).to_contain_text("Dictation stopped")


def test_finish_flow_from_finish_practice_button(app):
    typed_mode(app)
    create_session(app, title="Finish me")
    app.fill("#answer", "my answer")
    app.click('[data-action="end-practice"]')
    app.click('[data-action="close-modal"] >> nth=-1')
    expect(app.locator("#modal-backdrop")).to_be_hidden()
    app.click('[data-action="end-practice"]')
    app.click('[data-action="confirm-finish"]')
    expect(app.locator("#page-label")).to_have_text("My sessions")
    expect(app.locator(".session-list")).to_contain_text("Finish me")
    session = state_of(app)["sessions"][0]
    assert session["status"] == "Complete" and session["answers"][0]["text"] == "my answer"


def test_finish_flow_from_last_question_saves_reflection(app):
    typed_mode(app)
    create_session(app, jd="")
    count = int(re.search(r"of (\d+)", app.locator(".question-label").first.inner_text(), re.I).group(1))
    for _ in range(count - 1):
        app.click('[data-action="next-question"]')
    expect(app.locator('[data-action="next-question"]')).to_contain_text("Review session")
    app.click('[data-action="next-question"]')
    app.fill("#final-reflection", "Be concise")
    app.click('[data-action="confirm-finish"]')
    expect(app.locator("#page-label")).to_have_text("My sessions")
    assert state_of(app)["sessions"][0]["reflection"] == "Be concise"


def test_job_description_generates_custom_questions(app):
    connect_ai(app)
    typed_mode(app)
    create_session(app, jd="We need a Python engineer who knows AWS.")
    expect(app.locator(".question-text")).to_have_text("Generated question 1?")
    assert state_of(app)["sessions"][0]["customQuestions"][5] == "Generated question 6?"


def test_job_description_without_key_uses_standard_questions(app):
    typed_mode(app)
    create_session(app, jd="Some JD")
    assert state_of(app)["sessions"][0].get("customQuestions") is None


def test_practice_page_without_session_shows_empty_state(app):
    go(app, "practice")
    expect(app.locator('[data-action="new-session"]').first).to_be_visible()


# ---------------- sessions list: open, summary, export, resume, delete ----------------

def make_finished_session(app):
    typed_mode(app)
    create_session(app, title="Recap me")
    app.fill("#answer", "recorded answer")
    app.click('[data-action="end-practice"]')
    app.click('[data-action="confirm-finish"]')
    expect(app.locator("#page-label")).to_have_text("My sessions")


def test_session_row_open_summary_export_delete(app):
    connect_ai(app)
    make_finished_session(app)
    app.click('[data-action="open-session"]')
    expect(app.locator("#modal-title")).to_contain_text("Recap me")
    expect(app.locator(".about-list")).to_contain_text("recorded answer")
    app.click('[data-action="summarize-session"]')
    expect(app.locator("#ai-summary")).to_contain_text("AI reply to:")
    assert state_of(app)["sessions"][0]["summary"].startswith("AI reply to:")
    with app.expect_download() as info:
        app.click('.modal-actions [data-action="export-session"]')
    assert "recorded answer" in open(info.value.path(), encoding="utf-8").read()
    app.click('.modal-actions [data-action="close-modal"]')

    with app.expect_download() as info:
        app.click('.session-list [data-action="export-session"]')
    assert info.value.suggested_filename

    app.once("dialog", lambda d: d.dismiss())
    app.click('[data-action="delete-session"]')
    expect(app.locator("#session-count")).to_have_text("1")
    app.once("dialog", lambda d: d.accept())
    app.click('[data-action="delete-session"]')
    expect(app.locator("#session-count")).to_have_text("0")
    expect(app.locator(".empty-state")).to_contain_text("Nothing here")


def test_new_session_button_on_sessions_page(app):
    go(app, "sessions")
    app.click('#app [data-action="new-session"]')
    expect(app.locator("#session-form")).to_be_visible()


def test_resume_session_button(app):
    typed_mode(app)
    create_session(app, title="Resume me")
    app.fill("#answer", "half done")
    go(app, "sessions")
    resume = app.locator('[data-action="resume-session"]')
    expect(resume).to_have_count(1)
    resume.click()
    expect(app.locator("#page-label")).to_have_text("Practice room")
    expect(app.locator("#answer")).to_be_visible()


def test_summary_with_no_answers(app):
    connect_ai(app)
    typed_mode(app)
    create_session(app, title="Empty")
    app.click('[data-action="end-practice"]')
    app.click('[data-action="confirm-finish"]')
    app.locator(".session-list [data-action='open-session']").first.click()
    app.click('[data-action="summarize-session"]')
    expect(app.locator("#ai-summary")).to_contain_text("no answers")


# ---------------- practice room: voice interview ----------------

def say_final(page, text):
    page.wait_for_function("() => [...window.__recs].some((r) => r.active && r.onresult)")
    assert page.evaluate("(t) => window.__say(t, true)", text)


def spoken(page):
    return page.evaluate("window.__spoken")


def test_voice_interview_is_default_and_asks_questions_aloud(app):
    create_session(app, title="Voice", role="PM")
    expect(app.locator("#iv-orb")).to_be_visible()
    expect(app.locator('[data-iv="start"]')).to_be_visible()
    app.click('[data-iv="start"]')
    app.wait_for_function("() => window.__spoken.length >= 2")
    assert "interviewer" in spoken(app)[0].lower() and "PM" in spoken(app)[0]
    expect(app.locator("#iv-orb")).to_have_attribute("data-phase", "listening")
    expect(app.locator("#iv-caption")).not_to_be_empty()


def test_voice_interview_full_run_to_finish_and_save(app):
    connect_ai(app)
    create_session(app, title="Full voice")
    app.click('[data-iv="start"]')
    expect(app.locator("#iv-qlabel")).to_contain_text("of")
    n = int(re.search(r"of (\d+)", app.locator("#iv-qlabel").inner_text(), re.I).group(1))
    for i in range(n):
        say_final(app, f"This is my spoken answer number {i + 1} with enough words to count properly here")
        app.click('[data-iv="submit"]')
        if i < n - 1:
            app.wait_for_function("(i) => document.querySelector('#iv-qlabel').textContent.startsWith('Question ' + (i + 2))", arg=i)
    expect(app.locator("#iv-orb")).to_have_attribute("data-phase", "done", timeout=15000)
    expect(app.locator("#iv-feedback")).to_contain_text("AI reply to:", timeout=15000)
    answers = state_of(app)["sessions"][0]["answers"]
    assert len(answers) == n and all("spoken answer number" in a["text"] for a in answers)
    app.click('[data-iv="finish"]')
    expect(app.locator("#page-label")).to_have_text("My sessions")
    assert state_of(app)["sessions"][0]["status"] == "Complete"


def test_voice_interview_followup_question_is_spoken(app):
    connect_ai(app)

    def handler(call):
        if call["url"].endswith("/models"):
            return FakeResponse(b'{"data": []}')
        system = call["json"]["messages"][0]["content"]
        if "live spoken mock interview" in system:
            return chat_reply("What was the hardest part?")
        return chat_reply("ok")

    app.upstream.handler = handler
    create_session(app)
    app.click('[data-iv="start"]')
    say_final(app, "I led a large migration project and reduced the monthly cloud cost by thirty percent overall")
    app.click('[data-iv="submit"]')
    app.wait_for_function("() => window.__spoken.includes('What was the hardest part?')")
    expect(app.locator("#iv-orb")).to_have_attribute("data-phase", "listening")
    say_final(app, "The hardest part was coordinating the teams")
    app.click('[data-iv="submit"]')
    app.wait_for_function("() => document.querySelector('#iv-qlabel').textContent.startsWith('Question 2')")
    saved = state_of(app)["sessions"][0]["answers"][0]["text"]
    assert "migration" in saved and "Follow-up: What was the hardest part?" in saved


def test_voice_interview_silence_auto_submits(app):
    create_session(app)
    app.click('[data-iv="start"]')
    say_final(app, "Short answer given here")
    app.wait_for_function("() => document.querySelector('#iv-qlabel').textContent.startsWith('Question 2')", timeout=15000)


def test_voice_interview_repeat_skip_and_empty_submit(app):
    create_session(app)
    app.click('[data-iv="start"]')
    app.wait_for_function("() => window.__spoken.length >= 2")
    expect(app.locator("#iv-orb")).to_have_attribute("data-phase", "listening")
    question = spoken(app)[1]
    before = len(spoken(app))
    app.click('[data-iv="repeat"]')
    app.wait_for_function("(n) => window.__spoken.length > n", arg=before)
    assert spoken(app)[before] == question
    expect(app.locator("#iv-orb")).to_have_attribute("data-phase", "listening")
    app.click('[data-iv="submit"]')
    app.wait_for_function("() => window.__spoken.some((s) => s.includes(\"didn't catch\"))")
    expect(app.locator("#iv-orb")).to_have_attribute("data-phase", "listening")
    app.click('[data-iv="skip"]')
    app.wait_for_function("() => document.querySelector('#iv-qlabel').textContent.startsWith('Question 2')", timeout=10000)


def test_voice_interview_restart_and_mode_toggle(app):
    create_session(app)
    app.click('[data-iv="toggle-mode"]')
    expect(app.locator("#answer")).to_be_visible()
    app.click('[data-iv="toggle-mode"]')
    expect(app.locator("#iv-orb")).to_be_visible()
    app.click('[data-iv="start"]')
    app.wait_for_function("() => window.__spoken.length >= 2")
    app.click('[data-iv="toggle-mode"]')
    expect(app.locator("#answer")).to_be_visible()


def test_voice_interview_finish_practice_button_works(app):
    create_session(app, title="Quit early")
    app.click('[data-iv="start"]')
    app.wait_for_function("() => window.__spoken.length >= 2")
    app.click('[data-action="end-practice"]')
    app.click('[data-action="confirm-finish"]')
    expect(app.locator("#page-label")).to_have_text("My sessions")
    expect(app.locator("#modal-backdrop")).to_be_hidden()
    app.wait_for_timeout(600)
    spoken_count = len(spoken(app))
    app.wait_for_timeout(800)
    assert len(spoken(app)) == spoken_count


def test_voice_interview_requires_speech_support(app):
    app.add_init_script("delete window.SpeechRecognition; delete window.webkitSpeechRecognition;")
    app.reload()
    app.wait_for_selector("#app .page-heading")
    create_session(app)
    app.click('[data-iv="start"]')
    expect(app.locator("#toast")).to_contain_text("Voice interviews need")


# ---------------- live assistant ----------------

def test_live_assistant_flow(app):
    go(app, "live")
    app.click('[data-action="toggle-live"]')
    expect(app.locator("#page-label")).to_have_text("AI settings")
    connect_ai(app)
    go(app, "live")
    app.click('[data-action="quick-ask"]')
    expect(app.locator("#toast")).to_contain_text("Type the question first")
    app.click('[data-action="suggest-now"]')
    expect(app.locator("#toast")).to_contain_text("Nothing has been said")
    app.click('[data-action="live-notes"]')
    expect(app.locator("#toast")).to_contain_text("Nothing has been said")
    app.click('[data-action="save-live"]')
    expect(app.locator("#toast")).to_contain_text("no transcript")

    app.fill("#quick-question", "When does reporting ship?")
    app.click('[data-action="quick-ask"]')
    expect(app.locator("#live-suggestions .suggestion-q")).to_have_text("When does reporting ship?")

    app.click('[data-action="toggle-live"]')
    expect(app.locator("#live-toggle")).to_have_text("Stop listening")
    expect(app.locator("#rec-live")).to_be_visible()
    app.wait_for_function("() => window.__recs.some((r) => r.active && r.onresult)")
    app.evaluate("window.__say('We are discussing the budget today', true)")
    expect(app.locator("#live-transcript")).to_contain_text("budget today")
    app.click('[data-action="suggest-now"]')
    expect(app.locator("#live-suggestions .suggestion")).to_have_count(2)

    app.click('[data-action="live-notes"]')
    expect(app.locator("#live-notes")).to_contain_text("AI reply to:")
    app.fill("#live-title", "Budget sync")
    app.click('[data-action="save-live"]')
    expect(app.locator("#toast")).to_contain_text("Saved to Meeting notes")
    assert state_of(app)["meetings"][0]["title"] == "Budget sync"

    app.click('[data-action="toggle-live"]')
    expect(app.locator("#live-toggle")).to_have_text("Start listening")
    app.click('[data-action="clear-live"]')
    expect(app.locator("#live-transcript")).to_be_empty()
    expect(app.locator("#live-suggestions .suggestion")).to_have_count(0)


def test_live_auto_suggests_on_question(app):
    connect_ai(app)
    go(app, "live")
    app.click('[data-action="toggle-live"]')
    app.wait_for_function("() => window.__recs.some((r) => r.active && r.onresult)")
    app.evaluate("window.__say('Can you walk us through the plan?', true)")
    expect(app.locator("#live-suggestions .suggestion-q")).to_have_text("Can you walk us through the plan?")


def test_capture_meeting_audio_button_handles_cancel(app):
    connect_ai(app)
    go(app, "live")
    app.click('[data-action="toggle-capture"]')
    expect(app.locator("#toast")).to_contain_text(re.compile("cancelled|Chrome or Edge"))
    expect(app.locator("#capture-toggle")).to_have_text("Capture meeting audio")


def test_capture_requires_ai_key(app):
    go(app, "live")
    app.click('[data-action="toggle-capture"]')
    expect(app.locator("#page-label")).to_have_text("AI settings")


def test_live_platform_links_present(app):
    go(app, "live")
    links = app.locator(".platform-links a")
    assert links.count() == 8
    for i in range(links.count()):
        assert links.nth(i).get_attribute("href").startswith("https://")
        assert "noopener" in links.nth(i).get_attribute("rel")


# ---------------- meeting notes ----------------

def test_meeting_notes_generate_open_remove(app):
    go(app, "meetings")
    app.click('[data-action="generate-meeting-notes"]')
    expect(app.locator("#toast")).to_contain_text("Add a transcript")
    app.click('[data-action="capture-meeting"]')
    expect(app.locator("#toast")).to_contain_text("Confirm that everyone")
    app.check("#meeting-consent")
    app.click('[data-action="capture-meeting"]')
    expect(app.locator("#rec-indicator")).to_be_visible()
    app.evaluate("window.__say('captured from microphone', true)")
    expect(app.locator("#meeting-transcript")).to_have_value(re.compile("captured from microphone"))
    app.click('[data-action="capture-meeting"]')
    expect(app.locator("#rec-indicator")).to_be_hidden()

    app.fill("#meeting-transcript", "Alice: ship Friday. Bob: agreed.")
    app.fill("#meeting-title", "Release sync")
    app.click('[data-action="generate-meeting-notes"]')
    expect(app.locator("#toast")).to_contain_text("Connect an AI provider")
    connect_ai(app)
    go(app, "meetings")
    app.fill("#meeting-transcript", "Alice: ship Friday. Bob: agreed.")
    app.fill("#meeting-title", "Release sync")
    app.click('[data-action="generate-meeting-notes"]')
    expect(app.locator("#meeting-count")).to_have_text("1")
    expect(app.locator(".session-list")).to_contain_text("Release sync")
    app.click('[data-action="open-meeting"]')
    expect(app.locator(".resource-content")).to_contain_text("AI reply to:")
    app.click('.modal-actions [data-action="close-modal"]')
    app.click('[data-action="remove-meeting"]')
    expect(app.locator("#meeting-count")).to_have_text("0")


# ---------------- meeting prep ----------------

def test_prep_buttons(app, tmp_path):
    connect_ai(app)
    go(app, "prep")
    app.click('[data-x="prep-save"]')
    expect(app.locator("#toast")).to_contain_text("Generate a briefing first")
    app.fill("#prep-topic", "Portal v2")
    app.click('[data-x="prep-brief"]')
    expect(app.locator("#prep-brief-out")).to_contain_text("AI reply to:")
    app.click('[data-x="prep-qa"]')
    expect(app.locator("#prep-qa-out")).to_contain_text("AI reply to:")
    app.click('[data-x="prep-save"]')
    expect(app.locator("#toast")).to_contain_text("Saved to the Reference library")
    assert state_of(app)["resources"][0]["name"] == "Briefing – Portal v2"

    app.click('[data-x="follow-run"]')
    expect(app.locator("#toast")).to_contain_text("Add a transcript")
    app.fill("#follow-source", "Notes: ship Friday")
    app.select_option("#follow-type", "email")
    app.click('[data-x="follow-run"]')
    expect(app.locator("#follow-out")).to_contain_text("AI reply to:")

    app.click('[data-x="copy"][data-target="prep-brief-out"]')
    expect(app.locator("#toast")).to_contain_text("Copied")
    assert "AI reply to:" in app.evaluate("navigator.clipboard.readText()")
    with app.expect_download() as info:
        app.click('[data-x="download"][data-target="prep-brief-out"]')
    assert info.value.suggested_filename == "meeting-lab.txt"
    app.click('[data-x="download"][data-target="prep-qa-out"]') if False else None


def test_download_with_nothing_shows_toast(app):
    go(app, "prep")
    app.click('[data-x="download"][data-target="follow-out"]')
    expect(app.locator("#toast")).to_contain_text("Nothing to download")


# ---------------- coding help ----------------

def test_coding_help_buttons(app):
    connect_ai(app)
    go(app, "coding")
    app.click('[data-x="code-run"]')
    expect(app.locator("#toast")).to_contain_text("Add a problem")
    app.fill("#code-problem", "Reverse a linked list")
    app.select_option("#code-task", "hint")
    app.select_option("#code-lang", "Python")
    app.click('[data-x="code-run"]')
    expect(app.locator("#code-out")).to_contain_text("AI reply to:")
    sent = ai_calls(app)[-1]["json"]["messages"][1]["content"]
    assert "Reverse a linked list" in sent and "Python" in sent

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00\xff")) + chunk(b"IEND", b""))
    app.set_input_files("#code-image", {"name": "s.png", "mimeType": "image/png", "buffer": png})
    expect(app.locator("#code-preview")).to_be_visible()
    app.click('[data-x="code-clear-image"]')
    expect(app.locator("#code-preview")).to_be_hidden()
    app.click('[data-x="code-capture"]')
    expect(app.locator("#toast")).not_to_be_empty()


# ---------------- resume & cover letter ----------------

def test_career_generate_and_validation(app):
    connect_ai(app)
    go(app, "career")
    app.click('[data-x="career-run"]')
    expect(app.locator("#toast")).to_contain_text("Paste your resume")
    app.select_option("#career-task", "cover")
    app.fill("#career-job", "Senior engineer")
    app.fill("#career-resume", "10 years Python")
    app.fill("#career-extra", "friendly tone")
    app.click('[data-x="career-run"]')
    expect(app.locator("#career-out")).to_contain_text("AI reply to:")
    sent = ai_calls(app)[-1]["json"]["messages"][1]["content"]
    assert "Senior engineer" in sent and "10 years Python" in sent and "friendly tone" in sent


def test_career_uses_ticked_library_documents(app, tmp_path):
    connect_ai(app)
    go(app, "resources")
    f = tmp_path / "resume.txt"
    f.write_text("Resume from library")
    app.set_input_files("#resource-file", str(f))
    go(app, "career")
    app.check("[data-ctx]")
    app.click('[data-x="career-run"]')
    expect(app.locator("#career-out")).to_contain_text("AI reply to:")
    assert "Resume from library" in ai_calls(app)[-1]["json"]["messages"][1]["content"]


# ---------------- backup & preferences ----------------

def test_backup_export_and_import_round_trip(app, tmp_path):
    typed_mode(app)
    create_session(app, title="Backed up")
    go(app, "settings")
    app.check("#backup-keys")
    with app.expect_download() as info:
        app.click('[data-x="backup-export"]')
    path = tmp_path / "backup.json"
    info.value.save_as(path)
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["app"] == "sanjeevv-krishna-meeting-lab" and data["state"]["sessions"][0]["title"] == "Backed up"

    app.evaluate("(k) => localStorage.setItem(k, JSON.stringify({sessions: [], resources: [], meetings: []}))", STATE_KEY)
    app.reload()
    app.wait_for_selector("#app .page-heading")
    expect(app.locator("#session-count")).to_have_text("0")
    go(app, "settings")
    app.set_input_files("#backup-import", str(path))
    expect(app.locator("#session-count")).to_have_text("1")

    bad = tmp_path / "bad.json"
    bad.write_text("{}")
    app.set_input_files("#backup-import", str(bad))
    expect(app.locator("#toast")).to_contain_text("not a valid backup")


def test_language_preference_persists(app):
    go(app, "live")
    options = app.locator("#pref-language option")
    assert options.count() > 1
    value = options.nth(1).get_attribute("value")
    app.select_option("#pref-language", value)
    prefs = app.evaluate("() => JSON.parse(localStorage.getItem('practice-lab-prefs-v1'))")
    assert prefs["language"] == value


def test_state_persists_across_reload(app):
    typed_mode(app)
    create_session(app, title="Persisted")
    app.reload()
    app.wait_for_selector("#app .page-heading")
    expect(app.locator("#session-count")).to_have_text("1")
    go(app, "sessions")
    expect(app.locator(".session-list")).to_contain_text("Persisted")


def test_user_content_is_escaped(app):
    typed_mode(app)
    create_session(app, title="<img src=x onerror=window.__pwned=1>", role="<b>x</b>")
    go(app, "sessions")
    assert app.evaluate("window.__pwned") is None
    expect(app.locator(".session-list")).to_contain_text("<img src=x")


# ---------------- meeting recorder ----------------

FAKE_SCREEN = """
() => {
  const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
  const ctx = canvas.getContext('2d'); let n = 0;
  setInterval(() => { ctx.fillStyle = n++ % 2 ? '#c33' : '#33c'; ctx.fillRect(0, 0, 320, 180); }, 50);
  navigator.mediaDevices.getDisplayMedia = async () => {
    const stream = canvas.captureStream(20);
    window.__shares = (window.__shares || 0) + 1;
    Object.defineProperty(stream.getVideoTracks()[0], 'label', { value: 'Monitor ' + window.__shares });
    const ac = new AudioContext(); const osc = ac.createOscillator(); const dest = ac.createMediaStreamDestination();
    osc.connect(dest); osc.start();
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    return stream;
  };
  navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
}
"""


def test_recorder_requires_consent_then_records_and_downloads(app):
    app.evaluate(FAKE_SCREEN)
    go(app, "recorder")
    expect(app.locator("#page-label")).to_have_text("Meeting recorder")
    app.click('[data-rec="start"]')
    expect(toast(app)).to_contain_text("Confirm that everyone")
    app.check("#rec-consent")
    app.click('[data-rec="start"]')
    expect(app.locator('[data-rec="stop"]')).to_be_visible()
    expect(app.locator("#rec-status")).to_be_visible()
    app.wait_for_timeout(2500)
    app.click('[data-rec="pause"]')
    expect(app.locator('[data-rec="pause"]')).to_have_text("Resume")
    app.click('[data-rec="pause"]')
    app.wait_for_timeout(1200)
    app.wait_for_timeout(1500)
    app.click('[data-rec="stop"]')
    expect(app.locator("#rec-list .resource-row")).to_have_count(1)
    assert app.evaluate("rec.items[0].size") > 1000
    assert app.evaluate("rec.items[0].seconds") >= 2
    with app.expect_download() as info:
        app.click('[data-rec="download"]')
    assert info.value.suggested_filename.endswith((".webm", ".mp4"))
    app.click('[data-rec="play"]')
    expect(app.locator("#rec-player")).to_be_visible()
    app.click('[data-rec="delete"]')
    expect(app.locator("#rec-list .empty-state")).to_be_visible()


def test_recorder_cancelled_share_shows_message(app):
    go(app, "recorder")
    app.check("#rec-consent")
    app.click('[data-rec="start"]')
    expect(toast(app)).to_contain_text("Sharing was cancelled")
    expect(app.locator('[data-rec="stop"]')).to_be_hidden()


def test_recorder_change_screen_keeps_one_recording(app):
    app.evaluate(FAKE_SCREEN)
    go(app, "recorder")
    app.check("#rec-consent")
    app.click('[data-rec="start"]')
    expect(app.locator("#rec-source")).to_have_text("Monitor 1")
    app.wait_for_timeout(1500)
    app.click('[data-rec="switch"]')
    expect(app.locator("#rec-source")).to_have_text("Monitor 2")
    assert app.evaluate("window.__shares") == 2
    assert app.evaluate("rec.recorder.state") == "recording"
    app.wait_for_timeout(1500)
    app.wait_for_timeout(1500)
    app.click('[data-rec="stop"]')
    expect(app.locator("#rec-list .resource-row")).to_have_count(1)
    assert app.evaluate("rec.items[0].seconds") >= 3
    assert app.evaluate("rec.items[0].size") > 1000


def test_recorder_change_screen_cancel_keeps_recording(app):
    app.evaluate(FAKE_SCREEN)
    go(app, "recorder")
    app.check("#rec-consent")
    app.click('[data-rec="start"]')
    expect(app.locator('[data-rec="stop"]')).to_be_visible()
    app.evaluate("() => { navigator.mediaDevices.getDisplayMedia = () => Promise.reject(new Error('cancelled')); }")
    app.click('[data-rec="switch"]')
    expect(toast(app)).to_contain_text("Screen not changed")
    assert app.evaluate("rec.recorder.state") == "recording"
    expect(app.locator("#rec-source")).to_have_text("Monitor 1")
    app.wait_for_timeout(1500)
    app.click('[data-rec="stop"]')
    expect(app.locator("#rec-list .resource-row")).to_have_count(1)


# ---------------- login ----------------

def test_login_page_flow_and_logout(browser, server, monkeypatch):
    monkeypatch.setattr(main, "AUTH_USER", "sanjeev")
    monkeypatch.setattr(main, "AUTH_HASH", main.hash_password("correct horse 9"))
    main._login_fails.clear()
    page = browser.new_context().new_page()
    page.goto(f"http://{server}/")
    expect(page).to_have_url(re.compile(r"/login$"))
    page.fill("#username", "sanjeev")
    page.fill("#password", "wrong")
    page.click("#login-button")
    expect(page.locator("#error")).to_contain_text("Wrong username or password")
    page.fill("#password", "correct horse 9")
    page.click("#login-button")
    page.wait_for_selector("#app .page-heading")
    expect(page.locator("#logout-button")).to_be_visible()
    page.reload()
    page.wait_for_selector("#app .page-heading")
    page.click("#logout-button")
    expect(page).to_have_url(re.compile(r"/login$"))
    page.goto(f"http://{server}/")
    expect(page).to_have_url(re.compile(r"/login$"))
