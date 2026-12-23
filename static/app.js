const STORAGE_KEY = "practice-lab-state-v1";

const questionSets = {
  "Behavioral interview": [
    "Tell me about a project you are proud of. What was your role, and what changed because of your work?",
    "Describe a time you had to make progress with incomplete information. How did you decide what to do next?",
    "Tell me about a disagreement with a teammate. How did you work through it?",
    "What is a piece of feedback that changed how you work?",
    "Describe a mistake you made and what you learned from it.",
  ],
  "Technical interview": [
    "How would you break this problem into smaller parts before choosing an implementation?",
    "Describe a technical trade-off you made recently. What alternatives did you consider?",
    "How would you investigate a service that suddenly became much slower?",
    "Tell me about a design decision you would revisit today. What would you change?",
    "How do you make a code change easier for the next person to maintain?",
  ],
  "Career conversation": [
    "What kind of problem do you most enjoy solving, and why?",
    "Which part of your recent work best represents the way you like to contribute?",
    "What are you hoping to learn in your next role?",
    "Tell me about a time you had to adapt to a change in priorities.",
    "What would a successful first six months in this role look like to you?",
  ],
};

const labels = {
  overview: "Overview",
  practice: "Practice room",
  sessions: "My sessions",
  resources: "Reference library",
  meetings: "Meeting notes",
  live: "Live assistant",
  settings: "AI settings",
};

const app = document.querySelector("#app");
const modalBackdrop = document.querySelector("#modal-backdrop");
const modalContent = document.querySelector("#modal-content");
const toast = document.querySelector("#toast");

let state = loadState();
let activeView = "overview";
let activeSessionId = null;
let questionIndex = 0;
let draftAnswer = "";
let selectedRating = 0;
let timerSeconds = 0;
let timerHandle = null;
let toastHandle = null;
let recognition = null;

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return {
      sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
      resources: Array.isArray(saved.resources) ? saved.resources : [],
      meetings: Array.isArray(saved.meetings) ? saved.meetings : [],
    };
  } catch (error) {
    console.error("Could not read saved Practice Lab data.", error);
    return { sessions: [], resources: [], meetings: [] };
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    updateSessionCount();
  } catch (error) {
    console.error("Could not save Practice Lab data.", error);
    showToast("This browser could not save your changes. Check local storage settings.");
  }
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(value));
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastHandle);
  toastHandle = setTimeout(() => toast.classList.remove("show"), 2800);
}

function updateSessionCount() {
  document.querySelector("#session-count").textContent = String(state.sessions.length);
  document.querySelector("#meeting-count").textContent = String(state.meetings.length);
}

function navigate(view) {
  stopTimer();
  stopDictation();
  if (typeof stopInterview === "function") stopInterview();
  stopLive();
  activeView = view;
  document.querySelector("#page-label").textContent = labels[view] || "Overview";
  document.querySelectorAll(".nav-item").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === view);
  });
  render();
}

function sessionById(id) {
  return state.sessions.find((session) => session.id === id);
}

function iconForType(type) {
  if (type === "Technical interview") return "⌘";
  if (type === "Career conversation") return "↗";
  return "✳";
}

function sessionRow(session, full = false) {
  const finished = session.status === "Complete";
  const title = session.title || session.type;
  if (full) {
    return `<div class="session-full-row">
      <div class="session-type-icon">${iconForType(session.type)}</div>
      <div class="session-row-main"><strong>${escapeHTML(title)}</strong><span>${escapeHTML(session.type)} · ${escapeHTML(session.role || "Practice")} · ${formatDate(session.createdAt)}</span></div>
      <span class="session-state ${finished ? "done" : ""}">${finished ? "Complete" : "In progress"}</span>
      <div class="row-actions">
        <button class="mini-button" data-action="${finished ? "open-session" : "resume-session"}" data-id="${escapeHTML(session.id)}">${finished ? "Review" : "Continue"}</button>
        <button class="mini-button" data-action="export-session" data-id="${escapeHTML(session.id)}">Export</button>
        <button class="mini-button" data-action="delete-session" data-id="${escapeHTML(session.id)}" aria-label="Delete ${escapeHTML(title)}">Delete</button>
      </div>
    </div>`;
  }
  return `<div class="session-row">
    <div class="session-type-icon">${iconForType(session.type)}</div>
    <div class="session-row-main"><strong>${escapeHTML(title)}</strong><span>${escapeHTML(session.role || "Practice")} · ${formatDate(session.createdAt)}</span></div>
    <span class="session-state ${finished ? "done" : ""}">${finished ? "Complete" : "In progress"}</span>
    <button class="mini-button" data-action="${finished ? "open-session" : "resume-session"}" data-id="${escapeHTML(session.id)}">${finished ? "Review" : "Continue"}</button>
  </div>`;
}

function renderOverview() {
  const recent = [...state.sessions].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 4);
  const completeCount = state.sessions.filter((session) => session.status === "Complete").length;
  return `<div class="page-heading">
    <div><div class="eyebrow">A little practice goes a long way</div><h1>Your interview space</h1><p class="subheading">Build confidence by thinking out loud, one answer at a time.</p></div>
    <button class="primary-button" data-action="new-session"><span class="button-icon">＋</span>Start a practice</button>
  </div>
  <section class="hero-grid">
    <div class="welcome-card"><div class="welcome-copy">
      <div class="eyebrow">MAKE SPACE TO THINK</div><h2>Show up as your most thoughtful self.</h2>
      <p>Warm up with a focused mock interview. Your answers and reflections stay right here on your device.</p>
      <button class="primary-button" data-action="new-session">Create a practice session <span class="button-icon">→</span></button>
    </div></div>
    <div class="stat-card">
      <div><div class="stat-top"><span>YOUR PRACTICE</span><span class="stat-icon">✳</span></div><div class="stat-number">${state.sessions.length}</div><div class="stat-caption">sessions started</div></div>
      <div class="stat-footer"><span>${completeCount} completed</span><b>Keep your rhythm</b></div>
    </div>
  </section>
  <section class="dashboard-grid">
    <div class="panel">
      <div class="panel-header"><div><h2>Recent sessions</h2><p class="panel-subtitle">Pick up where you left off</p></div><button class="text-button" data-view="sessions">View all →</button></div>
      <div class="session-list">${recent.length ? recent.map((session) => sessionRow(session)).join("") : `<div class="empty-state"><strong>Your first session starts here.</strong>Create a practice and save your reflections as you go.</div>`}</div>
    </div>
    <div class="panel focus-panel">
      <div class="focus-heading"><span class="stat-icon">◎</span><div><h2>A simple practice loop</h2><p>No perfect answers required</p></div></div>
      <div class="focus-step"><span class="step-number">1</span><div><strong>Pick a focus</strong><span>Choose an interview style and role.</span></div></div>
      <div class="focus-step"><span class="step-number">2</span><div><strong>Say it in your own words</strong><span>Answer a prompt, then notice what felt clear.</span></div></div>
      <div class="focus-step"><span class="step-number">3</span><div><strong>Keep what you learn</strong><span>Review or export your notes whenever you like.</span></div></div>
      <button class="secondary-button" data-view="practice">Explore the practice room <span>→</span></button>
    </div>
  </section>
  <div class="section-heading"><h2>Make it your own</h2></div>
  <section class="quick-grid">
    <article class="quick-card"><span class="quick-icon">✳</span><h3>Behavioral practice</h3><p>Shape a clear story around the work you have done.</p></article>
    <article class="quick-card"><span class="quick-icon">⌘</span><h3>Technical thinking</h3><p>Practice explaining your approach and trade-offs.</p></article>
    <article class="quick-card"><span class="quick-icon">▧</span><h3>Bring your notes</h3><p>Keep useful reference material close at hand.</p></article>
  </section>`;
}

function getQuestions(session) {
  if (Array.isArray(session?.customQuestions) && session.customQuestions.length) return session.customQuestions;
  return questionSets[session?.type] || questionSets["Behavioral interview"];
}

