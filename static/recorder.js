// Screen + audio recorder for online meetings (Zoom, Google Meet, Teams, Webex...).
// Uses the browser's own screen-share picker; recordings stay on this device until you download them.
Object.assign(labels, { recorder: "Meeting recorder" });

const rec = {
  recorder: null, display: null, mic: null, mixed: null, audioCtx: null,
  chunks: [], startedAt: 0, elapsed: 0, paused: false, timer: null, mime: "",
  items: [], // { id, name, url, size, seconds, type }
  audioOutputDevices: [],
  deviceChangeListener: null,
  // Audio meters
  screenAnalyser: null, micAnalyser: null,
  screenGain: null, micGain: null,
  meterAnimation: null,
  screenMuted: false, micMuted: false,
  // Test mode
  testScreenActive: false, testMicActive: false,
  testScreenStream: null, testMicStream: null,
};

function recMimeType() {
  const wanted = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4",
    "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  return wanted.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || "";
}

// Browser-made WebM files have no duration, so players show no seekable timeline. This writes the duration
// into the header (only used when the browser cannot record MP4).
function recVint(bytes, pos, keepMarker) {
  const first = bytes[pos];
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  let unknown = (first & (0xff >> length)) === (0xff >> length);
  for (let i = 1; i < length; i++) { value = value * 256 + bytes[pos + i]; if (bytes[pos + i] !== 0xff) unknown = false; }
  return { length, value, unknown };
}

async function recFixWebmDuration(blob, seconds) {
  try {
    const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
    let pos = 0;
    const ebml = recVint(head, pos, true);
    if (!ebml || ebml.value !== 0x1a45dfa3) return blob;
    const ebmlSize = recVint(head, pos + ebml.length, false);
    pos += ebml.length + ebmlSize.length + ebmlSize.value;
    const seg = recVint(head, pos, true);
    if (!seg || seg.value !== 0x18538067) return blob;
    const segSize = recVint(head, pos + seg.length, false);
    pos += seg.length + segSize.length;
    while (pos < head.length - 8) {
      const id = recVint(head, pos, true);
      const size = recVint(head, pos + id.length, false);
      if (!id || !size) return blob;
      if (id.value === 0x1549a966) {
        const start = pos + id.length + size.length;
        const end = start + size.value;
        if (end > head.length) return blob;
        const duration = new Uint8Array(11);
        duration.set([0x44, 0x89, 0x88]);
        new DataView(duration.buffer).setFloat64(3, seconds * 1000, false);
        const newSize = size.value + duration.length;
        const sizeBytes = new Uint8Array(size.length);
        let rest = newSize;
        for (let i = size.length - 1; i >= 0; i--) { sizeBytes[i] = rest % 256; rest = Math.floor(rest / 256); }
        sizeBytes[0] |= 0x80 >> (size.length - 1);
        return new Blob([head.slice(0, pos + id.length), sizeBytes, head.slice(start, end), duration, blob.slice(end)], { type: blob.type });
      }
      if (id.value === 0x1f43b675 || size.unknown) return blob;
      pos += id.length + size.length + size.value;
    }
  } catch (error) { /* keep the original recording */ }
  return blob;
}

