// Extra features layered on app.js: meeting prep, coding help, career tools, floating panel,
// shortcuts, meeting detection, Whisper/Gemini transcription, language and backup tools.

const PREFS_KEY = "practice-lab-prefs-v1";
const languages = [
  ["", "Browser default"], ["en-US", "English (US)"], ["en-GB", "English (UK)"], ["en-IN", "English (India)"],
  ["hi-IN", "Hindi"], ["ta-IN", "Tamil"], ["te-IN", "Telugu"], ["bn-IN", "Bengali"], ["mr-IN", "Marathi"],
  ["es-ES", "Spanish"], ["fr-FR", "French"], ["de-DE", "German"], ["it-IT", "Italian"], ["pt-BR", "Portuguese (Brazil)"],
  ["nl-NL", "Dutch"], ["ru-RU", "Russian"], ["tr-TR", "Turkish"], ["id-ID", "Indonesian"], ["ar-SA", "Arabic"],
  ["ja-JP", "Japanese"], ["ko-KR", "Korean"], ["zh-CN", "Chinese (Mandarin)"],
];
const whisperModels = { groq: "whisper-large-v3-turbo", openai: "whisper-1" };
const keyNotes = {
  gemini: "Free tier. Sign in with Google, then choose Create API key.",
  groq: "Free tier. Sign up, open API Keys, then Create API Key.",
  openrouter: "Models ending in :free cost nothing. Create a key under Keys.",
  mistral: "Has a free tier that may need phone verification. Create a key under API keys.",
  cerebras: "Free tier. Sign up, then create a key in the console.",
  github: "Free with a GitHub account. Create a personal access token with the Models permission.",
  openai: "Paid. Add billing first, then create a key.",
};
const careerTasks = {
  resume: "Rewrite the resume's bullet points so they match this job. Keep every fact true; make them specific and results-focused.",
  cover: "Write a tailored cover letter (under 300 words) for this job, in the first person.",
  answer: "Write a strong answer to the application question or request given in the extra instructions.",
  summary: "Write a short professional summary (3-4 sentences) for a LinkedIn or resume header, tailored to this job.",
  review: "Review this resume against the job description: list strengths, gaps, missing keywords, and concrete edits.",
};
const codingTasks = {
  solve: "Solve the problem. Give the approach, working code in a fenced block, time and space complexity, and edge cases.",
  hint: "Give only a hint and a suggested approach. Do not write the full solution.",
  review: "Review the code: correctness bugs, edge cases, complexity, readability, and an improved version.",
  explain: "Explain what the code does step by step and its time and space complexity.",
  debug: "Find the cause of the error or wrong output and give the fix with a short explanation.",
};

function loadPrefs() {
  try {
    return { language: "", speakers: true, detect: true, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
  } catch (error) {
    return { language: "", speakers: true, detect: true };
  }
}
function savePrefs(patch) {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(), ...patch }));
}
function liveLanguage() { return loadPrefs().language; }
function languageName() { return languages.find(([code]) => code === liveLanguage())?.[1] || ""; }

Object.assign(labels, { prep: "Meeting prep", coding: "Coding help", career: "Resume & cover letter" });

// ---------- shared helpers ----------
function ctxListHTML() {
  return state.resources.length
    ? `<div class="ctx-list"><p style="margin:10px 0 4px">Use my documents:</p>${state.resources.map((r, i) => `<label class="ctx-item"><input type="checkbox" data-ctx="${i}" ${selectedResources.has(i) ? "checked" : ""}> ${escapeHTML(r.name)}</label>`).join("")}</div>`
    : `<p class="panel-subtitle" style="margin-top:10px">Add notes in the Reference library so answers can use them.</p>`;
}
function optionsHTML(map, selected) {
  return Object.entries(map).map(([value, label]) => `<option value="${value}" ${value === selected ? "selected" : ""}>${escapeHTML(typeof label === "string" ? label : value)}</option>`).join("");
}
function fieldValue(id) { return document.querySelector(`#${id}`)?.value.trim() || ""; }
function outputActions(id) {
  return `<div class="modal-actions"><button class="secondary-button" data-x="copy" data-target="${id}">Copy</button><button class="secondary-button" data-x="download" data-target="${id}">Download .txt</button></div>`;
}