function renderPractice() {
  if (sessionById(activeSessionId) && typeof interviewVoiceOn === "function" && interviewVoiceOn()) return renderInterview();
  const session = sessionById(activeSessionId);
  if (!session) {
    return `<div class="page-heading"><div><div class="eyebrow">Practice room</div><h1>Make a little room to rehearse.</h1><p class="subheading">A private space for mock interviews, spoken answers, and honest reflection.</p></div></div>
    <div class="panel focus-panel"><div class="focus-heading"><span class="stat-icon">◎</span><div><h2>Ready when you are</h2><p>Choose a session to begin</p></div></div><p class="subheading">Pick a question set, try your answer aloud, and save notes you can revisit before a real conversation.</p><button class="primary-button" data-action="new-session" style="margin-top:18px">Set up a practice <span>→</span></button></div>`;
  }
  const questions = getQuestions(session);
  questionIndex = Math.min(questionIndex, questions.length - 1);
  const answer = session.answers?.[questionIndex]?.text ?? draftAnswer;
  const words = answer.trim() ? answer.trim().split(/\s+/).length : 0;
  return `<div class="page-heading">
    <div><div class="eyebrow">${escapeHTML(session.type)}</div><h1>${escapeHTML(session.title || session.role || "Practice session")}</h1><p class="subheading">A mock practice space. Take your time; your notes stay on this device.</p></div>
    <div class="practice-actions-right"><button class="secondary-button" data-iv="toggle-mode">🎙 Voice interview</button><button class="secondary-button" data-action="end-practice">Finish practice</button></div>
  </div>
  <div class="practice-layout">
    <section class="panel practice-main">
      <div class="practice-topline"><span class="question-label">Question ${questionIndex + 1} of ${questions.length}</span><span class="timer" id="timer">${formatDuration(timerSeconds)} <span class="recording-indicator" id="timer-state" hidden>Paused</span></span></div>
      <div class="progress-track"><span style="width:${Math.round(((questionIndex + 1) / questions.length) * 100)}%"></span></div>
      <div class="question-label">TAKE A BREATH, THEN BEGIN</div>
      <h2 class="question-text">${escapeHTML(questions[questionIndex])}</h2>
      <label class="question-label" for="answer">YOUR ANSWER</label>
      <textarea class="answer-area" id="answer" placeholder="Jot down a few thoughts or write out your answer…">${escapeHTML(answer)}</textarea>
      <div class="answer-toolbar"><span id="word-count">${words} words · saved as you go</span><button class="text-button" data-action="dictate"><span class="button-icon">◉</span> Dictate</button></div>
      <div class="practice-actions">
        <button class="secondary-button" data-action="toggle-timer" id="timer-button">${timerHandle ? "Pause timer" : "Start timer"}</button>
        <div class="practice-actions-right">
          <button class="secondary-button" data-action="previous-question" ${questionIndex === 0 ? "disabled" : ""}>← Previous</button>
          <button class="primary-button" data-action="next-question">${questionIndex === questions.length - 1 ? "Review session" : "Next question"} <span>→</span></button>
        </div>
      </div>
    </section>
    <aside class="practice-side">
      <div class="panel side-card"><h3>Quick reminder</h3><p>Give just enough context, describe what you did, and share what happened. It is okay to pause and think.</p><div class="tip-line">Try a specific example instead of aiming for a perfect script.</div></div>
      <div class="panel side-card"><h3>How did that feel?</h3><p style="margin-bottom:10px">A private check-in for this answer.</p><div class="rating-list">
        ${["Needs another try", "Getting clearer", "Feels like me"].map((item, index) => `<button class="rating-option ${selectedRating === index + 1 ? "selected" : ""}" data-action="rate-answer" data-rating="${index + 1}"><span>${"★".repeat(index + 1)}</span>${item}</button>`).join("")}
      </div></div>
      <div class="panel side-card"><h3>AI coach</h3><p style="margin-bottom:10px">Get feedback on this answer from your connected model.</p><button class="secondary-button" data-action="get-feedback">Get AI feedback</button> <button class="secondary-button" data-action="get-followup">Interviewer follow-up</button>${state.resources.length ? `<div class="ctx-list"><p style="margin:10px 0 4px">Use my documents:</p>${state.resources.map((r, i) => `<label class="ctx-item"><input type="checkbox" data-ctx="${i}" ${selectedResources.has(i) ? "checked" : ""}> ${escapeHTML(r.name)}</label>`).join("")}</div>` : ""}<div class="ai-feedback" id="ai-feedback"></div></div>
      <div class="panel side-card"><h3>Keep it grounded</h3><p>This practice room does not listen unless you choose Dictate. AI feedback is sent only when you click the button, and it is for your own rehearsal.</p></div>
    </aside>
  </div>`;
}

function renderSessions() {
  const sessions = [...state.sessions].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return `<div class="page-heading">
    <div><div class="eyebrow">Your practice history</div><h1>My sessions</h1><p class="subheading">Your notes belong to you. Review them or export a copy.</p></div>
    <button class="primary-button" data-action="new-session"><span class="button-icon">＋</span>New session</button>
  </div>
  <section class="panel list-panel"><div class="panel-header"><div><h2>All practice sessions</h2><p class="panel-subtitle">${sessions.length} saved on this device</p></div></div>
    <div class="session-list">${sessions.length ? sessions.map((session) => sessionRow(session, true)).join("") : `<div class="empty-state"><strong>Nothing here just yet.</strong>Start a practice session to create your first entry.</div>`}</div>
  </section>`;
}

function renderResources() {
  return `<div class="page-heading">
    <div><div class="eyebrow">Your private library</div><h1>Reference library</h1><p class="subheading">Keep your own prep notes nearby. Files are read in this browser only.</p></div>
  </div>
  <section class="panel">
    <div class="panel-header"><div><h2>Preparation notes</h2><p class="panel-subtitle">Text files up to 500 KB are supported</p></div></div>
    <div class="resource-drop"><span class="upload-icon">↑</span><strong>Add a reference file</strong><p>Choose any file (PDF, Word, image, text...) up to 5 MB. It stays in this browser. Only text files are readable by the AI.</p><label for="resource-file" class="secondary-button">Choose file</label><input id="resource-file" class="file-input" type="file"></div>
    <div class="session-list">${state.resources.length ? state.resources.map((resource, index) => `<div class="resource-row"><span class="file-icon">▤</span><span class="resource-name" title="${escapeHTML(resource.name)}">${escapeHTML(resource.name)}</span><span class="resource-meta">${resource.fileId ? `${Math.max(1, Math.round(resource.size / 1024))} KB` : `${resource.characters} characters`}</span><button class="mini-button" data-action="view-resource" data-index="${index}">Open</button><button class="mini-button" data-action="remove-resource" data-index="${index}">Remove</button></div>`).join("") : `<div class="empty-state"><strong>Your library is empty.</strong>Add a plain-text prep note or role description to keep it close while practicing.</div>`}</div>
  </section>`;
}

function render() {
  app.innerHTML = ({
    overview: renderOverview,
    practice: renderPractice,
    sessions: renderSessions,
    resources: renderResources,
    meetings: renderMeetings,
    live: renderLive,
    settings: renderSettings,
  }[activeView] || renderOverview)();
  updateSessionCount();
  if (activeView === "settings") setupSettings();
  if (activeView === "practice") {
    const answerField = document.querySelector("#answer");
    if (answerField) answerField.addEventListener("input", onAnswerInput);
    if (typeof ivUpdate === "function") ivUpdate();
    updateTimerDisplay();
  }
  const resourceInput = document.querySelector("#resource-file");
  if (resourceInput) resourceInput.addEventListener("change", onResourceSelected);
}

function openModal(content, { locked = false } = {}) {
  modalContent.innerHTML = content;
  modalBackdrop.dataset.locked = locked ? "true" : "false";
  modalBackdrop.hidden = false;
  const firstField = modalContent.querySelector("input, select, button");
  if (firstField) firstField.focus();
}

function closeModal() {
  if (modalBackdrop.dataset.locked === "true") return;
  modalBackdrop.hidden = true;
  modalContent.innerHTML = "";
}