function recFormat(seconds) {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function recFormatSize(bytes) {
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function recActive() { return !!rec.recorder && rec.recorder.state !== "inactive"; }

function renderRecorder() {
  const active = recActive();
  const supported = !!(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder);
  const list = rec.items.map((item) => `<div class="resource-row" data-rec-id="${item.id}">
      <span class="file-icon">●</span><span class="resource-name">${escapeHTML(item.name)}</span>
      <span class="resource-meta">${recFormat(item.seconds)} · ${recFormatSize(item.size)}</span>
      <button class="mini-button" data-rec="play" data-id="${item.id}">Play</button>
      <button class="mini-button" data-rec="download" data-id="${item.id}">Download</button>
      <button class="mini-button" data-rec="delete" data-id="${item.id}">Remove</button></div>`).join("");
  return `<div class="page-heading"><div><div class="eyebrow">Meeting recorder</div><h1>Record a meeting, video and audio.</h1><p class="subheading">Works with Zoom, Google Meet, Microsoft Teams, Webex or any window, tab or screen you choose to share.</p></div></div>
  <section class="panel settings-panel">
    ${supported ? "" : `<p class="field-hint">Screen recording needs Chrome or Edge on a desktop computer.</p>`}
    <p class="field-hint">Your browser always shows its own share picker. Pick the meeting tab or window, or Entire screen, and tick <strong>Share audio</strong> so the other people's voices are recorded.</p>
    <label class="ctx-item"><input type="checkbox" id="rec-consent" ${active ? "checked disabled" : "checked"}> Everyone in the meeting knows it is being recorded.</label>
    <label class="ctx-item"><input type="checkbox" id="rec-mic" ${rec.mic || !active ? "checked" : "checked"} ${active ? "disabled" : ""}> Also record my microphone (so my voice is included)</label>
    <div id="rec-audio-status" class="field-hint" ${active ? "" : "hidden"}></div>
    <div class="audio-meters" id="rec-audio-meters">
      <div class="meter-row">
        <div class="meter-label">
          <span>🔊 Meeting Audio (Screen Share)</span>
          <label class="mute-toggle"><input type="checkbox" id="rec-mute-screen" ${rec.screenMuted ? "checked" : ""} ${(!rec.testScreenActive && !recActive()) ? "disabled" : ""}> Mute</label>
        </div>
        <div class="meter-bar"><div class="meter-fill" id="rec-meter-screen"></div></div>
        <span class="meter-db" id="rec-meter-screen-db">-∞ dB</span>
      </div>
      <div class="meter-row">
        <div class="meter-label">
          <span>🎤 Microphone</span>
          <label class="mute-toggle"><input type="checkbox" id="rec-mute-mic" ${rec.micMuted ? "checked" : ""} ${(!rec.testMicActive && !recActive()) ? "disabled" : ""}> Mute</label>
        </div>
        <div class="meter-bar"><div class="meter-fill" id="rec-meter-mic"></div></div>
        <span class="meter-db" id="rec-meter-mic-db">-∞ dB</span>
      </div>
    </div>
    <div class="audio-test-controls" style="margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;">
      <button class="secondary-button" data-rec="test-screen" ${active || rec.testScreenActive ? "hidden" : ""}>🔊 Test Meeting Audio</button>
      <button class="secondary-button" data-rec="stop-test-screen" ${!rec.testScreenActive ? "hidden" : ""}>⏹ Stop Test</button>
      <button class="secondary-button" data-rec="test-mic" ${active || rec.testMicActive ? "hidden" : ""}>🎤 Test Microphone</button>
      <button class="secondary-button" data-rec="stop-test-mic" ${!rec.testMicActive ? "hidden" : ""}>⏹ Stop Test</button>
    </div>
    <div class="modal-actions" style="justify-content:flex-start">
      <button class="primary-button" data-rec="start" ${active ? "hidden" : ""}>● Start recording</button>
      <button class="secondary-button" data-rec="pause" ${active ? "" : "hidden"}>${rec.paused ? "Resume" : "Pause"}</button>
      <button class="secondary-button" data-rec="switch" ${active ? "" : "hidden"}>⇄ Change screen</button>
      <button class="primary-button" data-rec="stop" ${active ? "" : "hidden"}>■ Stop &amp; save</button>
      <span class="timer" id="rec-timer">${recFormat(rec.elapsed)}</span>
      <span class="recording-indicator" id="rec-status" ${active && !rec.paused ? "" : "hidden"}>● Recording</span>
    </div>
    <p class="field-hint" ${active ? "" : "hidden"}>Recording: <strong id="rec-source">${escapeHTML(rec.sourceLabel || "")}</strong>. Use <em>Change screen</em> to switch to another monitor, window or tab without stopping.</p>
    <video id="rec-live" class="rec-video" muted autoplay playsinline ${active ? "" : "hidden"}></video>
  </section>
  <section class="panel settings-panel"><div class="panel-header"><div><h2>Recordings</h2><p class="panel-subtitle">Kept only until you close or reload this page. Download to keep them.</p></div></div>
    <video id="rec-player" class="rec-video" controls hidden></video>
    <div class="session-list" id="rec-list">${list || `<div class="empty-state"><strong>No recordings yet.</strong>Start a recording and stop it to save the file here.</div>`}</div>
  </section>`;
}

function recAfterRender() {
  const live = document.querySelector("#rec-live");
  if (live && rec.canvas) live.srcObject = rec.canvas.captureStream(15);
  recUpdateAudioStatus();
}

function recUpdateAudioStatus() {
  const el = document.querySelector("#rec-audio-status");
  if (!el) return;
  const wantMic = !!document.querySelector("#rec-mic")?.checked;
  if (wantMic) {
    el.textContent = "🎤 Recording video screen with your microphone audio included";
    el.style.color = "#2e7d32";
  } else {
    el.textContent = "🔇 Recording video screen with meeting audio only (your microphone is muted)";
    el.style.color = "#c62828";
  }
}

// Audio test functions
async function recTestScreenAudio() {
  if (rec.testScreenActive || recActive()) return;
  try {
    rec.testScreenStream = await navigator.mediaDevices.getDisplayMedia({
      video: false, audio: true,
      monitorTypeSurfaces: "include", surfaceSwitching: "include", selfBrowserSurface: "exclude", systemAudio: "include",
    });
    rec.audioCtx = rec.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (rec.audioCtx.state === "suspended") await rec.audioCtx.resume();
    
    // Clean up previous
    if (rec.screenAnalyser) { rec.screenAnalyser.disconnect(); rec.screenAnalyser = null; }
    if (rec.screenGain) { rec.screenGain.disconnect(); rec.screenGain = null; }
    
    rec.screenAnalyser = rec.audioCtx.createAnalyser();
    rec.screenAnalyser.fftSize = 256;
    rec.screenAnalyser.smoothingTimeConstant = 0.8;
    rec.screenGain = rec.audioCtx.createGain();
    rec.screenGain.gain.value = rec.screenMuted ? 0 : 1;
    
    const source = rec.audioCtx.createMediaStreamSource(rec.testScreenStream);
    source.connect(rec.screenGain).connect(rec.screenAnalyser);
    
    rec.testScreenActive = true;
    recStartMeters();
    recUpdateTestButtons();
    showToast("Meeting audio test started. Speak in the meeting or play audio to test.");
  } catch (error) {
    showToast("Screen audio test cancelled or failed.");
    recCleanupTestScreen();
  }
}

function recCleanupTestScreen() {
  rec.testScreenActive = false;
  rec.testScreenStream?.getTracks().forEach(t => t.stop());
  rec.testScreenStream = null;
  if (rec.screenAnalyser) { rec.screenAnalyser.disconnect(); rec.screenAnalyser = null; }
  if (rec.screenGain) { rec.screenGain.disconnect(); rec.screenGain = null; }
  if (!rec.testMicActive) recStopMeters();
  recUpdateTestButtons();
}

async function recTestMicAudio() {
  if (rec.testMicActive || recActive()) return;
  try {
    rec.testMicStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    rec.audioCtx = rec.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (rec.audioCtx.state === "suspended") await rec.audioCtx.resume();
    
    // Clean up previous
    if (rec.micAnalyser) { rec.micAnalyser.disconnect(); rec.micAnalyser = null; }
    if (rec.micGain) { rec.micGain.disconnect(); rec.micGain = null; }
    
    rec.micAnalyser = rec.audioCtx.createAnalyser();
    rec.micAnalyser.fftSize = 256;
    rec.micAnalyser.smoothingTimeConstant = 0.8;
    rec.micGain = rec.audioCtx.createGain();
    rec.micGain.gain.value = rec.micMuted ? 0 : 1;
    
    const source = rec.audioCtx.createMediaStreamSource(rec.testMicStream);
    source.connect(rec.micGain).connect(rec.micAnalyser);
    
    rec.testMicActive = true;
    recStartMeters();
    recUpdateTestButtons();
    showToast("Microphone test started. Speak to test your microphone.");
  } catch (error) {
    showToast("Microphone test failed. Check permissions.");
    recCleanupTestMic();
  }
}

function recCleanupTestMic() {
  rec.testMicActive = false;
  rec.testMicStream?.getTracks().forEach(t => t.stop());
  rec.testMicStream = null;
  if (rec.micAnalyser) { rec.micAnalyser.disconnect(); rec.micAnalyser = null; }
  if (rec.micGain) { rec.micGain.disconnect(); rec.micGain = null; }
  if (!rec.testScreenActive) recStopMeters();
  recUpdateTestButtons();
}

function recUpdateTestButtons() {
  const testScreenBtn = document.querySelector("[data-rec='test-screen']");
  const stopTestScreenBtn = document.querySelector("[data-rec='stop-test-screen']");
  const testMicBtn = document.querySelector("[data-rec='test-mic']");
  const stopTestMicBtn = document.querySelector("[data-rec='stop-test-mic']");
  const muteScreen = document.querySelector("#rec-mute-screen");
  const muteMic = document.querySelector("#rec-mute-mic");
  
  if (testScreenBtn) testScreenBtn.hidden = rec.testScreenActive || recActive();
  if (stopTestScreenBtn) stopTestScreenBtn.hidden = !rec.testScreenActive;
  if (testMicBtn) testMicBtn.hidden = rec.testMicActive || recActive();
  if (stopTestMicBtn) stopTestMicBtn.hidden = !rec.testMicActive;
  if (muteScreen) muteScreen.disabled = !rec.testScreenActive && !recActive();
  if (muteMic) muteMic.disabled = !rec.testMicActive && !recActive();
}

function recStopMeters() {
  if (rec.meterAnimation) {
    cancelAnimationFrame(rec.meterAnimation);
    rec.meterAnimation = null;
  }
  // Reset meter displays
  const screenFill = document.querySelector("#rec-meter-screen");
  const micFill = document.querySelector("#rec-meter-mic");
  const screenDb = document.querySelector("#rec-meter-screen-db");
  const micDb = document.querySelector("#rec-meter-mic-db");
  if (screenFill) screenFill.style.width = "0%";
  if (micFill) micFill.style.width = "0%";
  if (screenDb) screenDb.textContent = "-∞ dB";
  if (micDb) micDb.textContent = "-∞ dB";
  // Remove clipping class
  if (screenFill) screenFill.classList.remove("clipping");
  if (micFill) micFill.classList.remove("clipping");
}

function recTick() {
  if (!rec.paused && rec.startedAt) rec.elapsed = (Date.now() - rec.startedAt) / 1000;
  const el = document.querySelector("#rec-timer");
  if (el) el.textContent = recFormat(rec.elapsed);
}

async function recStart() {
  if (!document.querySelector("#rec-consent")?.checked) { showToast("Confirm that everyone in the meeting knows it is being recorded."); return; }
  if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder) { showToast("Screen recording needs Chrome or Edge on desktop."); return; }
  
  // Stop any active tests before starting recording
  recCleanupTestScreen();
  recCleanupTestMic();
  
  const wantMic = !!document.querySelector("#rec-mic")?.checked;
  try { rec.display = await recPickScreen(); } catch (error) { showToast("Sharing was cancelled."); return; }
  
  // Capture microphone separately if checkbox is checked
  rec.mic = null;
  if (wantMic) {
    try { 
      rec.mic = await navigator.mediaDevices.getUserMedia({ 
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } 
      }); 
    } catch (error) { showToast("Microphone not available, recording without it."); }
  }
  
  // Video goes through a canvas and audio through one mixer, so the screen can be swapped mid-recording.
  rec.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  rec.dest = rec.audioCtx.createMediaStreamDestination();
  rec.video = document.createElement("video");
  rec.video.muted = true;
  rec.video.playsInline = true;
  rec.canvas = document.createElement("canvas");
  rec.canvas.width = 1280;
  rec.canvas.height = 720;
  await recAttachScreen(rec.display, true);
  recStartDrawing();
  rec.mixed = new MediaStream([...rec.canvas.captureStream(30).getVideoTracks(), ...rec.dest.stream.getAudioTracks()]);
  rec.mime = recMimeType();
  try { rec.recorder = new MediaRecorder(rec.mixed, rec.mime ? { mimeType: rec.mime } : undefined); }
  catch (error) { showToast("Could not start the recorder in this browser."); recCleanup(); return; }
  rec.chunks = [];
  rec.paused = false;
  rec.recorder.ondataavailable = (event) => { if (event.data?.size) rec.chunks.push(event.data); };
  rec.recorder.onstop = recFinish;
  rec.recorder.start(1000);
  rec.startedAt = Date.now();
  rec.elapsed = 0;
  clearInterval(rec.timer);
  rec.timer = setInterval(recTick, 500);
  recStartDeviceListener();
  showToast("Recording started.");
  if (activeView === "recorder") { render(); recAfterRender(); }
}

