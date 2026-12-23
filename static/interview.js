// Voice interview mode for the practice room: the interviewer speaks each question,
// the browser listens to your spoken answer, and the AI can ask spoken follow-ups.
const IV_PREF_KEY = "practice-lab-voice-interview";
const IV_SILENCE_MS = 3200;
const IV_MAX_FOLLOWUPS = 1;

const iv = {
  phase: "idle", // idle | asking | listening | thinking | done
  token: 0,
  heard: "",
  interim: "",
  caption: "",
  followUps: 0,
  recognition: null,
  silenceTimer: null,
  answerParts: [],
  feedback: "",
};

function interviewVoiceOn() {
  return localStorage.getItem(IV_PREF_KEY) !== "off";
}

function ivSpeechSupported() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition) && "speechSynthesis" in window;
}

function renderInterview() {
  const session = sessionById(activeSessionId);
  const questions = getQuestions(session);
  questionIndex = Math.min(questionIndex, questions.length - 1);
  return `<div class="page-heading">
    <div><div class="eyebrow">${escapeHTML(session.type)} · voice interview</div><h1>${escapeHTML(session.title || session.role || "Mock interview")}</h1><p class="subheading">Listen to the interviewer, then answer out loud, just like the real thing. Use headphones to avoid echo.</p></div>
    <div class="practice-actions-right"><button class="secondary-button" data-iv="toggle-mode">⌨ Typed mode</button><button class="secondary-button" data-action="end-practice">Finish practice</button></div>
  </div>
  <section class="panel iv-stage">
    <div class="practice-topline"><span class="question-label" id="iv-qlabel"></span><span class="timer" id="timer">${formatDuration(timerSeconds)} <span class="recording-indicator" id="timer-state" hidden>Paused</span></span></div>
    <div class="progress-track"><span id="iv-progress" style="width:0%"></span></div>
    <div class="iv-orb-wrap"><div class="iv-orb" id="iv-orb" data-phase="idle"><span>🎙</span></div></div>
    <div class="iv-status" id="iv-status"></div>
    <h2 class="question-text iv-caption" id="iv-caption"></h2>
    <div class="iv-live" id="iv-live"></div>
    <div class="iv-controls" id="iv-controls"></div>
    <div class="ai-feedback" id="iv-feedback" ${iv.feedback ? "" : "hidden"}>${escapeHTML(iv.feedback)}</div>
  </section>`;
}

function ivWords(text) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function ivSetPhase(phase) {
  iv.phase = phase;
  ivUpdate();
}

function ivUpdate() {
  const orb = document.querySelector("#iv-orb");
  if (!orb) return;
  const session = sessionById(activeSessionId);
  const questions = getQuestions(session);
  const status = {
    idle: "Ready when you are.",
    asking: "The interviewer is speaking…",
    listening: "Your turn. Speak your answer. I'll move on after a short pause.",
    thinking: "The interviewer is thinking…",
    done: "Interview complete.",
  }[iv.phase];
  orb.dataset.phase = iv.phase;
  document.querySelector("#iv-status").textContent = status;
  document.querySelector("#iv-qlabel").textContent = `Question ${questionIndex + 1} of ${questions.length}`;
  document.querySelector("#iv-progress").style.width = `${Math.round(((questionIndex + (iv.phase === "done" ? 1 : 0)) / questions.length) * 100)}%`;
  document.querySelector("#iv-caption").textContent = iv.phase === "idle" ? "" : iv.caption;
  const live = document.querySelector("#iv-live");
  live.textContent = iv.phase === "listening" ? `${iv.heard} ${iv.interim}`.trim() || "…" : "";
  const controls = document.querySelector("#iv-controls");
  const button = (iva, label, cls = "secondary-button") => `<button class="${cls}" data-iv="${iva}">${label}</button>`;
  const html = {
    idle: button("start", "Start interview →", "primary-button"),
    asking: button("repeat", "Repeat question") + button("skip", "Skip question"),
    listening: button("submit", "I'm done answering →", "primary-button") + button("repeat", "Repeat question") + button("skip", "Skip question"),
    thinking: "",
    done: button("finish", "Finish and save", "primary-button") + button("restart", "Run it again"),
  }[iv.phase];
  if (controls.dataset.phase !== iv.phase) {
    controls.innerHTML = html;
    controls.dataset.phase = iv.phase;
  }
}

