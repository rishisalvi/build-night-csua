// Shared by Read It (index.html) and Grocery Compare (grocery.html). Classic script: these are page globals.
const $ = (id) => document.getElementById(id);
const status = $("status");
const SR = window.SpeechRecognition || window.webkitSpeechRecognition; // undefined where unsupported; keyboard dictation still works

const speakOn = () => localStorage.getItem("speak") !== "off";
function say(text) {
  speechSynthesis.cancel();
  if (!speakOn() || !text) return;
  // Safari drops an utterance spoken right after cancel(), and can get stuck paused; wait a beat and resume.
  setTimeout(() => {
    speechSynthesis.resume();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || "en-US";
    u.onerror = (e) => {
      if (e.error !== "interrupted" && e.error !== "canceled") setStatus("Couldn't play the audio. Check that your phone isn't on silent.", true);
    };
    speechSynthesis.speak(u);
  }, 150);
}
// iOS only allows speech that was started inside a tap; a silent utterance during the tap unlocks later speech.
function unlockSpeech() {
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  speechSynthesis.speak(u);
}

function setStatus(text, isError = false) {
  status.innerHTML = text && !isError ? '<span class="spinner" aria-hidden="true"></span>' : "";
  status.append(text);
  status.classList.toggle("error", isError);
}
function setBusy(busy) {
  document.body.toggleAttribute("data-busy", busy);
  document.querySelectorAll("[data-lock]").forEach((el) => (el.disabled = busy));
}

// Asked once per device, during a tap; cleared if the server rejects it.
function passcode() {
  let p = localStorage.getItem("passcode");
  if (!p) {
    p = (prompt("Enter the passcode") || "").trim();
    if (p) localStorage.setItem("passcode", p);
  }
  return p;
}

async function api(path, body, slowMessage = "Something went wrong.") {
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Passcode": localStorage.getItem("passcode") || "" },
    body: JSON.stringify(body),
  });
  if (r.status === 401) localStorage.removeItem("passcode");
  const data = await r.json().catch(() => ({ error: slowMessage }));
  if (!r.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

// Settings shared across both pages.
if ($("speak")) {
  $("speak").checked = speakOn();
  $("speak").onchange = (e) => localStorage.setItem("speak", e.target.checked ? "on" : "off");
}
if ($("allergies")) {
  $("allergies").value = localStorage.getItem("allergies") || "";
  $("allergies").oninput = (e) => localStorage.setItem("allergies", e.target.value.slice(0, 200));
}
const allergies = () => (localStorage.getItem("allergies") || "").trim();

// Shrink the phone photo so the upload is fast and under the server's body limit.
// Accepts a File (photo) or a <video> (live camera frame).
async function shrink(source, max = 1568) {
  let img = source;
  if (source instanceof Blob) {
    img = new Image();
    img.src = URL.createObjectURL(source);
    await img.decode();
  }
  const w = img.naturalWidth || img.videoWidth, h = img.naturalHeight || img.videoHeight;
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  if (source instanceof Blob) URL.revokeObjectURL(img.src);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}