const LLM_KEY = "practice-lab-llm-v1";
const providers = {
  gemini: { name: "Google Gemini (free tier)", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", keyUrl: "https://aistudio.google.com/apikey", models: ["gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"] },
  groq: { name: "Groq (free tier)", baseUrl: "https://api.groq.com/openai/v1", keyUrl: "https://console.groq.com/keys", models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "openai/gpt-oss-20b", "openai/gpt-oss-120b"] },
  openrouter: { name: "OpenRouter (free models)", baseUrl: "https://openrouter.ai/api/v1", keyUrl: "https://openrouter.ai/keys", models: ["meta-llama/llama-3.3-70b-instruct:free", "deepseek/deepseek-chat-v3-0324:free", "google/gemma-3-27b-it:free", "mistralai/mistral-small-3.2-24b-instruct:free"] },
  mistral: { name: "Mistral (free tier)", baseUrl: "https://api.mistral.ai/v1", keyUrl: "https://console.mistral.ai/api-keys", models: ["mistral-small-latest", "mistral-large-latest", "open-mistral-nemo"] },
  cerebras: { name: "Cerebras (free tier)", baseUrl: "https://api.cerebras.ai/v1", keyUrl: "https://cloud.cerebras.ai", models: ["llama-3.3-70b", "llama3.1-8b", "gpt-oss-120b"] },
  github: { name: "GitHub Models (free with GitHub account)", baseUrl: "https://models.github.ai/inference", keyUrl: "https://github.com/settings/tokens", models: ["openai/gpt-4o-mini", "openai/gpt-4.1-mini", "meta/Llama-3.3-70B-Instruct"] },
  openai: { name: "OpenAI (paid)", baseUrl: "https://api.openai.com/v1", keyUrl: "https://platform.openai.com/api-keys", models: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o", "gpt-4.1"] },
  custom: { name: "Other (any OpenAI-compatible API)", baseUrl: "", keyUrl: "", models: [] },
};
const CUSTOM_MODEL = "__custom__";

const MAX_KEYS = 5;
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000;
const TRANSIENT_COOLDOWN_MS = 30 * 1000;
const slotHealth = new Map();

// Saved shape: { mode: "same" | "multi", slots: [{ provider, baseUrl, model, apiKey }] }, in failover order.
function loadLLM() {
  try {
    const saved = JSON.parse(localStorage.getItem(LLM_KEY) || "null");
    if (!saved) return null;
    const slots = (Array.isArray(saved.slots) ? saved.slots : [saved])
      .filter((slot) => slot && slot.apiKey && slot.baseUrl && slot.model)
      .slice(0, MAX_KEYS);
    return slots.length ? { mode: saved.mode === "multi" ? "multi" : "same", slots } : null;
  } catch (error) {
    return null;
  }
}

function updateAIStatus() {
  const badge = document.querySelector("#ai-status");
  const config = loadLLM();
  if (badge) badge.textContent = config ? (config.slots.length > 1 ? `On · ${config.slots.length}` : "On") : "Off";
}

function slotStatusText(index) {
  const health = slotHealth.get(index);
  if (!health || health.until <= Date.now()) return "";
  if (health.until === Infinity) return `Rejected (${health.reason}) — check this key`;
  return `Paused (${health.reason}) — retrying in ${Math.max(1, Math.ceil((health.until - Date.now()) / 60000))} min`;
}

function llmFieldsHTML(prefix) {
  return `<div class="form-grid llm-fields">
    <div class="field-group"><label for="${prefix}-provider">Provider</label><select class="select f-provider" id="${prefix}-provider">${Object.entries(providers).map(([id, p]) => `<option value="${id}">${escapeHTML(p.name)}</option>`).join("")}</select><a class="text-button f-keylink" target="_blank" rel="noopener noreferrer"></a></div>
    <div class="field-group"><label for="${prefix}-base">Base URL</label><input class="field f-base" id="${prefix}-base" type="url" placeholder="https://…/v1"></div>
    <div class="field-group"><label for="${prefix}-model">Model</label><select class="select f-model" id="${prefix}-model"></select><input class="field f-model-custom" placeholder="Type the model name" aria-label="Custom model name" hidden></div>
  </div>`;
}

function wireLLMFields(root, saved) {
  const providerSelect = root.querySelector(".f-provider");
  const baseInput = root.querySelector(".f-base");
  const modelSelect = root.querySelector(".f-model");
  const modelCustom = root.querySelector(".f-model-custom");
  const keyLink = root.querySelector(".f-keylink");
  const syncModelInput = () => { modelCustom.hidden = modelSelect.value !== CUSTOM_MODEL; };
  const applyProvider = (savedSlot) => {
    const provider = providers[providerSelect.value];
    baseInput.value = savedSlot?.baseUrl || provider.baseUrl;
    const savedModel = savedSlot?.model;
    const isCustomSaved = Boolean(savedModel) && !provider.models.includes(savedModel);
    modelSelect.innerHTML = [...provider.models.map((m) => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`), `<option value="${CUSTOM_MODEL}">Other (type a model name)…</option>`].join("");
    modelSelect.value = isCustomSaved || !provider.models.length ? CUSTOM_MODEL : savedModel || provider.models[0];
    modelCustom.value = isCustomSaved ? savedModel : "";
    keyLink.textContent = provider.keyUrl ? "Get a key for this provider ↗" : "";
    keyLink.href = provider.keyUrl || "#";
    keyLink.hidden = !provider.keyUrl;
    syncModelInput();
  };
  providerSelect.value = saved?.provider && providers[saved.provider] ? saved.provider : "gemini";
  providerSelect.addEventListener("change", () => applyProvider(null));
  modelSelect.addEventListener("change", syncModelInput);
  applyProvider(saved);
}

function readLLMFields(root) {
  const modelSelect = root.querySelector(".f-model");
  return {
    provider: root.querySelector(".f-provider").value,
    baseUrl: root.querySelector(".f-base").value.trim().replace(/\/+$/, ""),
    model: modelSelect.value === CUSTOM_MODEL ? root.querySelector(".f-model-custom").value.trim() : modelSelect.value,
  };
}

function renderSettings() {
  const current = loadLLM();
  const mode = current?.mode || "same";
  const slotCards = Array.from({ length: MAX_KEYS }, (_, i) => `<fieldset class="slot-card" data-slot="${i}">
      <legend>${i === 0 ? "Key 1 · used first" : `Key ${i + 1} · backup ${i}`} <span class="slot-status">${escapeHTML(slotStatusText(i))}</span></legend>
      <div class="slot-llm" ${mode === "same" ? "hidden" : ""}>${llmFieldsHTML(`slot${i}`)}</div>
      <div class="field-group"><label for="slot-key-${i}">API key${i === 0 ? "" : " (optional)"}</label><input class="field slot-key" id="slot-key-${i}" type="password" autocomplete="off" spellcheck="false" placeholder="Paste API key ${i + 1}" value="${escapeHTML(current?.slots[i]?.apiKey || "")}"></div>
    </fieldset>`).join("");
  return `<div class="page-heading"><div><div class="eyebrow">Connect your AI</div><h1>AI settings</h1><p class="subheading">Add up to ${MAX_KEYS} keys. When one hits its free limit, the app switches to the next automatically. Keys are stored only in this browser.</p></div></div>
    <section class="panel settings-panel">
    <form id="llm-form">
      <div class="mode-choice" role="radiogroup" aria-label="How to use your keys">
        <label class="mode-option"><input type="radio" name="llm-mode" value="same" ${mode === "same" ? "checked" : ""}><span><strong>One provider, several keys</strong>Same provider and model; moves to the next key when one runs out.</span></label>
        <label class="mode-option"><input type="radio" name="llm-mode" value="multi" ${mode === "multi" ? "checked" : ""}><span><strong>Different providers</strong>Each key has its own provider and model; moves to the next provider when one runs out.</span></label>
      </div>
      <div id="shared-fields" ${mode === "multi" ? "hidden" : ""}>${llmFieldsHTML("shared")}</div>
      ${slotCards}
      <p class="modal-intro" id="llm-error" style="color:#b3402f" role="alert"></p>
      <div class="modal-actions">${current ? `<button type="button" class="secondary-button" data-action="clear-llm">Disconnect all</button>` : ""}<button type="submit" class="primary-button">${current ? "Save changes" : "Connect"} <span>→</span></button></div>
    </form></section>`;
}

function setupSettings() {
  const current = loadLLM();
  const form = document.querySelector("#llm-form");
  const sharedRoot = document.querySelector("#shared-fields");
  const slotRoots = [...form.querySelectorAll(".slot-card")];
  wireLLMFields(sharedRoot, current?.slots[0]);
  slotRoots.forEach((card, i) => wireLLMFields(card.querySelector(".slot-llm"), current?.slots[i] || current?.slots[0]));

  const selectedMode = () => form.querySelector('input[name="llm-mode"]:checked').value;
  form.querySelectorAll('input[name="llm-mode"]').forEach((radio) => radio.addEventListener("change", () => {
    const multi = selectedMode() === "multi";
    sharedRoot.hidden = multi;
    slotRoots.forEach((card) => { card.querySelector(".slot-llm").hidden = !multi; });
  }));

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const error = document.querySelector("#llm-error");
    const mode = selectedMode();
    const shared = readLLMFields(sharedRoot);
    const slots = [];
    for (const [i, card] of slotRoots.entries()) {
      const apiKey = card.querySelector(".slot-key").value.trim();
      if (!apiKey) continue;
      const fields = mode === "same" ? shared : readLLMFields(card.querySelector(".slot-llm"));
      if (!fields.model) { error.textContent = `Choose a model for key ${i + 1}.`; return; }
      if (!/^https:\/\//i.test(fields.baseUrl)) { error.textContent = `The base URL for key ${i + 1} must start with https://`; return; }
      if (slots.some((slot) => slot.apiKey === apiKey && slot.baseUrl === fields.baseUrl)) continue;
      slots.push({ ...fields, apiKey });
    }
    if (!slots.length) { error.textContent = "Enter at least one API key."; return; }
    localStorage.setItem(LLM_KEY, JSON.stringify({ mode, slots }));
    slotHealth.clear();
    updateAIStatus();
    render();
    showToast(`AI connected with ${slots.length} key${slots.length > 1 ? "s" : ""}.`);
  });
}

function markSlotFailure(index, status) {
  let reason = `error ${status}`;
  let until = Date.now() + RATE_LIMIT_COOLDOWN_MS;
  if (status === 429) reason = "limit reached";
  else if ([401, 402, 403].includes(status)) { reason = `error ${status}`; until = Infinity; }
  else if (status >= 500) { reason = "provider unavailable"; until = Date.now() + TRANSIENT_COOLDOWN_MS; }
  slotHealth.set(index, { until, reason });
  return reason;
}

// Tries each key in order, skipping paused ones, and returns the first successful reply.
async function chatWithFailover(config, messages) {
  const now = Date.now();
  const indexed = config.slots.map((slot, index) => ({ slot, index }));
  const ready = indexed.filter(({ index }) => (slotHealth.get(index)?.until ?? 0) <= now);
  const candidates = ready.length ? ready : indexed.filter(({ index }) => slotHealth.get(index)?.until !== Infinity);
  const failures = [];
  for (const { slot, index } of candidates) {
    const response = await fetch("api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: slot.apiKey, base_url: slot.baseUrl, model: slot.model, messages }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.text) {
      slotHealth.delete(index);
      return { text: data.text, index, slot, failures };
    }
    const detail = response.status === 404
      ? ` — model "${slot.model}" or base URL not found (${String(data.error || "").replace(/\s+/g, " ").slice(0, 200)}); base URL used: ${slot.baseUrl}`
      : [400, 429].concat([500, 502, 503, 504]).includes(response.status) && data.error ? ` — ${String(data.error).replace(/\s+/g, " ").slice(0, 200)}` : "";
    failures.push(`Key ${index + 1} (${providers[slot.provider]?.name.split(" (")[0] || slot.provider}): ${markSlotFailure(index, response.status)}${detail}`);
  }
  throw new Error(failures.length ? `No key worked. ${failures.join("; ")}.` : "Every key was rejected. Check them in AI settings.");
}

const selectedResources = new Set();

function contextFromResources() {
  const picked = [...selectedResources].map((i) => state.resources[i]).filter(Boolean);
  if (!picked.length) return "";
  return `\n\nCandidate's reference documents (use them for relevant, specific advice):\n${picked.map((r) => `--- ${r.name} ---\n${r.text ? r.text.slice(0, 6000) : "(binary file; contents not readable)"}`).join("\n")}`;
}

// Runs a prompt through the saved keys with failover; writes progress and the result into `output`.
async function askAI(messages, output) {
  const config = loadLLM();
  if (!config) { showToast("Connect an AI provider first."); navigate("settings"); return null; }
  output.textContent = "Thinking…";
  try {
    const result = await chatWithFailover(config, messages);
    output.textContent = result.text;
    updateAIStatus();
    return result.text;
  } catch (error) {
    console.error("AI request failed.", error);
    output.textContent = error instanceof TypeError ? "Could not reach the local server. Is it still running?" : `Could not complete the request. ${error.message}`;
    return null;
  }
}

function currentAnswerContext() {
  const session = sessionById(activeSessionId);
  const question = getQuestions(session)[questionIndex];
  const answer = (document.querySelector("#answer")?.value || draftAnswer).trim();
  return { session, question, answer };
}

async function requestFeedback() {
  const { session, question, answer } = currentAnswerContext();
  if (!loadLLM()) { showToast("Connect an AI provider first."); navigate("settings"); return; }
  if (!answer) { showToast("Write a few thoughts first, then ask for feedback."); return; }
  await askAI([
    { role: "system", content: "You are a supportive interview coach. Give concise, practical feedback on the candidate's practice answer: two strengths, two improvements, and a sharper example sentence. Use plain text, under 180 words." },
    { role: "user", content: `Role focus: ${session?.role || "general"}\nQuestion: ${question}\n\nMy practice answer:\n${answer}${contextFromResources()}` },
  ], document.querySelector("#ai-feedback"));
}

async function requestFollowUp() {
  const { session, question, answer } = currentAnswerContext();
  if (!loadLLM()) { showToast("Connect an AI provider first."); navigate("settings"); return; }
  if (!answer) { showToast("Answer the question first, then the interviewer can follow up."); return; }
  await askAI([
    { role: "system", content: "You are a realistic but friendly interviewer running a mock interview. Reply with exactly one probing follow-up question based on the candidate's answer. No preamble." },
    { role: "user", content: `Role focus: ${session?.role || "general"}\nQuestion asked: ${question}\n\nCandidate's answer:\n${answer}${contextFromResources()}` },
  ], document.querySelector("#ai-feedback"));
}

async function generateQuestions(role, description) {
  const output = document.createElement("div");
  const text = await askAI([
    { role: "system", content: "You write mock-interview questions. Reply with only a JSON array of exactly 6 question strings tailored to the role and job description, mixing behavioral and technical." },
    { role: "user", content: `Role: ${role || "not specified"}\nJob description / notes:\n${description.slice(0, 8000)}` },
  ], output);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
    const questions = parsed.filter((q) => typeof q === "string" && q.trim()).slice(0, 10);
    return questions.length ? questions : null;
  } catch (error) {
    console.error("Could not parse generated questions.", error);
    return null;
  }
}