function ivSpeak(text) {
  return new Promise((resolve) => {
    const token = iv.token;
    iv.caption = text;
    ivUpdate();
    if (!("speechSynthesis" in window)) { resolve(); return; }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const lang = (navigator.language || "en-US").toLowerCase();
    utterance.voice = voices.find((v) => v.lang.toLowerCase() === lang && /natural|online|google|samantha|aria|jenny/i.test(v.name))
      || voices.find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2)))
      || null;
    utterance.rate = 0.98;
    let finished = false;
    const done = () => { if (!finished) { finished = true; clearInterval(guard); resolve(token === iv.token); } };
    utterance.onend = done;
    utterance.onerror = done;
    // Some browsers never fire onend for long text, so poll as a safety net.
    const guard = setInterval(() => { if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) done(); }, 700);
    window.speechSynthesis.speak(utterance);
  });
}

function ivStopListening() {
  clearTimeout(iv.silenceTimer);
  iv.silenceTimer = null;
  if (iv.recognition) {
    const rec = iv.recognition;
    iv.recognition = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try { rec.abort(); } catch (error) { console.error("Could not stop listening.", error); }
  }
}

function ivListen() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const token = iv.token;
  iv.heard = "";
  iv.interim = "";
  ivSetPhase("listening");
  const start = () => {
    if (token !== iv.token || iv.phase !== "listening") return;
    const rec = new Recognition();
    iv.recognition = rec;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || "en-US";
    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) iv.heard = `${iv.heard} ${piece.trim()}`.trim();
        else interim += piece;
      }
      iv.interim = interim;
      ivUpdate();
      clearTimeout(iv.silenceTimer);
      iv.silenceTimer = setTimeout(() => ivSubmitAnswer(), IV_SILENCE_MS);
    };
    rec.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        showToast("Microphone access was blocked. Allow the microphone, or switch to typed mode.");
        stopInterview();
        ivSetPhase("idle");
        return;
      }
      showToast(`Listening problem: ${event.error}. Use the buttons or switch to typed mode.`);
    };
    // Browsers end recognition after a quiet spell; keep listening until the answer is submitted.
    rec.onend = () => {
      if (iv.recognition === rec) { iv.recognition = null; setTimeout(start, 250); }
    };
    try { rec.start(); } catch (error) { console.error("Could not start listening.", error); }
  };
  start();
}

function ivSaveAnswer() {
  const session = sessionById(activeSessionId);
  if (!session) return;
  const text = iv.answerParts.join("\n\n");
  if (!Array.isArray(session.answers)) session.answers = [];
  session.answers[questionIndex] = { ...(session.answers[questionIndex] || {}), text };
  draftAnswer = text;
  saveState();
}

