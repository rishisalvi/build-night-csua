// Bookmarklet mode: the same panel floating inside the page. install.html bundles page.js, voice.js, brain.js, ui.js and this file.
// shortcut: a click that loads a new page ends the bookmarklet; the extension's side panel survives that.
function startOverlay(CFG) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:2147483647';
  const root = host.attachShadow({ mode: 'open' });   // the site's CSS can't break the panel
  document.documentElement.append(host);
  const ui = buildUI(root, { floating: true });

  let agent;
  const voice = makeVoice({ onFinal: t => agent.hear(t), onInterim: t => agent.hearInterim(t), onChange: () => agent?.status(), bars: ui.bars });
  const onKey = e => { if (e.key === 'Escape') close(); };
  function close() { voice.close(); host.remove(); removeEventListener('keydown', onKey, true); delete window.__talk; }
  agent = makeAgent({ page: makePage(), getConfig: async () => CFG, ui, voice, onStop: close });
  ui.wire({ voice, agent, onClose: close });
  addEventListener('keydown', onKey, true);

  window.__talk = { close, handle: agent.handle, hear: agent.hear, say: agent.say };
  voice.start();
  agent.say("Hey, I'm Roger. Just say Roger, then what you need, then echo.");
}