async function summarizeSession(id) {
  const session = sessionById(id);
  const output = document.querySelector("#ai-summary");
  if (!session || !output) return;
  const answered = (session.answers || []).some((a) => a?.text?.trim());
  const qa = (session.answers || []).map((a, i) => `Q${i + 1}: ${getQuestions(session)[i]}\nA: ${a?.text || "(no answer)"}`).join("\n\n");
  if (!answered) { output.textContent = "There are no answers to summarize yet."; return; }
  const text = await askAI([
    { role: "system", content: "You summarize a mock interview practice session. Give: overall impression (2 sentences), top 3 strengths, top 3 things to improve, and 3 concrete next steps. Plain text, concise." },
    { role: "user", content: `Role focus: ${session.role || "general"}\n\n${qa}` },
  ], output);
  if (text) { session.summary = text; saveState(); }
}

let liveActive = false;
let liveRecognition = null;
let liveLines = [];
let liveSuggestions = [];
let liveNotesText = "";
let liveBusy = false;
let liveNotesBusy = false;
let liveLastAuto = 0;
let liveLinesAtNotes = 0;
const LIVE_AUTO_COOLDOWN_MS = 8000;
const LIVE_NOTES_EVERY = 12;
const questionStart = /^(what|why|how|when|where|who|which|whose|can you|could you|would you|will you|do you|did you|have you|are you|is there|tell me|describe|explain|walk me through|give me)\b/i;

function looksLikeQuestion(text) {
  const t = text.trim();
  return t.length > 8 && (t.endsWith("?") || questionStart.test(t));
}

function suggestionsHTML() {
  return liveSuggestions.length
    ? liveSuggestions.map((s) => `<div class="suggestion"><div class="suggestion-q">${escapeHTML(s.question)}</div><div class="suggestion-a">${escapeHTML(s.reply)}</div></div>`).join("")
    : `<div class="empty-state"><strong>No suggestions yet.</strong>When someone asks a question, a draft reply appears here.</div>`;
}