function recPickScreen() {
  // The browser's picker lists every monitor, window and tab; the hints ask it to show all of them.
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30 }, audio: true,
    monitorTypeSurfaces: "include", surfaceSwitching: "include", selfBrowserSurface: "exclude", systemAudio: "include",
  });
}

async function recAttachScreen(stream, first = false) {
  const previous = rec.display;
  rec.display = stream;
  rec.video.srcObject = stream;
  await rec.video.play().catch(() => {});
  rec.screenAudio?.disconnect();
  rec.screenAudio = null;
  
  // Clean up previous analyser
  if (rec.screenAnalyser) {
    rec.screenAnalyser.disconnect();
    rec.screenAnalyser = null;
  }
  if (rec.screenGain) {
    rec.screenGain.disconnect();
    rec.screenGain = null;
  }
  
  if (stream.getAudioTracks().length) {
    rec.screenAudio = rec.audioCtx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    // Create gain node for mute control
    rec.screenGain = rec.audioCtx.createGain();
    rec.screenGain.gain.value = rec.screenMuted ? 0 : 1;
    // Create analyser for meter
    rec.screenAnalyser = rec.audioCtx.createAnalyser();
    rec.screenAnalyser.fftSize = 256;
    rec.screenAnalyser.smoothingTimeConstant = 0.8;
    // Connect: source -> gain -> analyser -> destination
    rec.screenAudio.connect(rec.screenGain).connect(rec.screenAnalyser).connect(rec.dest);
  } else {
    showToast("No meeting audio was shared. Tick 'Share audio' in the picker to capture other people's voices.");
  }
  
  // Also connect microphone if available
  if (rec.mic && rec.mic.getAudioTracks().length) {
    if (rec.micAnalyser) { rec.micAnalyser.disconnect(); rec.micAnalyser = null; }
    if (rec.micGain) { rec.micGain.disconnect(); rec.micGain = null; }
    
    const micSource = rec.audioCtx.createMediaStreamSource(new MediaStream(rec.mic.getAudioTracks()));
    rec.micGain = rec.audioCtx.createGain();
    rec.micGain.gain.value = rec.micMuted ? 0 : 1;
    rec.micAnalyser = rec.audioCtx.createAnalyser();
    rec.micAnalyser.fftSize = 256;
    rec.micAnalyser.smoothingTimeConstant = 0.8;
    micSource.connect(rec.micGain).connect(rec.micAnalyser).connect(rec.dest);
  }
  
  const track = stream.getVideoTracks()[0];
  rec.sourceLabel = track?.label || "Selected screen";
  track?.addEventListener("ended", () => { if (rec.display === stream && recActive()) recStop(); });
  if (!first && previous && previous !== stream) previous.getTracks().forEach((t) => t.stop());
  const label = document.querySelector("#rec-source");
  if (label) label.textContent = rec.sourceLabel;
  
  // Start meter animation if not already running
  if (!rec.meterAnimation) recStartMeters();
}

