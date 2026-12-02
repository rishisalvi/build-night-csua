// The panel UI. floating: bookmarklet overlay inside the page. Otherwise: fills Chrome's side panel.
function buildUI(root, { floating }) {
  root.innerHTML = `<style>
  * { box-sizing:border-box; font:15px/1.4 -apple-system,system-ui,sans-serif; }
  .panel { color:#f2f2f5; background:rgba(18,18,22,.9); padding:12px 14px; }
  .panel.floating { width:440px; max-width:94vw; backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px);
    border:1px solid rgba(255,255,255,.14); border-radius:18px; box-shadow:0 12px 40px rgba(0,0,0,.4); }
  .panel.full { min-height:100vh; background:#141418; padding:14px 16px; }
  .top { display:flex; align-items:center; gap:8px; }
  .dot { width:10px; height:10px; border-radius:50%; background:#777; flex:none; }
  .dot.listen { background:#3ddc84; box-shadow:0 0 10px #3ddc84; animation:pulse 1.4s infinite; }
  .dot.work { background:#ffcc00; box-shadow:0 0 10px #ffcc00; }
  .dot.rec { background:#ff5252; box-shadow:0 0 12px #ff5252; animation:pulse .7s infinite; }
  .name { font-weight:700; letter-spacing:.02em; }
  @keyframes pulse { 50% { opacity:.45; } }
  .meter { display:flex; gap:2px; align-items:center; height:20px; }
  .meter i { width:3px; height:20px; border-radius:2px; background:#3ddc84; transform:scaleY(.12); transition:transform .07s; }
  .status { flex:1; font-weight:600; }
  .target { margin-top:6px; font-size:12.5px; color:#8f8f9c; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .target:empty { display:none; }
  button { border:0; border-radius:999px; padding:5px 11px; cursor:pointer; color:#f2f2f5; background:rgba(255,255,255,.1); }
  button:hover { background:rgba(255,255,255,.2); }
  button:focus-visible, input:focus-visible { outline:2px solid #8ab4ff; outline-offset:2px; }
  .mic-help { display:none; margin-top:8px; width:100%; padding:9px; background:#8ab4ff; color:#111; font-weight:600; }
  .mic-help.on { display:block; }
  .heard { min-height:1.5em; margin:12px 0 4px; font-size:19px; color:#b9b9c4; font-style:italic; }
  .heard:empty::before { content:'Say “Roger”, then your request, then “echo”. “Redo” starts over.'; font-size:14px; opacity:.6; }
  .heard.final { color:#fff; font-style:normal; }
  .understood { display:none; margin:6px 0; padding:8px 11px; border-radius:10px; background:rgba(138,180,255,.14); border:1px solid rgba(138,180,255,.45); }
  .understood.on { display:block; animation:pop .2s ease-out; }
  .understood b { color:#8ab4ff; }
  @keyframes pop { from { opacity:0; transform:translateY(4px); } }
  .log div { margin:4px 0; }
  .agent::before { content:'🤖 '; }
  .step { color:#b9b9c4; font-size:13px; } .step::before { content:'→ '; }
  .err { color:#ff8a80; }
  input { width:100%; margin-top:10px; padding:9px 10px; border-radius:10px; border:1px solid rgba(255,255,255,.18); background:rgba(255,255,255,.06); color:#fff; }
</style>
<div class="panel ${floating ? 'floating' : 'full'}">
  <div class="top"><span class="dot"></span><span class="meter" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
    <span class="name">Roger</span><span class="status" role="status" aria-live="polite">Starting…</span>
    <button class="pause">Pause</button><button class="close" aria-label="Close voice agent">✕</button></div>
  <div class="target"></div>
  <button class="mic-help">Allow microphone (one-time setup)</button>
  <div class="heard" aria-live="polite"></div>
  <div class="understood" role="status"><b>Understood:</b> <span></span></div>
  <form><input aria-label="Type a command" placeholder="Or type a command and press Enter"></form>
  <div class="log" role="log" aria-live="off"></div>
</div>`;
  const $ = s => root.querySelector(s);
  const maxLog = floating ? 6 : 40;
  return {
    $,
    bars: [...root.querySelectorAll('.meter i')],
    status(text, state) { $('.status').textContent = text; $('.dot').className = 'dot ' + (state || ''); },
    target(text) { $('.target').textContent = text; },
    heard(text, final) { $('.heard').textContent = text; $('.heard').classList.toggle('final', !!final); },
    understood(text) { $('.understood span').textContent = text || ''; $('.understood').classList.toggle('on', !!text); },
    // Screen reader users: let their reader announce Roger's replies instead of Roger's own voice.
    setLive(on) { $('.log').setAttribute('aria-live', on ? 'polite' : 'off'); },
    micHelp(show) { $('.mic-help').classList.toggle('on', show); },
    log(cls, text) {
      const d = document.createElement('div');
      d.className = cls; d.textContent = text;   // page/model text: never innerHTML
      const log = $('.log');
      log.prepend(d);   // newest on top, right under the input
      while (log.children.length > maxLog) log.lastChild.remove();
    },
    // Buttons and the typed-command box, same in both modes.
    wire({ voice, agent, onClose }) {
      $('.close').onclick = onClose;
      $('.pause').onclick = () => {
        voice.listening ? voice.pause() : voice.start();
        $('.pause').textContent = voice.listening ? 'Pause' : 'Resume';
      };
      $('form').onsubmit = e => { e.preventDefault(); const i = $('input'); agent.handle(i.value); i.value = ''; };
    }
  };
}