function renderLive() {
  return `<div class="page-heading"><div><div class="eyebrow">Open, in-the-room assistant</div><h1>Live assistant</h1><p class="subheading">Listens through your microphone while you are in a meeting, drafts replies when a question is asked, and keeps running notes. The recording badge stays visible while it listens.</p></div></div>
  <section class="panel settings-panel">
    <p class="panel-subtitle" style="margin-bottom:12px">Tip: if other people are on the call, check the recording rules where you live and your workplace.</p>
    <div class="field-group"><label for="live-style">Assistant style</label><select class="field" id="live-style"><option value="general">General meeting</option><option value="stakeholder">Stakeholder Q&amp;A (product / business analysis, answers from your project documents)</option></select></div>
    <div class="field-group"><label for="quick-question">Quick ask</label><div class="live-controls"><input class="field" id="quick-question" placeholder="Type a stakeholder's question, e.g. When does the reporting feature ship?"><button class="secondary-button" data-action="quick-ask">Get answer</button></div></div>
    <div class="live-controls">
      <button class="primary-button" id="live-toggle" data-action="toggle-live">Start listening</button>
      <span class="recording-indicator" id="rec-live" hidden>● Listening</span>
      <label class="ctx-item"><input type="checkbox" id="live-auto" checked> Suggest a reply automatically when a question is heard</label>
    </div>
    ${state.resources.length ? `<div class="ctx-list"><p style="margin:10px 0 4px">Use my documents for suggestions:</p>${state.resources.map((r, i) => `<label class="ctx-item"><input type="checkbox" data-ctx="${i}" ${selectedResources.has(i) ? "checked" : ""}> ${escapeHTML(r.name)}</label>`).join("")}</div>` : `<p class="panel-subtitle" style="margin-top:10px">Add a resume or notes in the Reference library so suggestions can use them.</p>`}
    <p class="ai-feedback" id="live-status"></p>
  </section>
  <section class="panel settings-panel">
    <div class="panel-header"><div><h2>Meeting platforms</h2><p class="panel-subtitle">Works with Zoom, Google Meet, Teams, Webex and any other call that plays audio in your browser or computer</p></div></div>
    <div class="platform-links">${meetingPlatforms.map(([name, url]) => `<a class="secondary-button" href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`).join("")}</div>
    <ol class="about-list">
      <li>Join your meeting in a browser tab (Zoom: "Join from your browser"), or in the desktop app.</li>
      <li>Click <strong>Capture meeting audio</strong>, then pick that meeting tab and tick <strong>Also share tab audio</strong>. For a desktop app, share the entire screen with system audio.</li>
      <li>The other speakers are transcribed into the live transcript, and replies and notes work as above. Audio transcription needs a Gemini key.</li>
    </ol>
    <div class="live-controls"><button class="primary-button" id="capture-toggle" data-action="toggle-capture">Capture meeting audio</button></div>
  </section>
  <div class="live-grid">
    <section class="panel"><div class="panel-header"><div><h2>Live transcript</h2><p class="panel-subtitle">What your microphone and the shared meeting audio say</p></div></div>
      <div class="live-transcript" id="live-transcript">${liveLines.map((l) => `<p>${escapeHTML(l)}</p>`).join("")}</div>
      <div class="live-interim" id="live-interim"></div>
      <div class="modal-actions"><button class="secondary-button" data-action="clear-live">Clear</button><button class="secondary-button" data-action="suggest-now">Suggest a reply now</button></div>
    </section>
    <section class="panel"><div class="panel-header"><div><h2>Suggested replies</h2><p class="panel-subtitle">Drafts for you to read or edit</p></div></div>
      <div id="live-suggestions">${suggestionsHTML()}</div>
    </section>
  </div>
  <section class="panel settings-panel">
    <div class="panel-header"><div><h2>Running notes</h2><p class="panel-subtitle">Summary, decisions and action items so far</p></div><button class="secondary-button" data-action="live-notes">Update notes</button></div>
    <div class="ai-feedback" id="live-notes">${escapeHTML(liveNotesText)}</div>
    <div class="field-group" style="margin-top:12px"><label for="live-title">Save as meeting notes</label><input class="field" id="live-title" maxlength="90" placeholder="Meeting title"></div>
    <div class="modal-actions"><button class="primary-button" data-action="save-live">Save to meeting notes</button></div>
  </section>`;
}

function refreshLiveSuggestions() {
  const box = document.querySelector("#live-suggestions");
  if (box) box.innerHTML = suggestionsHTML();
}

function updateLiveUI() {
  const toggle = document.querySelector("#live-toggle");
  if (toggle) toggle.textContent = liveActive ? "Stop listening" : "Start listening";
  const badge = document.querySelector("#rec-live");
  if (badge) badge.hidden = !liveActive && !captureActive;
  const capture = document.querySelector("#capture-toggle");
  if (capture) capture.textContent = captureActive ? "Stop capturing meeting audio" : "Capture meeting audio";
}

function stopLive() {
  stopCapture();
  liveActive = false;
  if (liveRecognition) {
    liveRecognition.onresult = null;
    liveRecognition.onerror = null;
    liveRecognition.onend = null;
    try { liveRecognition.stop(); } catch (error) { /* already stopped */ }
    liveRecognition = null;
  }
  updateLiveUI();
}

function startLive() {
  if (!loadLLM()) { showToast("Connect an AI provider first."); navigate("settings"); return; }
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { showToast("Speech recognition is not available in this browser. Try Chrome or Edge."); return; }
  liveActive = true;
  const begin = () => {
    if (!liveActive) return;
    const recognizer = new SpeechRecognition();
    liveRecognition = recognizer;
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.lang = (typeof liveLanguage === "function" && liveLanguage()) || navigator.language || "en-US";
    recognizer.onresult = onLiveResult;
    recognizer.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      showToast(`Listening stopped: ${event.error}.`);
      stopLive();
    };
    recognizer.onend = () => { if (liveActive) setTimeout(begin, 300); };
    try { recognizer.start(); } catch (error) { console.error("Could not start listening.", error); }
  };
  begin();
  updateLiveUI();
  showToast("Listening. Your browser may process speech using its own speech service.");
}

function addLiveLine(text, speaker = "") {
  liveLines.push(speaker ? `${speaker}: ${text}` : text);
  const box = document.querySelector("#live-transcript");
  if (box) {
    const line = document.createElement("p");
    line.textContent = speaker ? `${speaker}: ${text}` : text;
    box.append(line);
    box.scrollTop = box.scrollHeight;
  }
  const auto = document.querySelector("#live-auto")?.checked;
  if (auto && looksLikeQuestion(text) && Date.now() - liveLastAuto > LIVE_AUTO_COOLDOWN_MS) suggestReply(text);
  if (auto && liveLines.length - liveLinesAtNotes >= LIVE_NOTES_EVERY) updateLiveNotes();
}

const liveStyles = {
  general: "You are a user-visible live meeting assistant. Draft a reply the user can say, in first person, 2-4 sentences, specific and honest. Base it on the question, the recent conversation, and the user's documents when relevant. Do not invent facts that are not in the documents; if unsure, suggest a brief clarifying response instead.",
  stakeholder: "You help a product manager or business analyst answer stakeholder questions about their project. Using ONLY the project documents provided (features, scope, roadmap, timelines, risks, dependencies, status), draft a clear, confident, first-person answer in 2-4 sentences. Lead with the direct answer, then one supporting detail. If the documents do not cover the question, do not invent dates, scope or numbers; instead give a short honest reply such as committing to confirm and follow up, and say what is missing.",
};

function quickAsk() {
  const input = document.querySelector("#quick-question");
  const question = input?.value.trim();
  if (!question) { showToast("Type the question first."); return; }
  input.value = "";
  suggestReply(question, true);
}

const CAPTURE_CHUNK_MS = 10000;
const CAPTURE_SILENCE_RMS = 0.004;
const meetingPlatforms = [
  ["Zoom", "https://zoom.us/join"],
  ["Google Meet", "https://meet.google.com/"],
  ["Microsoft Teams", "https://teams.microsoft.com/"],
  ["Webex", "https://www.webex.com/"],
  ["Discord", "https://discord.com/app"],
  ["Whereby", "https://whereby.com/"],
  ["Jitsi Meet", "https://meet.jit.si/"],
  ["Slack huddles", "https://app.slack.com/"],
];
let captureActive = false;
let captureContext = null;
let captureProcessor = null;
let captureBuffers = [];
let captureStream = null;
let captureQueue = Promise.resolve();

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// Downsamples to 16 kHz mono 16-bit WAV; returns null when the audio is effectively silent.
function pcmToWavBase64(samples, inputRate) {
  const ratio = inputRate / 16000;
  const length = Math.floor(samples.length / ratio);
  const pcm = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += samples[j];
    pcm[i] = sum / (end - start);
  }
  let energy = 0;
  for (let i = 0; i < length; i += 1) energy += pcm[i] * pcm[i];
  if (!length || Math.sqrt(energy / length) < CAPTURE_SILENCE_RMS) return null;
  const wav = new DataView(new ArrayBuffer(44 + length * 2));
  const write = (offset, text) => [...text].forEach((c, i) => wav.setUint8(offset + i, c.charCodeAt(0)));
  write(0, "RIFF"); wav.setUint32(4, 36 + length * 2, true); write(8, "WAVEfmt ");
  wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
  wav.setUint32(24, 16000, true); wav.setUint32(28, 32000, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
  write(36, "data"); wav.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i += 1) wav.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return bytesToBase64(new Uint8Array(wav.buffer));
}

async function transcribeChunk(samples, inputRate) {
  try {
    const data = pcmToWavBase64(samples, inputRate);
    if (!data) return;
    const result = await chatWithFailover(loadLLM(), [{
      role: "user",
      content: [
        { type: "text", text: "Transcribe this meeting audio verbatim. Reply with only the spoken words. If there is no clear speech, reply with exactly: [silence]" },
        { type: "input_audio", input_audio: { data, format: "wav" } },
      ],
    }]);
    const text = result.text.trim();
    if (text && !/^\[?silence\]?\.?$/i.test(text)) addLiveLine(text, "Meeting");
    updateAIStatus();
  } catch (error) {
    console.error("Could not transcribe meeting audio.", error);
    const status = document.querySelector("#live-status");
    if (status) status.textContent = `Could not transcribe meeting audio. ${error instanceof TypeError ? "Is the local server running?" : error.message} (Audio transcription needs a Gemini key.)`;
  }
}