function recDrawFrame() {
  const { canvas, video } = rec;
  if (!canvas || !video || !video.videoWidth) return;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
  const w = video.videoWidth * scale;
  const h = video.videoHeight * scale;
  ctx.drawImage(video, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
}

function recStartDrawing() {
  // A worker timer keeps frames flowing when this tab is in the background behind the meeting window.
  const source = "setInterval(() => postMessage(0), 33);";
  rec.ticker = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
  rec.ticker.onmessage = () => { if (!rec.paused) recDrawFrame(); };
}

// Audio level meters
function recStartMeters() {
  if (rec.meterAnimation) return;
  rec.meterAnimation = requestAnimationFrame(recUpdateMeters);
}

function recStopMeters() {
  if (rec.meterAnimation) {
    cancelAnimationFrame(rec.meterAnimation);
    rec.meterAnimation = null;
  }
  // Reset meter displays
  const screenFill = document.querySelector("#rec-meter-screen");
  const micFill = document.querySelector("#rec-meter-mic");
  const screenDb = document.querySelector("#rec-meter-screen-db");
  const micDb = document.querySelector("#rec-meter-mic-db");
  if (screenFill) screenFill.style.width = "0%";
  if (micFill) micFill.style.width = "0%";
  if (screenDb) screenDb.textContent = "-∞ dB";
  if (micDb) micDb.textContent = "-∞ dB";
  // Remove clipping class
  if (screenFill) screenFill.classList.remove("clipping");
  if (micFill) micFill.classList.remove("clipping");
}

function recUpdateMeters() {
  const isTesting = rec.testScreenActive || rec.testMicActive;
  if (!recActive() && !isTesting) {
    recStopMeters();
    return;
  }
  
  // Update screen (meeting) audio meter
  if (rec.screenAnalyser) {
    const data = new Uint8Array(rec.screenAnalyser.frequencyBinCount);
    rec.screenAnalyser.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i];
    const avg = sum / data.length;
    const percent = Math.min(100, (avg / 128) * 100);
    const db = avg > 0 ? 20 * Math.log10(avg / 255) : -Infinity;
    
    const fill = document.querySelector("#rec-meter-screen");
    const dbEl = document.querySelector("#rec-meter-screen-db");
    if (fill) {
      fill.style.width = `${percent}%`;
      fill.classList.toggle("clipping", avg > 240);
    }
    if (dbEl) dbEl.textContent = isFinite(db) ? `${db.toFixed(1)} dB` : "-∞ dB";
  } else {
    // No screen analyser - reset display
    const fill = document.querySelector("#rec-meter-screen");
    const dbEl = document.querySelector("#rec-meter-screen-db");
    if (fill) fill.style.width = "0%";
    if (dbEl) dbEl.textContent = "-∞ dB";
  }
  
  // Update microphone meter
  if (rec.micAnalyser) {
    // Test mode: using dedicated microphone stream
    const data = new Uint8Array(rec.micAnalyser.frequencyBinCount);
    rec.micAnalyser.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i];
    const avg = sum / data.length;
    const percent = Math.min(100, (avg / 128) * 100);
    const db = avg > 0 ? 20 * Math.log10(avg / 255) : -Infinity;
    
    const fill = document.querySelector("#rec-meter-mic");
    const dbEl = document.querySelector("#rec-meter-mic-db");
    if (fill) {
      fill.style.width = `${percent}%`;
      fill.classList.toggle("clipping", avg > 240);
    }
    if (dbEl) dbEl.textContent = isFinite(db) ? `${db.toFixed(1)} dB` : "-∞ dB";
  } else if (rec.screenAnalyser && recActive()) {
    // Recording mode: microphone audio comes from screen share (meeting app)
    const data = new Uint8Array(rec.screenAnalyser.frequencyBinCount);
    rec.screenAnalyser.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i];
    const avg = sum / data.length;
    const percent = Math.min(100, (avg / 128) * 100);
    const db = avg > 0 ? 20 * Math.log10(avg / 255) : -Infinity;
    
    const fill = document.querySelector("#rec-meter-mic");
    const dbEl = document.querySelector("#rec-meter-mic-db");
    if (fill) {
      fill.style.width = `${percent}%`;
      fill.classList.toggle("clipping", avg > 240);
    }
    if (dbEl) dbEl.textContent = isFinite(db) ? `${db.toFixed(1)} dB` : "-∞ dB";
  } else {
    // No mic analyser - reset display
    const fill = document.querySelector("#rec-meter-mic");
    const dbEl = document.querySelector("#rec-meter-mic-db");
    if (fill) fill.style.width = "0%";
    if (dbEl) dbEl.textContent = "-∞ dB";
  }
  
  rec.meterAnimation = requestAnimationFrame(recUpdateMeters);
}