// ---------- meeting prep ----------
function renderPrep() {
  const source = liveLines.length ? liveLines.join("\n") : (state.meetings[0]?.transcript || "");
  return `<div class="page-heading"><div><div class="eyebrow">Be ready before the meeting</div><h1>Meeting prep</h1><p class="subheading">Turn your project documents into a one-page briefing, likely questions with answers, and follow-up drafts.</p></div></div>
  <section class="panel settings-panel">
    <div class="form-grid">
      <div class="field-group"><label for="prep-topic">Project or topic</label><input class="field" id="prep-topic" maxlength="120" placeholder="e.g. Customer portal v2"></div>
      <div class="field-group"><label for="prep-audience">Audience</label><select class="select" id="prep-audience"><option>Executives</option><option>Engineering team</option><option>Client</option><option>Mixed stakeholders</option></select></div>
    </div>
    <div class="field-group"><label for="prep-notes">Extra notes (optional)</label><textarea class="answer-area" id="prep-notes" placeholder="Status, decisions, concerns you expect…"></textarea></div>
    ${ctxListHTML()}
    <div class="modal-actions"><button class="primary-button" data-x="prep-brief">Briefing pack</button><button class="primary-button" data-x="prep-qa">Likely questions &amp; answers</button><button class="secondary-button" data-x="prep-save">Save briefing to library</button></div>
    <div class="ai-feedback" id="prep-brief-out"></div>${outputActions("prep-brief-out")}
    <div class="ai-feedback" id="prep-qa-out"></div>${outputActions("prep-qa-out")}
  </section>
  <section class="panel settings-panel">
    <div class="panel-header"><div><h2>Follow-up after the meeting</h2><p class="panel-subtitle">Uses the live transcript or whatever you paste here</p></div></div>
    <div class="field-group"><label for="follow-type">Draft</label><select class="select" id="follow-type"><option value="actions">Action items with owners</option><option value="email">Stakeholder follow-up email</option><option value="status">Status update</option><option value="minutes">Meeting minutes</option></select></div>
    <div class="field-group"><label for="follow-source">Transcript or notes</label><textarea class="answer-area" id="follow-source" placeholder="Paste a transcript, or run the Live assistant first.">${escapeHTML(source)}</textarea></div>
    <div class="modal-actions"><button class="primary-button" data-x="follow-run">Draft follow-up</button></div>
    <div class="ai-feedback" id="follow-out"></div>${outputActions("follow-out")}
  </section>`;
}
function prepContext() {
  return `Project/topic: ${fieldValue("prep-topic") || "not specified"}\nAudience: ${fieldValue("prep-audience")}\nExtra notes: ${fieldValue("prep-notes") || "none"}${contextFromResources()}`;
}
async function runPrepBrief() {
  await askAI([
    { role: "system", content: "You prepare a product manager for a stakeholder meeting. Using only the provided documents and notes, write a one-page briefing: goal, key features and scope, development plan and milestones, current status, risks and dependencies, decisions needed, and open questions. Plain text with short headings. Never invent dates or numbers; mark gaps as [confirm]." },
    { role: "user", content: prepContext() },
  ], document.querySelector("#prep-brief-out"));
}
async function runPrepQA() {
  await askAI([
    { role: "system", content: "You prepare a product manager for tough stakeholder questions. Using only the provided documents and notes, list the 10 questions this audience is most likely to ask, each followed by a concise first-person answer. Where the documents do not cover it, write [confirm] and give a short honest holding answer. Plain text." },
    { role: "user", content: prepContext() },
  ], document.querySelector("#prep-qa-out"));
}
function savePrepBrief() {
  const text = document.querySelector("#prep-brief-out")?.textContent.replace(/\n\n— (Answered|Switched).*$/s, "").trim();
  if (!text || text === "Thinking…") { showToast("Generate a briefing first."); return; }
  state.resources.push({ name: `Briefing – ${fieldValue("prep-topic") || "project"}`, text, characters: text.length });
  saveState();
  showToast("Saved to the Reference library. Tick it on the Live assistant page to use it.");
}
async function runFollowUp() {
  const source = fieldValue("follow-source");
  if (!source) { showToast("Add a transcript or notes first."); return; }
  const instructions = {
    actions: "List every action item with an owner and due date if mentioned, plus open questions.",
    email: "Write a concise, professional follow-up email to stakeholders: thanks, key decisions, action items with owners, next steps.",
    status: "Write a short status update: progress, next steps, risks, and help needed.",
    minutes: "Write meeting minutes: attendees if named, topics, decisions, action items.",
  }[fieldValue("follow-type")];
  await askAI([
    { role: "system", content: `You draft meeting follow-ups from a transcript. ${instructions} Use only what the transcript says; mark unknowns as [confirm]. Plain text.` },
    { role: "user", content: `Transcript:\n${source.slice(-24000)}` },
  ], document.querySelector("#follow-out"));
}