function flushCapture() {
  if (!captureBuffers.length) return;
  const total = captureBuffers.reduce((n, b) => n + b.length, 0);
  const samples = new Float32Array(total);
  let offset = 0;
  for (const b of captureBuffers) { samples.set(b, offset); offset += b.length; }
  captureBuffers = [];
  const rate = captureContext.sampleRate;
  captureQueue = captureQueue.then(() => transcribeChunk(samples, rate));
}

function stopCapture() {
  if (captureActive) flushCapture();
  captureActive = false;
  captureProcessor?.disconnect();
  captureProcessor = null;
  captureStream?.getTracks().forEach((track) => track.stop());
  captureStream = null;
  captureContext?.close();
  captureContext = null;
  updateLiveUI();
}

async function startCapture() {
  if (!loadLLM()) { showToast("Connect an AI provider first."); navigate("settings"); return; }
  if (!navigator.mediaDevices?.getDisplayMedia) { showToast("Meeting audio capture needs Chrome or Edge on desktop."); return; }
  let shared;
  try {
    shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch (error) {
    showToast("Sharing was cancelled.");
    return;
  }
  const audioTracks = shared.getAudioTracks();
  if (!audioTracks.length) {
    shared.getTracks().forEach((track) => track.stop());
    showToast("No audio was shared. Choose the meeting tab and tick \"Also share tab audio\".");
    return;
  }
  const sharedLabel = shared.getVideoTracks()[0]?.label || "";
  shared.getVideoTracks().forEach((track) => track.stop());
  if (typeof onCaptureShared === "function") onCaptureShared(sharedLabel);
  captureStream = new MediaStream(audioTracks);
  audioTracks[0].onended = stopCapture;
  captureContext = new AudioContext();
  const source = captureContext.createMediaStreamSource(captureStream);
  captureProcessor = captureContext.createScriptProcessor(4096, 1, 1);
  captureBuffers = [];
  let collected = 0;
  captureProcessor.onaudioprocess = (event) => {
    if (!captureActive) return;
    const chunk = new Float32Array(event.inputBuffer.getChannelData(0));
    captureBuffers.push(chunk);
    collected += chunk.length;
    if (collected >= captureContext.sampleRate * (CAPTURE_CHUNK_MS / 1000)) { collected = 0; flushCapture(); }
  };
  const mute = captureContext.createGain();
  mute.gain.value = 0;
  source.connect(captureProcessor);
  captureProcessor.connect(mute);
  mute.connect(captureContext.destination);
  captureActive = true;
  updateLiveUI();
  showToast("Capturing meeting audio. Your browser shows its sharing indicator while this runs.");
}

function onLiveResult(event) {
  let interim = "";
  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const text = event.results[i][0].transcript.trim();
    if (!text) continue;
    if (event.results[i].isFinal) {
      addLiveLine(text);
    } else {
      interim += `${text} `;
    }
  }
  const interimBox = document.querySelector("#live-interim");
  if (interimBox) interimBox.textContent = interim;
}

async function suggestReply(question, manual = false) {
  if (!loadLLM()) { showToast("Connect an AI provider first."); navigate("settings"); return; }
  if (liveBusy) { if (manual) showToast("Still working on the last suggestion."); return; }
  const target = question || [...liveLines].reverse().find(looksLikeQuestion) || liveLines[liveLines.length - 1];
  if (!target) { showToast("Nothing has been said yet."); return; }
  liveBusy = true;
  liveLastAuto = Date.now();
  const status = document.querySelector("#live-status");
  const text = await askAI([
    { role: "system", content: liveStyles[document.querySelector("#live-style")?.value || "general"] },
    { role: "user", content: `Question or latest statement:\n${target}\n\nRecent conversation:\n${liveLines.slice(-20).join("\n").slice(-3000)}${contextFromResources()}` },
  ], status || document.createElement("div"));
  liveBusy = false;
  if (text) {
    liveSuggestions.unshift({ question: target, reply: text.trim() });
    if (status) status.textContent = "";
    refreshLiveSuggestions();
  }
}

async function updateLiveNotes() {
  if (liveNotesBusy) return;
  if (!liveLines.length) { showToast("Nothing has been said yet."); return; }
  liveNotesBusy = true;
  liveLinesAtNotes = liveLines.length;
  const output = document.querySelector("#live-notes") || document.createElement("div");
  const text = await askAI([
    { role: "system", content: "You maintain running meeting notes. Give: short summary, key decisions, action items with owners if mentioned, open questions. Plain text, concise." },
    { role: "user", content: `Transcript so far:\n${liveLines.join("\n").slice(-24000)}` },
  ], output);
  liveNotesBusy = false;
  if (text) liveNotesText = text.trim();
}

function saveLiveMeeting() {
  if (!liveLines.length) { showToast("There is no transcript to save yet."); return; }
  const title = document.querySelector("#live-title").value.trim() || "Live meeting";
  state.meetings.unshift({ id: crypto.randomUUID(), title, transcript: liveLines.join("\n"), notes: liveNotesText || "(Notes were not generated.)\n\n" + liveLines.join("\n"), createdAt: new Date().toISOString() });
  saveState();
  showToast("Saved to Meeting notes.");
}

function renderMeetings() {
  return `<div class="page-heading"><div><div class="eyebrow">Meetings everyone knows about</div><h1>Meeting notes</h1><p class="subheading">Capture your own microphone or paste a transcript, then get an AI summary and action items. Only record when all participants have agreed.</p></div></div>
  <section class="panel settings-panel">
    <div class="field-group"><label for="meeting-title">Meeting title</label><input class="field" id="meeting-title" maxlength="90" placeholder="e.g. Weekly sync"></div>
    <label class="mode-option" style="margin:12px 0"><input type="checkbox" id="meeting-consent"><span><strong>Everyone in this meeting knows it is being transcribed</strong>Required before capturing audio.</span></label>
    <div class="field-group"><label for="meeting-transcript">Transcript</label><textarea class="answer-area" id="meeting-transcript" placeholder="Type, paste, or capture your microphone…"></textarea></div>
    <div class="answer-toolbar"><span><span class="recording-indicator" id="rec-indicator" hidden>● Recording</span></span><button class="text-button" data-action="capture-meeting"><span class="button-icon">◉</span> Capture microphone</button></div>
    <div class="modal-actions"><button class="primary-button" data-action="generate-meeting-notes">Generate notes <span>→</span></button></div>
    <div class="ai-feedback" id="meeting-output"></div>
  </section>
  <section class="panel list-panel"><div class="panel-header"><div><h2>Saved meeting notes</h2><p class="panel-subtitle">${state.meetings.length} saved on this device</p></div></div>
    <div class="session-list">${state.meetings.length ? state.meetings.map((m, i) => `<div class="resource-row"><span class="file-icon">✎</span><span class="resource-name">${escapeHTML(m.title)}</span><span class="resource-meta">${formatDate(m.createdAt)}</span><button class="mini-button" data-action="open-meeting" data-index="${i}">Open</button><button class="mini-button" data-action="remove-meeting" data-index="${i}">Remove</button></div>`).join("") : `<div class="empty-state"><strong>No meeting notes yet.</strong>Generate notes from a transcript to save them here.</div>`}</div>
  </section>`;
}

function captureMeeting() {
  const consent = document.querySelector("#meeting-consent");
  if (!consent.checked) { showToast("Confirm that everyone in the meeting knows it is being transcribed."); return; }
  if (recognition) { stopDictation(); document.querySelector("#rec-indicator").hidden = true; showToast("Capture stopped."); return; }
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { showToast("Speech recognition is not available in this browser. Paste a transcript instead."); return; }
  const field = document.querySelector("#meeting-transcript");
  const indicator = document.querySelector("#rec-indicator");
  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.lang = navigator.language || "en-US";
  recognition.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      if (event.results[i].isFinal) field.value += `${field.value && !field.value.endsWith("\n") ? "\n" : ""}${event.results[i][0].transcript.trim()}`;
    }
  };
  recognition.onerror = (event) => { showToast(`Capture stopped: ${event.error}.`); stopDictation(); indicator.hidden = true; };
  recognition.onend = () => { recognition = null; indicator.hidden = true; };
  recognition.start();
  indicator.hidden = false;
  showToast("Recording your microphone. Your browser may process speech using its own speech service.");
}