// Audio output device change handling
async function recEnumerateAudioOutputs() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter(d => d.kind === "audiooutput");
  } catch (error) {
    return [];
  }
}

function recAudioOutputsChanged(oldDevices, newDevices) {
  if (oldDevices.length !== newDevices.length) return true;
  const oldIds = new Set(oldDevices.map(d => d.deviceId));
  return newDevices.some(d => !oldIds.has(d.deviceId));
}

async function recHandleDeviceChange() {
  if (!recActive()) return;
  const newDevices = await recEnumerateAudioOutputs();
  if (recAudioOutputsChanged(rec.audioOutputDevices, newDevices)) {
    rec.audioOutputDevices = newDevices;
    showToast("Audio output device changed. Re-capturing screen audio...");
    try {
      const stream = await recPickScreen();
      await recAttachScreen(stream);
      showToast(`Now recording with new audio device: ${rec.sourceLabel}`);
    } catch (error) {
      showToast("Failed to switch audio device. Recording may have lost audio.");
      console.error("Device change re-capture failed:", error);
    }
  }
}

function recStartDeviceListener() {
  if (rec.deviceChangeListener) return;
  rec.deviceChangeListener = () => recHandleDeviceChange();
  navigator.mediaDevices.addEventListener("devicechange", rec.deviceChangeListener);
  recEnumerateAudioOutputs().then(devices => { rec.audioOutputDevices = devices; });
}

