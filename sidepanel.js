// Chrome side panel: stays open across tabs and page loads. Listens, thinks, and drives whichever tab is in front.
const sleep = ms => new Promise(r => setTimeout(r, ms));
let TEST_TAB = +new URLSearchParams(location.search).get('tab') || 0;   // tests open this as a tab aimed at another tab
const ui = buildUI(document.getElementById('app'), { floating: false });

async function activeTab() {
  if (TEST_TAB) return chrome.tabs.get(TEST_TAB);
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t;
}
const controllable = tab => /^(https?|file):/.test(tab?.url || '');   // url is hidden for chrome:// pages

// Send a call to the page helper (page.js) in the front tab.
async function callPage(fn, ...args) {
  let tab = await activeTab();
  if (!controllable(tab)) throw new Error("I can't control this tab. Chrome keeps extensions out of its own pages, like the New Tab page.");
  for (let i = 0; i < 50 && tab.status !== 'complete'; i++) { await sleep(200); tab = await chrome.tabs.get(tab.id); }   // a click may be loading a new page
  const send = () => chrome.tabs.sendMessage(tab.id, { to: 'page', fn, args });
  let res;
  try { res = await send(); }
  catch (e) {
    if (/Receiving end does not exist/.test(e.message)) {
      // Tab was opened before the extension was installed or reloaded: add the page helper now.
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] });
      res = await send();
    } else if (fn === 'run') return { desc: 'Done (a new page is loading)', name: '' };   // the click navigated before page.js could reply
    else throw e;
  }
  if (!res) throw new Error('The page did not answer. Try again.');
  if (res.e) throw new Error(res.e);
  return res.r;
}

// ---------- Tabs ----------
let tabList = [];   // tab number in the prompt -> chrome tab
async function listTabs() {
  const cur = await activeTab();
  tabList = await chrome.tabs.query({ windowId: cur.windowId });
  return tabList.map((t, i) => `tab ${i}: ${t.title || 'untitled'} (${controllable(t) ? t.url : 'Chrome page'})${t.id === cur.id ? ' (current)' : ''}`).join('\n');
}
async function focusTab(t) {
  await chrome.tabs.update(t.id, { active: true });
  if (TEST_TAB) TEST_TAB = t.id;
}
async function tabAction({ action, id, text }) {
  const t = tabList[id];
  if (action === 'switch_tab') {
    if (!t) throw new Error("I couldn't find that tab.");
    await focusTab(t);
    return { desc: `Switched to ${t.title || 'that tab'}.`, name: t.title };
  }
  if (action === 'close_tab') {
    if (!t) throw new Error("I couldn't find that tab.");
    await chrome.tabs.remove(t.id);
    return { desc: `Closed ${t.title || 'that tab'}.`, name: t.title };
  }
  if (action === 'go_back') {
    await chrome.tabs.goBack((await activeTab()).id);
    return { desc: 'Went back.', name: '' };
  }
  // new_tab: a web address opens directly; anything else is searched with the browser's default search engine.
  const q = text.trim();
  if (/^(https?:\/\/|[\w-]+(\.[\w-]+)+(\/\S*)?$)/i.test(q)) {
    await focusTab(await chrome.tabs.create({ url: /^https?:/i.test(q) ? q : 'https://' + q }));
    return { desc: `Opened ${q} in a new tab.`, name: q };
  }
  await chrome.search.query({ text: q, disposition: 'NEW_TAB' });
  if (TEST_TAB) { await sleep(500); TEST_TAB = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id || TEST_TAB; }
  return { desc: `Opened a new tab searching for ${q}.`, name: q };
}

const page = {
  async snapshot() {
    const tabs = await listTabs();
    // Chrome's own pages can't be read, but tab commands still work from them.
    if (!controllable(await activeTab())) return { title: 'Chrome page', url: '', headings: '', list: '', tabs,
      text: "This is one of Chrome's own pages (like the New Tab page). Roger can't read or click here, but can switch tabs or search." };
    return { ...(await callPage('snapshot')), tabs };
  },
  run: step => /tab|go_back/.test(step.action) ? tabAction(step) : callPage('run', step),
  highlightIds: (ids, text) => callPage('highlightIds', ids, text)
};
let agent;
const voice = makeVoice({
  onFinal: t => agent.hear(t),
  onInterim: t => agent.hearInterim(t),
  onChange: () => { ui.micHelp(voice.blocked); agent?.status(); },
  bars: ui.bars
});
agent = makeAgent({
  page, ui, voice,
  getConfig: () => chrome.storage.local.get(['key', 'name', 'email', 'phone', 'address']),
  onStop: () => { voice.close(); window.close(); }
});
ui.wire({ voice, agent, onClose: () => { voice.close(); window.close(); } });

// Chrome can't show the mic permission prompt inside a side panel, so grant it once on the settings page.
ui.$('.mic-help').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#mic') });
chrome.storage.onChanged.addListener(ch => { if (ch.micOK && voice.blocked) voice.start(); });

// Show and say which tab it will act on, and announce page loads, so it's clear without seeing the screen.
let announced = '';
async function showTarget(speak) {
  const t = await activeTab();
  const ok = controllable(t);
  ui.target(ok ? `Controlling: ${t.title || t.url}` : "This tab can't be controlled. Switch to a website.");
  const line = ok ? `${speak === 'load' ? 'Page loaded' : 'Now on'}: ${t.title || 'untitled page'}.` : "This tab can't be controlled. Switch to a website.";
  if (speak && line !== announced && !agent.busy && visible()) agent.say(line);   // while working, the step narration already says it
  if (speak) announced = line;
}
chrome.tabs.onActivated.addListener(() => showTarget('switch'));
chrome.tabs.onUpdated.addListener(async (id, info) => {
  if (info.status === 'complete' && id === (await activeTab())?.id) showTarget('load');
  else if (info.title) showTarget();
});
chrome.windows.onFocusChanged.addListener(() => showTarget());

// Only listen and talk while the panel is actually showing. Chrome can load this page without showing it
// (and reloads it when the extension reloads), so nothing may start until it's visible.
const visible = () => document.visibilityState === 'visible';
async function wake() {
  if (!visible() || voice.listening) return;
  voice.start();
  showTarget();
  // Full greeting once per browser session; after that a short cue so you know it's on.
  const { greeted } = await chrome.storage.session.get('greeted');
  if (greeted) agent.say("Hey, Roger here. What's up?");
  else { chrome.storage.session.set({ greeted: true }); agent.say("Hey, I'm Roger. Just say Roger, then what you need, then echo. Like: Roger, what's on this page, echo."); }
}
document.addEventListener('visibilitychange', () => visible() ? wake() : voice.pause());
chrome.storage.local.get('screenReader').then(({ screenReader }) => {
  voice.setSpeech(!screenReader); ui.setLive(!!screenReader);
  wake();
});