// ---------- coding help ----------
let codeImage = null;
function renderCoding() {
  return `<div class="page-heading"><div><div class="eyebrow">Learn and practice</div><h1>Coding help</h1><p class="subheading">Paste a problem, your code, an error, or a screenshot. Screenshots need a vision-capable model such as Gemini or GPT-4o. Follow the rules of any assessment you are taking.</p></div></div>
  <section class="panel settings-panel">
    <div class="form-grid">
      <div class="field-group"><label for="code-task">What do you need?</label><select class="select" id="code-task">${optionsHTML({ solve: "Solve with explanation", hint: "Hint only", review: "Review my code", explain: "Explain this code", debug: "Debug an error" })}</select></div>
      <div class="field-group"><label for="code-lang">Language</label><select class="select" id="code-lang">${["Python", "JavaScript", "TypeScript", "Java", "C#", "C++", "Go", "SQL", "Other"].map((l) => `<option>${l}</option>`).join("")}</select></div>
    </div>
    <div class="field-group"><label for="code-problem">Problem, error or question</label><textarea class="answer-area" id="code-problem" placeholder="Paste text here. You can also paste a screenshot (Ctrl+V)."></textarea></div>
    <div class="field-group"><label for="code-mine">Your code (optional)</label><textarea class="answer-area" id="code-mine" spellcheck="false"></textarea></div>
    <div class="live-controls"><label class="secondary-button" style="cursor:pointer">Add screenshot<input type="file" id="code-image" accept="image/*" hidden></label><button class="secondary-button" data-x="code-capture">Capture a screen or window</button><button class="text-button" data-x="code-clear-image">Remove image</button></div>
    <img id="code-preview" alt="Screenshot preview" hidden style="max-width:100%;max-height:220px;margin-top:10px;border-radius:8px">
    <div class="modal-actions"><button class="primary-button" data-x="code-run">Get help</button></div>
    <div class="ai-feedback" id="code-out"></div>${outputActions("code-out")}
  </section>`;
}
function setCodeImage(url) {
  codeImage = url;
  const preview = document.querySelector("#code-preview");
  if (preview) { preview.hidden = !url; if (url) preview.src = url; }
}
async function toJpegDataUrl(source, width, height) {
  const scale = Math.min(1, 1400 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}
async function loadImageFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  const bitmap = await createImageBitmap(file);
  setCodeImage(await toJpegDataUrl(bitmap, bitmap.width, bitmap.height));
}
async function captureScreenshot() {
  if (!navigator.mediaDevices?.getDisplayMedia) { showToast("Screen capture needs Chrome or Edge."); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true }); } catch (error) { showToast("Sharing was cancelled."); return; }
  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  await video.play();
  await new Promise((resolve) => setTimeout(resolve, 300));
  setCodeImage(await toJpegDataUrl(video, video.videoWidth, video.videoHeight));
  stream.getTracks().forEach((track) => track.stop());
}
async function runCoding() {
  const problem = fieldValue("code-problem");
  const mine = document.querySelector("#code-mine")?.value.trim() || "";
  if (!problem && !mine && !codeImage) { showToast("Add a problem, code or screenshot first."); return; }
  const text = `Language: ${fieldValue("code-lang")}\n\nProblem / error / question:\n${problem || "(see screenshot)"}\n\nMy code:\n${mine || "(none)"}`;
  const content = codeImage ? [{ type: "text", text }, { type: "image_url", image_url: { url: codeImage } }] : text;
  await askAI([
    { role: "system", content: `You are a senior software engineer helping someone learn and practice. ${codingTasks[fieldValue("code-task")]} Be concise and use fenced code blocks.` },
    { role: "user", content },
  ], document.querySelector("#code-out"));
}

