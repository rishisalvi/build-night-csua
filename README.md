# Roger: talk to any website

A Chrome extension voice assistant for people who can't use a mouse or can't see the screen.
Say **"Roger"**, what you want, then **"echo"**. Roger reads the page, asks Claude which buttons and fields you mean,
then clicks and types for you, highlighting and saying each step out loud.

- "Roger, what's on this page, echo" / "…what are my options…" / "…help…"
- "Roger, add the large blue one to my cart, echo"
- "Roger, check out with my details and express shipping, echo"
- "Roger, switch to my email tab, echo" / "…search for pizza near me…" / "…go back…"
- "redo" before "echo" starts over. Speech without "Roger" is ignored.
- Orders, payments, messages and deletions are only done after you say "yes".

## Install
1. `chrome://extensions` → Developer mode → **Load unpacked** → this folder.
2. In the settings page that opens: add your Anthropic API key, then click **Allow microphone** once.
3. Open Roger with the toolbar icon or Alt+Shift+V. It lives in Chrome's side panel and follows you across tabs.

Demo store: `python3 -m http.server 8000`, then open http://localhost:8000/shop.html.
A no-install bookmarklet version is at http://localhost:8000/install.html (stops on page loads; puts your key in the bookmark).

## Tests
Needs Python Playwright. Claude is mocked; no API key needed.

    python3 test_agent.py       # bookmarklet: voice flow, narration, confirm, page questions
    python3 test_sidepanel.py   # extension: side panel drives tabs, multi-page commands, tab switching

## Files
`sidepanel.*` panel and tab control · `brain.js` prompt, Claude call, plan/act loop, Roger/echo handling ·
`voice.js` speech in/out · `page.js` reads and acts on the page · `ui.js` panel UI ·
`overlay.js` + `install.html` bookmarklet · `options.*` settings · `shop.html`, `about.html` demo pages
