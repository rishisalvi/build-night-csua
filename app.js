// Shared by Read It (index.html) and Grocery Compare (grocery.html). Classic script: these are page globals.
const $ = (id) => document.getElementById(id);
const status = $("status");
const SR = window.SpeechRecognition || window.webkitSpeechRecognition; // undefined where unsupported; keyboard dictation still works

const speakOn = () => localStorage.getItem("speak") !== "off";
function say(text) {
  speechSynthesis.cancel();
  if (speakOn() && text) speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}
// iOS only allows speech that was started inside a tap; speaking "" during the tap unlocks later async speech.
const unlockSpeech = () => speechSynthesis.speak(new SpeechSynthesisUtterance(""));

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