// ---------- resume and cover letter ----------
function renderCareer() {
  return `<div class="page-heading"><div><div class="eyebrow">Job applications</div><h1>Resume &amp; cover letter</h1><p class="subheading">Tailor your documents to a job. Tick your resume in the Reference library or paste it below. The AI only uses facts you provide.</p></div></div>
  <section class="panel settings-panel">
    <div class="field-group"><label for="career-task">What do you need?</label><select class="select" id="career-task">${optionsHTML({ resume: "Tailor resume bullets", cover: "Cover letter", answer: "Application question answer", summary: "Professional summary", review: "Resume review" })}</select></div>
    <div class="field-group"><label for="career-job">Job description</label><textarea class="answer-area" id="career-job" placeholder="Paste the job posting"></textarea></div>
    <div class="field-group"><label for="career-resume">Resume text (optional if ticked below)</label><textarea class="answer-area" id="career-resume"></textarea></div>
    <div class="field-group"><label for="career-extra">Extra instructions</label><input class="field" id="career-extra" placeholder="Tone, a specific question to answer, achievements to stress…"></div>
    ${ctxListHTML()}
    <div class="modal-actions"><button class="primary-button" data-x="career-run">Generate</button></div>
    <div class="ai-feedback" id="career-out"></div>${outputActions("career-out")}
  </section>`;
}
async function runCareer() {
  const resume = document.querySelector("#career-resume")?.value.trim() || "";
  if (!resume && !selectedResources.size) { showToast("Paste your resume or tick it in the library."); return; }
  await askAI([
    { role: "system", content: `You are a career coach. ${careerTasks[fieldValue("career-task")]} Use only facts found in the resume and documents provided. Never invent employers, titles, dates, degrees or numbers; write [add your detail] where something is missing. Plain text.` },
    { role: "user", content: `Job description:\n${fieldValue("career-job").slice(0, 8000) || "not provided"}\n\nResume:\n${resume.slice(0, 8000) || "(see documents)"}\n\nExtra instructions: ${fieldValue("career-extra") || "none"}${contextFromResources()}` },
  ], document.querySelector("#career-out"));
}