function recStopDeviceListener() {
  if (rec.deviceChangeListener) {
    navigator.mediaDevices.removeEventListener("devicechange", rec.deviceChangeListener);
    rec.deviceChangeListener = null;
  }
  rec.audioOutputDevices = [];
}

async function recSwitchScreen() {
  if (!recActive()) return;
  let stream;
  try { stream = await recPickScreen(); } catch (error) { showToast("Screen not changed."); return; }
  await recAttachScreen(stream);
  showToast(`Now recording: ${rec.sourceLabel}`);
}

function recTogglePause() {
  if (!recActive()) return;
  if (rec.paused) { rec.recorder.resume(); rec.paused = false; rec.startedAt = Date.now() - rec.elapsed * 1000; }
  else { rec.recorder.pause(); rec.paused = true; }
  if (activeView === "recorder") { render(); recAfterRender(); }
}

function recStop() {
  if (!recActive()) return;
  recTick();
  rec.recorder.stop();
}

function recCleanup() {
  clearInterval(rec.timer);
  rec.ticker?.terminate();
  recStopMeters();
  recStopDeviceListener();
  recCleanupTestScreen();
  recCleanupTestMic();
  [rec.display, rec.mic].forEach((s) => s?.getTracks().forEach((t) => t.stop()));
  // Clean up audio nodes
  if (rec.screenAnalyser) { rec.screenAnalyser.disconnect(); rec.screenAnalyser = null; }
  if (rec.micAnalyser) { rec.micAnalyser.disconnect(); rec.micAnalyser = null; }
  if (rec.screenGain) { rec.screenGain.disconnect(); rec.screenGain = null; }
  if (rec.micGain) { rec.micGain.disconnect(); rec.micGain = null; }
  rec.audioCtx?.close().catch(() => {});
  rec.display = rec.mic = rec.mixed = rec.audioCtx = rec.ticker = rec.video = rec.canvas = rec.dest = rec.screenAudio = null;
  rec.recorder = null;
  rec.startedAt = 0;
  rec.paused = false;
}