async function ivFollowUp(question, answer) {
  const config = loadLLM();
  if (!config || iv.followUps >= IV_MAX_FOLLOWUPS || ivWords(answer) < 12) return null;
  const session = sessionById(activeSessionId);
  try {
    const result = await chatWithFailover(config, [
      { role: "system", content: "You are a realistic, friendly interviewer in a live spoken mock interview. If the candidate's answer left something worth probing, reply with exactly one short follow-up question (under 25 words), spoken style, no preamble. If the answer was complete, reply with only the word NEXT." },
      { role: "user", content: `Role: ${session?.role || "general"}\nQuestion: ${question}\nCandidate's spoken answer: ${answer}` },
    ]);
    const text = result.text.trim();
    return /^next\b/i.test(text) ? null : text.replace(/^["']|["']$/g, "");
  } catch (error) {
    console.error("Follow-up request failed.", error);
    return null;
  }
}

async function ivSubmitAnswer() {
  if (iv.phase !== "listening") return;
  const token = iv.token;
  const answer = `${iv.heard} ${iv.interim}`.trim();
  ivStopListening();
  if (!answer) {
    await ivSpeak("I didn't catch anything. Take your time, and answer whenever you're ready.");
    if (token === iv.token) ivListen();
    return;
  }
  const questions = getQuestions(sessionById(activeSessionId));
  const asked = iv.caption;
  iv.answerParts.push(iv.followUps ? `Follow-up: ${asked}\n${answer}` : answer);
  ivSaveAnswer();
  ivSetPhase("thinking");
  const followUp = await ivFollowUp(questions[questionIndex], iv.answerParts.join(" "));
  if (token !== iv.token) return;
  if (followUp) {
    iv.followUps += 1;
    ivSetPhase("asking");
    if (await ivSpeak(followUp)) ivListen();
    return;
  }
  ivNextQuestion();
}

async function ivNextQuestion() {
  const token = iv.token;
  const questions = getQuestions(sessionById(activeSessionId));
  if (questionIndex >= questions.length - 1) { ivFinish(); return; }
  questionIndex += 1;
  ivAsk(await ivBridge(token));
}

async function ivBridge(token) {
  ivSetPhase("asking");
  const lines = ["Thank you. Let's move on.", "Good, thanks for that.", "Okay, got it. Next question.", "Alright. Here's another one."];
  await ivSpeak(lines[questionIndex % lines.length]);
  return token === iv.token;
}

async function ivAsk(proceed = true) {
  if (!proceed) return;
  const token = iv.token;
  const questions = getQuestions(sessionById(activeSessionId));
  iv.followUps = 0;
  iv.answerParts = [];
  draftAnswer = sessionById(activeSessionId)?.answers?.[questionIndex]?.text || "";
  ivSetPhase("asking");
  if (await ivSpeak(questions[questionIndex]) && token === iv.token) ivListen();
}

async function ivFinish() {
  const token = iv.token;
  ivSetPhase("thinking");
  await ivSpeak("That's all my questions. Thank you for your time. Let me put together some feedback.");
  if (token !== iv.token) return;
  ivSetPhase("done");
  const config = loadLLM();
  const feedback = document.querySelector("#iv-feedback");
  if (!config) { iv.feedback = "Connect an AI provider in AI settings to get spoken feedback on your interview."; }
  else {
    feedback.hidden = false;
    feedback.textContent = "Preparing feedback…";
    const session = sessionById(activeSessionId);
    const qa = getQuestions(session).map((q, i) => `Q${i + 1}: ${q}\nA: ${session.answers?.[i]?.text || "(no answer)"}`).join("\n\n");
    try {
      const result = await chatWithFailover(config, [
        { role: "system", content: "You are an interview coach. Based on this spoken mock interview, give: an overall impression, the 3 strongest moments, the 3 most important improvements, and one tip for next time. Plain text, under 220 words. Answers are speech transcripts, so ignore punctuation and filler." },
        { role: "user", content: `Role: ${session?.role || "general"}\n\n${qa}` },
      ]);
      iv.feedback = result.text;
    } catch (error) {
      console.error("Interview feedback failed.", error);
      iv.feedback = "Could not generate feedback right now, but your answers are saved.";
    }
  }
  if (token !== iv.token) return;
  feedback.hidden = false;
  feedback.textContent = iv.feedback;
}

function stopInterview() {
  iv.token += 1;
  ivStopListening();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (iv.phase !== "idle" && iv.phase !== "done") iv.phase = "idle";
}

function ivReset() {
  stopInterview();
  iv.phase = "idle";
  iv.caption = "";
  iv.heard = "";
  iv.interim = "";
  iv.feedback = "";
  iv.followUps = 0;
  iv.answerParts = [];
}

function ivStart() {
  if (!ivSpeechSupported()) {
    showToast("Voice interviews need speech recognition and speech output. Use Chrome or Edge, or switch to typed mode.");
    return;
  }
  const session = sessionById(activeSessionId);
  if (!session) return;
  ivReset();
  iv.feedback = "";
  const feedback = document.querySelector("#iv-feedback");
  if (feedback) feedback.hidden = true;
  const role = session.role ? ` for the ${session.role} role` : "";
  stopTimer();
  startTimer();
  (async () => {
    const token = iv.token;
    ivSetPhase("asking");
    await ivSpeak(`Hello, and thanks for joining. I'll be your interviewer today${role}. Let's get started.`);
    if (token === iv.token) ivAsk();
  })();
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-iv]");
  if (!button) return;
  const action = button.dataset.iv;
  if (action === "toggle-mode") {
    ivReset();
    stopTimer();
    localStorage.setItem(IV_PREF_KEY, interviewVoiceOn() ? "off" : "on");
    render();
  } else if (action === "start" || action === "restart") {
    if (action === "restart") {
      const session = sessionById(activeSessionId);
      if (session) session.answers = [];
      questionIndex = 0;
      timerSeconds = 0;
      render();
    }
    ivStart();
  } else if (action === "repeat") {
    const token = iv.token;
    const wasListening = iv.phase === "listening";
    ivStopListening();
    ivSetPhase("asking");
    const questions = getQuestions(sessionById(activeSessionId));
    ivSpeak(iv.followUps ? iv.caption : questions[questionIndex]).then((ok) => {
      if (ok && token === iv.token && (wasListening || iv.phase === "asking")) ivListen();
    });
  } else if (action === "submit") {
    ivSubmitAnswer();
  } else if (action === "skip") {
    stopInterview();
    const session = sessionById(activeSessionId);
    if (session && !iv.answerParts.length) {
      if (!Array.isArray(session.answers)) session.answers = [];
      session.answers[questionIndex] = { ...(session.answers[questionIndex] || {}), text: session.answers[questionIndex]?.text || "" };
      saveState();
    }
    iv.phase = "thinking";
    ivNextQuestion();
  } else if (action === "finish") {
    finishPractice();
  }
});

if ("speechSynthesis" in window) window.speechSynthesis.getVoices();
