// Listening (Web Speech API), the live mic level bars, and speaking replies aloud.
function makeVoice({ onFinal, onInterim, onChange, bars }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MIN_CONFIDENCE = 0.45;
  let rec = null, listening = false, blocked = false, meter = null, actx = null;
  let lastSpoke = 0, speechOn = true, current = '';
  const pending = new Set();   // utterances queued or playing
  const WAKE = /\b(roger|rodger)\b/i;
  // Roger is a guy: pick a male English voice. Voice names differ by OS, so try known ones in order.
  const MALE = ['Google UK English Male', 'Aaron', 'Evan', 'Tom', 'Alex', 'Nathan', 'Daniel', 'Arthur', 'Oliver', 'Fred',
    'Microsoft Guy', 'Microsoft David', 'Microsoft Mark', 'Microsoft Ryan', 'Microsoft Andrew', 'Microsoft Christopher'];
  let maleVoice = null;
  const pickVoice = () => {
    const en = (window.speechSynthesis?.getVoices() || []).filter(v => /^en/i.test(v.lang));
    maleVoice = MALE.map(n => en.find(v => v.name.startsWith(n))).find(Boolean)
      || en.find(v => /\bmale\b/i.test(v.name)) || null;   // none found: browser default voice, lower pitch below
  };
  if (window.speechSynthesis) { pickVoice(); speechSynthesis.addEventListener('voiceschanged', pickVoice); }
  // Don't hear our own voice as a command (it often says "Roger" and "echo"). Recognition lags, so keep a margin after.
  const muted = () => pending.size > 0 || window.speechSynthesis?.speaking || Date.now() - lastSpoke < 1000;
  // Barge-in: saying "Roger" while Roger talks stops him. Not while the line itself says "Roger", or he'd hear himself.
  const canBargeIn = () => !WAKE.test(current);
  function hush() {
    pending.clear(); current = ''; lastSpoke = 0;
    window.speechSynthesis?.cancel();
  }

  function start() {
    if (!SR) return onChange();
    rec = rec || new SR();
    rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || 'en-US';
    rec.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i], alt = res[0];
        if (muted()) {
          if (!(canBargeIn() && WAKE.test(alt.transcript))) continue;   // only "Roger" gets through while talking
          hush();
        }
        // Background noise: drop finals the recognizer itself isn't sure about (Chrome reports 0 when it has no score).
        if (res.isFinal && alt.confidence > 0 && alt.confidence < MIN_CONFIDENCE) continue;
        res.isFinal ? onFinal(alt.transcript) : onInterim(alt.transcript);
      }
    };
    rec.onend = () => { if (listening) try { rec.start(); } catch {} };   // Chrome stops after silence; keep going
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { listening = false; blocked = true; onChange(); }
    };
    listening = true; blocked = false;
    try { rec.start(); } catch {}
    startMeter();
    onChange();
  }
  function pause() { listening = false; try { rec?.stop(); } catch {} onChange(); }

  // Queued, not interrupting: every step gets narrated in order.
  function speak(text) {
    if (!text || !speechOn || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.05;
    if (maleVoice) u.voice = maleVoice;
    u.pitch = maleVoice ? 1 : 0.8;
    pending.add(u);
    const end = () => { if (pending.delete(u)) { lastSpoke = Date.now(); if (current === text) current = ''; } };   // no-op after hush()
    u.onstart = () => { current = text; };
    u.onend = u.onerror = end;
    setTimeout(end, 3000 + text.length * 90);   // Chrome sometimes never fires onend
    speechSynthesis.speak(u);
  }
  // Short tones so a blind user knows when Roger starts and stops recording.
  function chime(kind) {
    try {
      actx = actx || new AudioContext();
      const t0 = actx.currentTime;
      (kind === 'start' ? [660, 990] : [990, 520]).forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain(), t = t0 + i * 0.12;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
        o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.12);
      });
    } catch {}
  }

  // Live level bars: visible proof it's hearing you. Cosmetic: speech recognition works without it.
  async function startMeter() {
    if (meter) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const ctx = new AudioContext(), an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize), w = [.55, .85, 1, .8, .6];
      meter = { stream, ctx, raf: 0 };
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let sum = 0; for (const v of buf) sum += (v - 128) ** 2;
        const level = listening ? Math.min(1, Math.sqrt(sum / buf.length) / 12) : 0;
        bars.forEach((b, i) => b.style.transform = `scaleY(${.12 + .88 * level * w[i]})`);
        meter.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch {}
  }

  function close() {
    pause();
    window.speechSynthesis?.cancel();
    if (meter) { cancelAnimationFrame(meter.raf); meter.stream.getTracks().forEach(t => t.stop()); meter.ctx.close(); meter = null; }
  }

  return { start, pause, speak, hush, chime, close, setSpeech: on => { speechOn = on; },
    get listening() { return listening; }, get blocked() { return blocked; }, get supported() { return !!SR; } };
}