async function recFinish() {
  const seconds = rec.elapsed;
  const type = (rec.mime || rec.chunks[0]?.type || "video/webm").split(";")[0];
  let blob = new Blob(rec.chunks, { type });
  recCleanup();
  rec.chunks = [];
  if (blob.size && type.includes("webm")) blob = await recFixWebmDuration(blob, seconds);
  if (!blob.size) { showToast("Nothing was recorded."); }
  else {
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    rec.items.unshift({ id: crypto.randomUUID(), name: `Meeting ${stamp}`, url: URL.createObjectURL(blob), size: blob.size, seconds, type });
    showToast("Recording saved below. Download it to keep it.");
  }
  if (activeView === "recorder") render();
}

function recItem(id) { return rec.items.find((item) => item.id === id); }

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-rec]");
  if (!button) return;
  const action = button.dataset.rec;
  const item = recItem(button.dataset.id);
  if (action === "start") recStart();
  else if (action === "pause") recTogglePause();
  else if (action === "stop") recStop();
  else if (action === "switch") recSwitchScreen();
  else if (action === "test-screen") recTestScreenAudio();
  else if (action === "stop-test-screen") recCleanupTestScreen();
  else if (action === "test-mic") recTestMicAudio();
  else if (action === "stop-test-mic") recCleanupTestMic();
  else if (action === "play" && item) {
    const player = document.querySelector("#rec-player");
    player.src = item.url;
    player.hidden = false;
    player.play().catch(() => {});
  } else if (action === "download" && item) {
    const link = document.createElement("a");
    link.href = item.url;
    link.download = `${item.name.replace(/[^\w\- ]+/g, "")}.${item.type.includes("mp4") ? "mp4" : "webm"}`;
    link.click();
  } else if (action === "delete" && item) {
    URL.revokeObjectURL(item.url);
    rec.items = rec.items.filter((x) => x !== item);
    render();
  }
});

document.addEventListener("change", (event) => {
  if (event.target.id === "rec-mic" && recActive()) {
    recUpdateAudioStatus();
  }
  if (event.target.id === "rec-mute-screen" && (recActive() || rec.testScreenActive) && rec.screenGain) {
    rec.screenMuted = event.target.checked;
    rec.screenGain.gain.value = rec.screenMuted ? 0 : 1;
  }
  if (event.target.id === "rec-mute-mic" && (recActive() || rec.testMicActive) && rec.micGain) {
    rec.micMuted = event.target.checked;
    rec.micGain.gain.value = rec.micMuted ? 0 : 1;
  }
});

window.addEventListener("beforeunload", (event) => {
  if (recActive()) { event.preventDefault(); event.returnValue = ""; }
});

const baseRenderForRecorder = render;
render = function renderWithRecorder() {
  if (activeView === "recorder") {
    app.innerHTML = renderRecorder();
    updateSessionCount();
    recAfterRender();
    return;
  }
  baseRenderForRecorder();
};
