// Runs inside the web page: reads its interactive elements and clicks/types for the agent, with highlights.
// Extension: content script, driven by messages from the side panel. Bookmarklet: called directly by overlay.js.
function makePage() {
  const MAX_ELEMENTS = 250;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const clean = (s, n) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  let els = [];   // element id -> DOM element, from the latest snapshot

  const SEL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=combobox],[onclick],[contenteditable=""],[contenteditable=true]';
  const visible = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0;
  };
  const inView = el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  // A <label> that wraps its <select> would otherwise read "Size S M L XL": drop the control's own text.
  const labelText = el => { const l = el.labels?.[0]; return l ? (l.textContent || '').replace(l.contains(el) ? el.textContent : '', '') : ''; };
  const labelOf = el => clean(el.getAttribute('aria-label') || labelText(el) || el.getAttribute('placeholder') ||
    (el.tagName === 'INPUT' ? '' : el.innerText) || el.title || el.alt || el.querySelector?.('img[alt]')?.alt ||
    el.name || el.id || '', 80);
  // Nearby text, so "the blue one" can find the right one of several identical "Add to cart" buttons.
  const contextOf = (el, own) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const t = clean(p.innerText, 300);
      if (t.length > own.length + 15) return clean(t.replace(own, ' '), 110);
    }
    return '';
  };

  async function snapshot() {
    const all = [...document.querySelectorAll(SEL)].filter(visible);
    // shortcut: on huge pages only the first 250 elements (on-screen first) are sent; scrolling brings others in.
    els = [...all.filter(inView), ...all.filter(e => !inView(e))].slice(0, MAX_ELEMENTS);
    const list = els.map((el, i) => {
      const tag = el.tagName.toLowerCase(), type = el.getAttribute('type'), role = el.getAttribute('role');
      const label = labelOf(el);
      let line = `[${i}] ${role || tag}${type ? '[' + type + ']' : ''} "${label}"`;
      if (/^(input|textarea)$/.test(tag) && type !== 'password' && !/checkbox|radio/.test(type)) line += ` value="${clean(el.value, 40)}"`;
      if (/checkbox|radio/.test(type)) line += el.checked ? ' (checked)' : ' (unchecked)';
      if (tag === 'select') line += ` selected="${clean(el.selectedOptions[0]?.text, 30)}" options: ${[...el.options].slice(0, 12).map(o => clean(o.text, 25)).join(' | ')}`;
      if (tag === 'a') line += ` href=${clean(el.getAttribute('href'), 60)}`;
      if (!inView(el)) line += ' (off-screen)';
      const ctx = contextOf(el, label);
      if (ctx) line += ` — near: ${ctx}`;
      return line;
    }).join('\n');
    // Page text, so Roger can answer "what's on this page?" or read things out.
    const headings = [...document.querySelectorAll('h1,h2,h3')].filter(visible).slice(0, 30)
      .map(h => `${h.tagName.toLowerCase()}: ${clean(h.innerText, 80)}`).join('\n');
    // shortcut: page text capped at 4000 characters, from <main> when the page has one.
    const text = clean((document.querySelector('main,[role=main]') || document.body).innerText, 4000);
    return { title: document.title, url: location.href, headings, text, list };
  }

  let hl;
  function highlight(el, text) {
    if (!hl?.isConnected) {
      hl = document.createElement('div');
      hl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646';
      document.documentElement.append(hl);
    }
    const r = el.getBoundingClientRect();
    const box = document.createElement('div');
    box.style.cssText = `position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;
      border:3px solid #ffcc00;border-radius:8px;background:rgba(255,204,0,.15);box-shadow:0 0 0 4px rgba(0,0,0,.35);transition:opacity .4s`;
    const tag = document.createElement('div');
    tag.textContent = text;   // page/model text: never innerHTML
    tag.style.cssText = 'position:absolute;left:-3px;bottom:100%;margin-bottom:4px;background:#ffcc00;color:#111;font:600 13px system-ui;padding:2px 8px;border-radius:6px;white-space:nowrap';
    box.append(tag); hl.append(box);
    setTimeout(() => { box.style.opacity = 0; setTimeout(() => box.remove(), 400); }, 1600);
  }
  async function highlightIds(ids, text) { for (const id of ids) if (els[id]?.isConnected) highlight(els[id], text); }

  function setValue(el, v) {
    if (el.isContentEditable) el.textContent = v;
    else {
      // Native setter so React/Vue-controlled inputs notice the change.
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
      setter ? setter.call(el, v) : (el.value = v);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Returns { desc } for the activity log; the agent keeps its own history line.
  async function run(step) {
    const { action, id, text } = step;
    if (action === 'scroll_down' || action === 'scroll_up') {
      scrollBy({ top: (action === 'scroll_down' ? 0.8 : -0.8) * innerHeight, behavior: 'smooth' });
      await sleep(700);
      return { desc: action === 'scroll_down' ? 'Scrolled down.' : 'Scrolled up.', name: '' };
    }
    if (!['click', 'type', 'select'].includes(action)) throw new Error('Tab commands need the Roger extension.');
    const el = els[id];
    if (!el || !el.isConnected) throw new Error(`That element (#${id}) is no longer on the page.`);
    const name = labelOf(el) || el.tagName.toLowerCase();
    // Spoken aloud after each step, so it reads as a sentence.
    const desc = action === 'click' ? `Clicked ${name}.` : action === 'type' ? `Typed ${text} into ${name}.` : `Chose ${text} for ${name}.`;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    await sleep(400);
    highlight(el, desc);
    await sleep(600);   // pause so the user can see what's about to happen
    if (action === 'click') {
      // Some menus/frameworks listen for pointer or mouse down/up, not just click.
      const r = el.getBoundingClientRect(), at = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
      el.dispatchEvent(new PointerEvent('pointerdown', at)); el.dispatchEvent(new MouseEvent('mousedown', at));
      el.focus?.();
      el.dispatchEvent(new PointerEvent('pointerup', at)); el.dispatchEvent(new MouseEvent('mouseup', at));
      el.click();
    } else if (action === 'type') {
      el.focus();
      // insertText goes through the browser's real editing path (works with React, rich editors); setter is the fallback.
      if (el.select) el.select(); else document.getSelection().selectAllChildren(el);
      const ok = document.execCommand('insertText', false, text);
      const now = el.isContentEditable ? el.textContent : el.value;
      if (!ok || now !== text) setValue(el, text);
      const after = el.isContentEditable ? el.textContent : el.value;
      if (after !== text) throw new Error(`Couldn't type into "${name}". The site may block it.`);
    }
    else if (action === 'select') {
      const want = text.trim().toLowerCase();
      const opt = [...el.options].find(o => o.text.trim().toLowerCase() === want) || [...el.options].find(o => o.text.toLowerCase().includes(want));
      if (!opt) throw new Error(`No option "${text}" in "${name}".`);
      setValue(el, opt.value);
      if (el.value !== opt.value) throw new Error(`Couldn't change "${name}". The site may block it.`);
    }
    await sleep(300);
    return { desc, name };
  }

  return { snapshot, run, highlightIds };
}

// Extension content script: answer the side panel. Guard: this file may be injected twice into one tab.
if (typeof chrome !== 'undefined' && chrome.runtime?.id && !window.__talkPage) {
  window.__talkPage = makePage();
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m.to !== 'page') return;
    window.__talkPage[m.fn](...m.args).then(r => reply({ r }), e => reply({ e: e.message }));
    return true;
  });
}