async function generateMeetingNotes() {
  const transcript = document.querySelector("#meeting-transcript").value.trim();
  const title = document.querySelector("#meeting-title").value.trim() || "Untitled meeting";
  const output = document.querySelector("#meeting-output");
  if (!transcript) { showToast("Add a transcript first."); return; }
  const text = await askAI([
    { role: "system", content: "You write meeting notes. Give: a 3-sentence summary, key decisions, action items with owners if mentioned, and open questions. Plain text, concise." },
    { role: "user", content: `Meeting: ${title}\n\nTranscript:\n${transcript.slice(0, 24000)}` },
  ], output);
  if (text) {
    state.meetings.unshift({ id: crypto.randomUUID(), title, transcript, notes: text, createdAt: new Date().toISOString() });
    saveState();
    render();
    const out = document.querySelector("#meeting-output");
    if (out) out.textContent = text;
    showToast("Meeting notes saved.");
  }
}

function newSessionModal() {
  openModal(`<div class="eyebrow">Start with a focus</div><h2 id="modal-title">Set up a practice</h2>
    <p class="modal-intro">Choose a format and role. You can keep answers short, take breaks, and come back to your notes later.</p>
    <form id="session-form">
      <div class="form-grid">
        <div class="field-group"><label for="session-title">Session name <span style="font-weight:400;color:#939c96">(optional)</span></label><input class="field" id="session-title" maxlength="70" placeholder="e.g. Product role warm-up"></div>
        <div class="field-group"><label for="session-role">Role or focus</label><input class="field" id="session-role" maxlength="70" placeholder="e.g. Product designer"></div>
        <div class="field-group"><label for="session-type">Practice format</label><select class="select" id="session-type">${Object.keys(questionSets).map((type) => `<option>${escapeHTML(type)}</option>`).join("")}</select></div>
        <div class="field-group"><label for="session-jd">Job description <span style="font-weight:400;color:#939c96">(optional — AI writes tailored questions)</span></label><textarea class="field" id="session-jd" rows="4" maxlength="8000" placeholder="Paste a job description to generate matching questions"></textarea></div>
      </div>
      <div class="modal-actions"><button type="button" class="secondary-button" data-action="close-modal">Cancel</button><button type="submit" class="primary-button">Create practice <span>→</span></button></div>
    </form>`);
  document.querySelector("#session-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const description = document.querySelector("#session-jd").value.trim();
    const role = document.querySelector("#session-role").value.trim();
    let customQuestions;
    if (description) {
      if (loadLLM()) {
        showToast("Writing questions from the job description…");
        customQuestions = await generateQuestions(role, description);
        if (!customQuestions) showToast("Could not generate questions, using the standard set.");
      } else {
        showToast("Connect an AI provider in AI settings to generate questions. Using the standard set.");
      }
    }
    const session = {
      id: crypto.randomUUID(),
      title: document.querySelector("#session-title").value.trim(),
      role,
      type: document.querySelector("#session-type").value,
      customQuestions,
      createdAt: new Date().toISOString(),
      status: "In progress",
      answers: [],
    };
    state.sessions.push(session);
    saveState();
    closeModal();
    activeSessionId = session.id;
    questionIndex = 0;
    draftAnswer = "";
    selectedRating = 0;
    timerSeconds = 0;
    navigate("practice");
    showToast("Practice session created. Your notes stay in this browser.");
  });
}

function onAnswerInput(event) {
  draftAnswer = event.target.value;
  const words = draftAnswer.trim() ? draftAnswer.trim().split(/\s+/).length : 0;
  document.querySelector("#word-count").textContent = `${words} words · saved as you go`;
  saveCurrentAnswer();
}

function saveCurrentAnswer() {
  const session = sessionById(activeSessionId);
  if (!session) return;
  if (!Array.isArray(session.answers)) session.answers = [];
  session.answers[questionIndex] = {
    ...(session.answers[questionIndex] || {}),
    text: draftAnswer,
    rating: selectedRating,
  };
  saveState();
}

function updateTimerDisplay() {
  const timer = document.querySelector("#timer");
  if (!timer) return;
  timer.firstChild.textContent = `${formatDuration(timerSeconds)} `;
  const paused = document.querySelector("#timer-state");
  if (paused) paused.hidden = Boolean(timerHandle);
  const button = document.querySelector("#timer-button");
  if (button) button.textContent = timerHandle ? "Pause timer" : "Start timer";
}

function startTimer() {
  if (timerHandle) return;
  timerHandle = setInterval(() => {
    timerSeconds += 1;
    updateTimerDisplay();
  }, 1000);
  updateTimerDisplay();
}

function stopTimer() {
  clearInterval(timerHandle);
  timerHandle = null;
}

function toggleTimer() {
  if (timerHandle) stopTimer();
  else startTimer();
  updateTimerDisplay();
}

function stopDictation() {
  if (recognition) {
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    recognition.stop();
    recognition = null;
  }
}

function startDictation() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showToast("Speech recognition is not available in this browser. You can type your answer instead.");
    return;
  }
  if (recognition) {
    stopDictation();
    showToast("Dictation stopped.");
    return;
  }
  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = navigator.language || "en-US";
  const startingText = draftAnswer;
  recognition.onresult = (event) => {
    const field = document.querySelector("#answer");
    if (!field) return;
    const text = Array.from(event.results).map((result) => result[0].transcript).join("");
    field.value = `${startingText}${startingText && !startingText.endsWith(" ") ? " " : ""}${text}`;
    draftAnswer = field.value;
    const words = draftAnswer.trim() ? draftAnswer.trim().split(/\s+/).length : 0;
    document.querySelector("#word-count").textContent = `${words} words · saved as you go`;
    saveCurrentAnswer();
  };
  recognition.onerror = (event) => {
    console.error("Browser speech recognition failed.", event.error);
    showToast(`Dictation stopped: ${event.error}. You can continue typing.`);
    stopDictation();
  };
  recognition.onend = () => { recognition = null; };
  recognition.start();
  showToast("Dictation is on. Your browser may process speech using its own speech service.");
}

function finishPractice() {
  saveCurrentAnswer();
  stopTimer();
  const session = sessionById(activeSessionId);
  if (session) {
    session.status = "Complete";
    session.durationSeconds = timerSeconds;
    session.finishedAt = new Date().toISOString();
    saveState();
  }
  activeSessionId = null;
  navigate("sessions");
  showToast("Practice saved. Take a moment to review what felt clear.");
}

function exportSession(session) {
  const lines = [
    "SANJEEVV KRISHNA MEETING LAB — SESSION NOTES",
    `Session: ${session.title || session.type}`,
    `Focus: ${session.role || "Not specified"}`,
    `Format: ${session.type}`,
    `Date: ${formatDate(session.createdAt)}`,
    "",
  ];
  (session.answers || []).forEach((answer, index) => {
    const question = getQuestions(session)[index] || `Question ${index + 1}`;
    lines.push(`${index + 1}. ${question}`, answer?.text || "(No answer saved)", `Reflection: ${answer?.rating ? `${answer.rating}/3` : "Not rated"}`, "");
  });
  if (session.durationSeconds) lines.push(`Practice time: ${formatDuration(session.durationSeconds)}`);
  const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${(session.title || "practice-session").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.txt`;
  link.click();
  URL.revokeObjectURL(link.href);
}

const RESOURCE_MAX_BYTES = 5 * 1024 * 1024;
const TEXT_EXTENSIONS = ["txt", "md", "csv", "json", "xml", "html", "htm", "log", "rtf", "yaml", "yml"];

function fileStore(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("practice-lab-files", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("files", mode);
      const request = run(tx.objectStore("files"));
      tx.oncomplete = () => { open.result.close(); resolve(request.result); };
      tx.onerror = () => reject(tx.error);
    };
  });
}

async function onResourceSelected(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  if (file.size > RESOURCE_MAX_BYTES) {
    showToast("That file is over 5 MB. Please choose a smaller file.");
    return;
  }
  const extension = file.name.split(".").pop().toLowerCase();
  const isText = file.type.startsWith("text/") || TEXT_EXTENSIONS.includes(extension);
  try {
    const entry = { name: file.name, size: file.size, mime: file.type, text: "", characters: 0 };
    if (isText) {
      entry.text = await file.text();
      entry.characters = entry.text.length;
    } else {
      entry.fileId = `f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await fileStore("readwrite", (store) => store.put(file, entry.fileId));
    }
    state.resources.push(entry);
    saveState();
    render();
    showToast("Reference added to this browser.");
  } catch (error) {
    console.error("Could not read the selected reference file.", error);
    showToast("The file could not be saved. Please try another file.");
  }
}

async function openStoredFile(resource) {
  try {
    const blob = await fileStore("readonly", (store) => store.get(resource.fileId));
    if (!blob) { showToast("The stored file was not found."); return; }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    if (/^(image\/|application\/pdf)/.test(blob.type)) link.target = "_blank"; else link.download = resource.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    console.error("Could not open the stored file.", error);
    showToast("The file could not be opened.");
  }
}