// ---------- transcription: Whisper-style endpoint or Gemini audio ----------
function readySlots(predicate) {
  const config = loadLLM();
  if (!config) return [];
  const now = Date.now();
  return config.slots.map((slot, index) => ({ slot, index })).filter(({ slot, index }) => predicate(slot) && (slotHealth.get(index)?.until ?? 0) <= now);
}
async function whisperTranscribe(data) {
  for (const { slot, index } of readySlots((s) => whisperModels[s.provider])) {
    const response = await fetch("api/transcribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: slot.apiKey, base_url: slot.baseUrl, model: whisperModels[slot.provider], audio_base64: data, language: liveLanguage().slice(0, 2) }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) { slotHealth.delete(index); return body.text || ""; }
    if ([401, 402, 403, 429].includes(response.status) || response.status >= 500) markSlotFailure(index, response.status);
  }
  return null;
}
async function geminiTranscribe(data) {
  const prefs = loadPrefs();
  const language = languageName() && liveLanguage() ? ` The spoken language is ${languageName()}.` : "";
  const speakerRule = prefs.speakers ? " Put each different speaker on its own line prefixed with 'Speaker 1:', 'Speaker 2:' and so on, reusing the same number for the same voice." : "";
  const prompt = `Transcribe this meeting audio verbatim.${language}${speakerRule} Reply with only the spoken words. If there is no clear speech, reply with exactly: [silence]`;
  for (const { slot, index } of readySlots((s) => s.provider === "gemini")) {
    const response = await fetch("api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: slot.apiKey, base_url: slot.baseUrl, model: slot.model, messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "input_audio", input_audio: { data, format: "wav" } }] }] }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok && body.text) { slotHealth.delete(index); return body.text; }
    if (response.status === 429 || response.status === 401 || response.status === 403) markSlotFailure(index, response.status);
  }
  return null;
}
async function transcribeChunk(samples, inputRate) {
  const status = document.querySelector("#live-status");
  try {
    const data = pcmToWavBase64(samples, inputRate);
    if (!data) return;
    let text = await whisperTranscribe(data);
    if (text === null) text = await geminiTranscribe(data);
    if (text === null) {
      if (status) status.textContent = "Meeting audio could not be transcribed. Add a Gemini, Groq or OpenAI key (or wait for a paused key to resume).";
      return;
    }
    for (const raw of text.split(/\n+/)) {
      const line = raw.trim();
      if (!line || /^\[?silence\]?\.?$/i.test(line)) continue;
      const match = line.match(/^(Speaker \d+):\s*(.+)$/i);
      if (match) addLiveLine(match[2], match[1]); else addLiveLine(line, "Meeting");
    }
    updateAIStatus();
  } catch (error) {
    console.error("Could not transcribe meeting audio.", error);
    if (status) status.textContent = `Could not transcribe meeting audio. ${error instanceof TypeError ? "Is the local server running?" : error.message}`;
  }
}

// ---------- settings: free key links, backup ----------
function keyLinksHTML() {
  const used = new Set((loadLLM()?.slots || []).map((s) => s.provider));
  const rows = Object.entries(providers).filter(([, p]) => p.keyUrl).map(([id, p]) => `<div class="key-row ${used.has(id) ? "key-row-used" : ""}"><div><strong>${escapeHTML(p.name)}</strong><span>${escapeHTML(keyNotes[id] || "")}</span></div><a class="secondary-button" href="${escapeHTML(p.keyUrl)}" target="_blank" rel="noopener noreferrer">Get a key ↗</a></div>`).join("");
  return `<section class="panel settings-panel"><div class="panel-header"><div><h2>Where to get an API key</h2><p class="panel-subtitle">Free tiers and rules change, so check each site. Providers you use are highlighted.</p></div></div>${rows}<p class="panel-subtitle" style="margin-top:10px">Meeting-audio transcription works with Gemini, Groq or OpenAI keys.</p></section>`;
}
function backupHTML() {
  return `<section class="panel settings-panel"><div class="panel-header"><div><h2>Backup &amp; move to another device</h2><p class="panel-subtitle">There are no accounts or cloud sync. Everything stays in this browser; export a file to keep or move it.</p></div></div>
    <label class="ctx-item"><input type="checkbox" id="backup-keys"> Include my API keys in the file (keep it private)</label>
    <div class="modal-actions"><button class="secondary-button" data-x="backup-export">Export backup</button><label class="secondary-button" style="cursor:pointer">Import backup<input type="file" id="backup-import" accept="application/json" hidden></label></div></section>`;
}
function exportBackup() {
  const payload = { app: "sanjeevv-krishna-meeting-lab", version: 1, state, prefs: loadPrefs() };
  if (document.querySelector("#backup-keys")?.checked) payload.llm = loadLLM();
  downloadText(`meeting-lab-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), "application/json");
}
async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== "sanjeevv-krishna-meeting-lab" || !data.state) throw new Error("not a backup file");
    state = {
      sessions: Array.isArray(data.state.sessions) ? data.state.sessions : [],
      resources: Array.isArray(data.state.resources) ? data.state.resources : [],
      meetings: Array.isArray(data.state.meetings) ? data.state.meetings : [],
    };
    saveState();
    if (data.prefs) savePrefs(data.prefs);
    if (data.llm?.slots?.length) { localStorage.setItem(LLM_KEY, JSON.stringify(data.llm)); updateAIStatus(); }
    selectedResources.clear();
    render();
    showToast("Backup imported.");
  } catch (error) {
    console.error("Could not import the backup.", error);
    showToast("That file is not a valid backup.");
  }
}
function downloadText(name, text, type = "text/plain") {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ---------- live page extras: language, speakers, detection, shortcuts ----------
function livePrefsHTML() {
  const prefs = loadPrefs();
  return `<section class="panel settings-panel"><div class="panel-header"><div><h2>Language, panel &amp; shortcuts</h2><p class="panel-subtitle">Applies to listening and meeting-audio transcription</p></div></div>
    <div class="form-grid"><div class="field-group"><label for="pref-language">Spoken language</label><select class="select" id="pref-language" data-pref="language">${languages.map(([code, name]) => `<option value="${code}" ${code === prefs.language ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}</select></div></div>
    <label class="ctx-item"><input type="checkbox" data-pref="speakers" ${prefs.speakers ? "checked" : ""}> Label different speakers in meeting audio (Gemini only; labels are approximate)</label>
    <label class="ctx-item"><input type="checkbox" data-pref="detect" ${prefs.detect ? "checked" : ""}> Tell me when a Zoom, Meet, Teams or Webex meeting window is open (Windows, checked locally)</label>
    <div class="modal-actions"><button class="secondary-button" data-x="toggle-panel">Floating panel</button></div>
    <p class="panel-subtitle">In this page: Alt+Shift+L listen, Alt+Shift+S suggest, Alt+Shift+M capture meeting audio, Alt+Shift+P panel. System-wide hotkeys (Ctrl+Alt+L/S/P/M) work when you start the app with <code>python desktop.py</code>.</p></section>`;
}

let panelWin = null;
function paintPanel() {
  if (!panelWin || panelWin.closed) { panelWin = null; return; }
  const list = panelWin.document.getElementById("p-list");
  if (!list) return;
  const latest = liveSuggestions.slice(0, 3);
  const key = JSON.stringify([latest, liveActive, captureActive, liveLines.slice(-2)]);
  if (panelWin.__key === key) return;
  panelWin.__key = key;
  list.textContent = "";
  panelWin.document.getElementById("p-state").textContent = liveActive || captureActive ? "● Listening" : "Not listening";
  const lastLines = liveLines.slice(-2);
  if (lastLines.length) {
    const heard = panelWin.document.createElement("div");
    heard.className = "heard";
    heard.textContent = lastLines.join("\n");
    list.append(heard);
  }
  if (!latest.length) {
    const empty = panelWin.document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Suggestions appear here.";
    list.append(empty);
  }
  for (const item of latest) {
    const card = panelWin.document.createElement("div");
    card.className = "card";
    const q = panelWin.document.createElement("div");
    q.className = "q";
    q.textContent = item.question;
    const a = panelWin.document.createElement("div");
    a.textContent = item.reply;
    card.append(q, a);
    list.append(card);
  }
}
async function openPanel() {
  if (panelWin && !panelWin.closed) { panelWin.close(); panelWin = null; return; }
  try {
    panelWin = window.documentPictureInPicture
      ? await documentPictureInPicture.requestWindow({ width: 380, height: 500 })
      : window.open("", "meeting-lab-panel", "popup=yes,width=380,height=500");
  } catch (error) {
    panelWin = null;
  }
  if (!panelWin) { showToast("Click the Floating panel button on the Live assistant page (browsers need a click to open it)."); return; }
  panelWin.document.title = "Meeting Lab panel";
  panelWin.document.body.innerHTML = `<style>body{font:14px system-ui,sans-serif;margin:0;padding:10px;background:#faf8f4;color:#222}#p-state{font-weight:600;margin-bottom:8px}.card{background:#fff;border:1px solid #ddd;border-radius:8px;padding:8px;margin-bottom:8px;white-space:pre-wrap}.q{font-weight:600;color:#555;margin-bottom:4px}.heard,.empty{color:#666;white-space:pre-wrap;margin-bottom:8px}.row{display:flex;gap:6px;margin-top:8px}input{flex:1;padding:6px}button{padding:6px 10px}</style><div id="p-state"></div><div id="p-list"></div><div class="row"><input id="p-q" placeholder="Quick ask"><button id="p-ask">Ask</button></div><div class="row"><button id="p-live">Listen</button><button id="p-suggest">Suggest</button></div>`;
  const doc = panelWin.document;
  doc.getElementById("p-ask").onclick = () => { const q = doc.getElementById("p-q").value.trim(); if (q) { doc.getElementById("p-q").value = ""; suggestReply(q, true); } };
  doc.getElementById("p-live").onclick = () => runCommand("toggle-live");
  doc.getElementById("p-suggest").onclick = () => suggestReply(null, true);
  paintPanel();
}
setInterval(paintPanel, 1000);

function runCommand(name) {
  if (name === "toggle-live") { if (liveActive) stopLive(); else startLive(); }
  else if (name === "suggest-now") suggestReply(null, true);
  else if (name === "toggle-capture") { if (captureActive) stopCapture(); else startCapture(); }
  else if (name === "toggle-panel") openPanel();
}
document.addEventListener("keydown", (event) => {
  if (!event.altKey || !event.shiftKey) return;
  const name = { KeyL: "toggle-live", KeyS: "suggest-now", KeyM: "toggle-capture", KeyP: "toggle-panel" }[event.code];
  if (name) { event.preventDefault(); runCommand(name); }
});
setInterval(async () => {
  try {
    const { commands = [] } = await (await fetch("api/commands")).json();
    commands.forEach(runCommand);
  } catch (error) { /* server unavailable */ }
}, 1500);

// ---------- meeting detection ----------
const dismissedMeetings = new Set();
function showMeetingBanner(meeting) {
  let banner = document.querySelector("#meeting-banner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "meeting-banner";
    banner.className = "detect-banner";
    document.body.append(banner);
  }
  banner.innerHTML = `<strong>${escapeHTML(meeting.platform)} meeting detected</strong><span>${escapeHTML(meeting.title)}</span><div><button class="primary-button" data-x="banner-listen">Start listening</button> <button class="secondary-button" data-x="banner-capture">Capture meeting audio</button> <button class="text-button" data-x="banner-dismiss">Dismiss</button></div>`;
  banner.dataset.key = `${meeting.platform}|${meeting.title}`;
  banner.hidden = false;
}
async function pollMeeting() {
  if (!loadPrefs().detect || liveActive || captureActive) return;
  try {
    const meeting = await (await fetch("api/meeting-status")).json();
    const banner = document.querySelector("#meeting-banner");
    if (!meeting.platform) { if (banner) banner.hidden = true; return; }
    if (!dismissedMeetings.has(meeting.platform)) showMeetingBanner(meeting);
  } catch (error) { /* ignore */ }
}
setInterval(pollMeeting, 6000);
function onCaptureShared(label) {
  const platform = /meet/i.test(label) ? "Google Meet" : /zoom/i.test(label) ? "Zoom" : /teams/i.test(label) ? "Microsoft Teams" : /webex/i.test(label) ? "Webex" : "";
  if (platform) showToast(`Capturing audio from a ${platform} window.`);
  document.querySelector("#meeting-banner")?.setAttribute("hidden", "");
}

// ---------- wiring ----------
const extraViews = { prep: renderPrep, coding: renderCoding, career: renderCareer };
const baseRender = render;
render = function renderWithExtras() {
  if (extraViews[activeView]) {
    app.innerHTML = extraViews[activeView]();
    updateSessionCount();
    return;
  }
  baseRender();
};
const baseRenderLive = renderLive;
renderLive = () => baseRenderLive() + livePrefsHTML();
const baseRenderSettings = renderSettings;
renderSettings = () => baseRenderSettings() + keyLinksHTML() + backupHTML();

document.addEventListener("change", (event) => {
  const pref = event.target.closest("[data-pref]");
  if (pref) savePrefs({ [pref.dataset.pref]: pref.type === "checkbox" ? pref.checked : pref.value });
  if (event.target.id === "code-image") loadImageFile(event.target.files[0]);
  if (event.target.id === "backup-import" && event.target.files[0]) importBackup(event.target.files[0]);
});
document.addEventListener("paste", (event) => {
  if (!["code-problem", "code-mine"].includes(event.target.id)) return;
  const file = [...(event.clipboardData?.files || [])].find((f) => f.type.startsWith("image/"));
  if (file) { event.preventDefault(); loadImageFile(file); }
});
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-x]");
  if (!button) return;
  const action = button.dataset.x;
  const target = button.dataset.target ? document.querySelector(`#${button.dataset.target}`) : null;
  const outputText = () => target?.textContent.replace(/\n\n— (Answered|Switched).*$/s, "").trim() || "";
  if (action === "prep-brief") runPrepBrief();
  else if (action === "prep-qa") runPrepQA();
  else if (action === "prep-save") savePrepBrief();
  else if (action === "follow-run") runFollowUp();
  else if (action === "code-run") runCoding();
  else if (action === "code-capture") captureScreenshot();
  else if (action === "code-clear-image") setCodeImage(null);
  else if (action === "career-run") runCareer();
  else if (action === "copy") { navigator.clipboard.writeText(outputText()).then(() => showToast("Copied.")); }
  else if (action === "download") { if (outputText()) downloadText("meeting-lab.txt", outputText()); else showToast("Nothing to download yet."); }
  else if (action === "backup-export") exportBackup();
  else if (action === "toggle-panel") openPanel();
  else if (action === "banner-listen") { dismissBanner(); startLive(); }
  else if (action === "banner-capture") { dismissBanner(); startCapture(); }
  else if (action === "banner-dismiss") dismissBanner(true);
});
function dismissBanner(remember = false) {
  const banner = document.querySelector("#meeting-banner");
  if (!banner) return;
  if (remember) dismissedMeetings.add(banner.dataset.key.split("|")[0]);
  banner.hidden = true;
}