document.addEventListener("change", (event) => {
  const box = event.target.closest("[data-ctx]");
  if (!box) return;
  const index = Number(box.dataset.ctx);
  if (box.checked) selectedResources.add(index); else selectedResources.delete(index);
});

document.addEventListener("click", (event) => {
  const viewButton = event.target.closest("[data-view]");
  if (viewButton) {
    navigate(viewButton.dataset.view);
    return;
  }
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  if (action === "new-session") newSessionModal();
  else if (action === "close-modal") closeModal();
  else if (action === "about") {
    openModal(`<div class="eyebrow">About this workspace</div><h2 id="modal-title">A calmer way to prepare</h2><p class="modal-intro">SANJEEVV KRISHNA MEETING LAB is an independent, local-first mock interview and reflection tool.</p><ul class="about-list"><li>Sessions, notes, and your API key are stored in your browser.</li><li>Answers, documents you tick, job descriptions, and meeting transcripts are sent to your chosen AI provider only when you click an AI button.</li><li>Dictation, when enabled, uses your browser's speech recognition feature.</li><li>Use it to prepare and practice; follow the rules of your actual interview.</li></ul><div class="modal-actions"><button class="primary-button" data-action="close-modal">Got it</button></div>`);
  } else if (action === "get-feedback") requestFeedback();
  else if (action === "get-followup") requestFollowUp();
  else if (action === "summarize-session") summarizeSession(id);
  else if (action === "toggle-live") { if (liveActive) stopLive(); else startLive(); }
  else if (action === "toggle-capture") { if (captureActive) stopCapture(); else startCapture(); }
  else if (action === "suggest-now") suggestReply(null, true);
  else if (action === "quick-ask") quickAsk();
  else if (action === "live-notes") updateLiveNotes();
  else if (action === "save-live") saveLiveMeeting();
  else if (action === "clear-live") {
    liveLines = [];
    liveSuggestions = [];
    liveNotesText = "";
    liveLinesAtNotes = 0;
    render();
  }
  else if (action === "capture-meeting") captureMeeting();
  else if (action === "generate-meeting-notes") generateMeetingNotes();
  else if (action === "open-meeting") {
    const meeting = state.meetings[Number(button.dataset.index)];
    if (meeting) openModal(`<div class="eyebrow">Meeting notes · ${formatDate(meeting.createdAt)}</div><h2 id="modal-title">${escapeHTML(meeting.title)}</h2><pre class="resource-content">${escapeHTML(meeting.notes)}</pre><div class="modal-actions"><button class="primary-button" data-action="close-modal">Done</button></div>`);
  } else if (action === "remove-meeting") {
    state.meetings.splice(Number(button.dataset.index), 1);
    saveState();
    render();
    showToast("Meeting notes removed.");
  } else if (action === "clear-llm") {
    localStorage.removeItem(LLM_KEY);
    updateAIStatus();
    render();
    showToast("AI disconnected and key removed from this browser.");
  } else if (action === "toggle-timer") toggleTimer();
  else if (action === "dictate") startDictation();
  else if (action === "rate-answer") {
    selectedRating = Number(button.dataset.rating);
    saveCurrentAnswer();
    render();
  } else if (action === "next-question") {
    saveCurrentAnswer();
    if (questionIndex === getQuestions(sessionById(activeSessionId)).length - 1) {
      openModal(`<div class="eyebrow">A moment to reflect</div><h2 id="modal-title">Nice work showing up.</h2><p class="modal-intro">Your practice is saved locally. What is one idea you want to carry into your next conversation?</p><div class="field-group"><label for="final-reflection">A note for future you</label><textarea class="field" id="final-reflection" rows="4" placeholder="Write a quick takeaway…"></textarea></div><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Keep practicing</button><button class="primary-button" data-action="confirm-finish">Finish and save</button></div>`);
    } else {
      questionIndex += 1;
      draftAnswer = sessionById(activeSessionId)?.answers?.[questionIndex]?.text || "";
      selectedRating = sessionById(activeSessionId)?.answers?.[questionIndex]?.rating || 0;
      render();
    }
  } else if (action === "confirm-finish") {
    const session = sessionById(activeSessionId);
    const reflection = document.querySelector("#final-reflection");
    if (session && reflection) session.reflection = reflection.value.trim();
    closeModal();
    finishPractice();
  } else if (action === "previous-question") {
    saveCurrentAnswer();
    questionIndex = Math.max(0, questionIndex - 1);
    draftAnswer = sessionById(activeSessionId)?.answers?.[questionIndex]?.text || "";
    selectedRating = sessionById(activeSessionId)?.answers?.[questionIndex]?.rating || 0;
    render();
  } else if (action === "end-practice") {
    openModal(`<div class="eyebrow">Pause or wrap up</div><h2 id="modal-title">What would you like to do?</h2><p class="modal-intro">Your answers are saved as you go. You can leave this practice open or finish it now.</p><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Keep practicing</button><button class="primary-button" data-action="confirm-finish">Finish and save</button></div>`);
  } else if (action === "open-session") {
    const session = sessionById(id);
    if (session) {
      openModal(`<div class="eyebrow">${escapeHTML(session.type)}</div><h2 id="modal-title">${escapeHTML(session.title || session.role || "Practice recap")}</h2><p class="modal-intro">${escapeHTML(session.role || "Practice session")} · ${formatDate(session.createdAt)} · ${escapeHTML(session.status)}</p><div class="about-list">${(session.answers || []).map((answer, index) => `<p><strong>${index + 1}. ${escapeHTML(getQuestions(session)[index] || "Question")}</strong><br>${escapeHTML(answer?.text || "No answer saved.")}<br><span style="color:#78827d">Reflection: ${answer?.rating ? `${answer.rating}/3` : "Not rated"}</span></p>`).join("") || "<p>No answers saved yet.</p>"}${session.reflection ? `<p><strong>Takeaway</strong><br>${escapeHTML(session.reflection)}</p>` : ""}<div class="ai-feedback" id="ai-summary">${escapeHTML(session.summary || "")}</div></div><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Close</button><button class="secondary-button" data-action="summarize-session" data-id="${escapeHTML(session.id)}">AI summary</button><button class="primary-button" data-action="export-session" data-id="${escapeHTML(session.id)}">Export notes</button></div>`);
    }
  } else if (action === "resume-session") {
    const session = sessionById(id);
    if (session) {
      activeSessionId = session.id;
      const answers = Array.isArray(session.answers) ? session.answers : [];
      const unansweredIndex = answers.findIndex((answer) => !answer?.text);
      questionIndex = unansweredIndex < 0
        ? Math.min(answers.length, getQuestions(session).length - 1)
        : unansweredIndex;
      draftAnswer = answers[questionIndex]?.text || "";
      selectedRating = answers[questionIndex]?.rating || 0;
      timerSeconds = 0;
      navigate("practice");
      showToast("Practice resumed. Your saved answers are ready.");
    }
  } else if (action === "export-session") {
    const session = sessionById(id);
    if (session) exportSession(session);
  } else if (action === "view-resource") {
    const resource = state.resources[Number(button.dataset.index)];
    if (resource?.fileId) openStoredFile(resource);
    else if (resource) {
      openModal(`<div class="eyebrow">Reference note</div><h2 id="modal-title">${escapeHTML(resource.name)}</h2><p class="modal-intro">${resource.characters} characters · Stored in this browser</p><pre class="resource-content">${escapeHTML(resource.text)}</pre><div class="modal-actions"><button class="primary-button" data-action="close-modal">Done</button></div>`);
    }
  } else if (action === "delete-session") {
    const session = sessionById(id);
    if (session && window.confirm(`Delete "${session.title || session.type}" and its saved notes? This cannot be undone.`)) {
      state.sessions = state.sessions.filter((item) => item.id !== id);
      saveState();
      render();
      showToast("Session deleted.");
    }
  } else if (action === "remove-resource") {
    const [removed] = state.resources.splice(Number(button.dataset.index), 1);
    if (removed?.fileId) fileStore("readwrite", (store) => store.delete(removed.fileId)).catch(() => {});
    saveState();
    render();
    showToast("Reference removed.");
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !modalBackdrop.hidden) closeModal();
});

modalBackdrop.addEventListener("click", (event) => {
  if (event.target === modalBackdrop) closeModal();
});

window.addEventListener("beforeunload", () => {
  stopTimer();
  stopDictation();
});

updateSessionCount();
render();
updateAIStatus();
document.addEventListener('click', (e) => { if (e.target.closest('#overlay-mode-toggle')) { const on = document.getElementById('app-shell').classList.toggle('overlay-mode'); localStorage.setItem('practice-lab-overlay', on ? 'on' : 'off'); } });
if (localStorage.getItem('practice-lab-overlay') === 'on') document.getElementById('app-shell')?.classList.add('overlay-mode');
