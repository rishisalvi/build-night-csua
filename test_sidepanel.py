# Side panel test: real extension in Chromium, Claude mocked. Run: python3 test_sidepanel.py
# Checks the panel drives another tab and survives a page load in the middle of a command.
import json, re, os, tempfile, threading, functools, http.server
from playwright.sync_api import sync_playwright

DIR = os.path.dirname(os.path.abspath(__file__))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIR))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_port}'
calls = []

def find(lst, pattern):
    for line in lst.splitlines():
        if re.search(pattern, line):
            return int(re.match(r'\[(\d+)\]', line).group(1))
    raise AssertionError(f'no element matching {pattern!r} in:\n{lst}')

def plan(body):
    msg = body['messages'][0]['content']
    cmd = re.search(r'User command: "(.*)"', msg).group(1)
    url = re.search(r'Page: .*\((.*)\)', msg).group(1)
    lst = msg.split('<page>\n')[1].split('\n</page>')[0]
    calls.append((cmd, url))
    if cmd == 'add the green one':
        return dict(understood='Add the green hoodie to the cart', say='Adding it.', confirm=False, done=True,
                    steps=[dict(action='click', id=find(lst, r'"Add to cart".*Green Hoodie'), text='')])
    if cmd == 'go to the about page and contact them':
        if url.endswith('shop.html'):   # round 1: follow the link (page loads), round 2 happens on the new page
            return dict(understood='Open About and press Contact us', say='Opening the about page.', confirm=False, done=False,
                        steps=[dict(action='click', id=find(lst, r'"About us"'), text='')])
        return dict(understood='Open About and press Contact us', say='Contacting them.', confirm=False, done=True,
                    steps=[dict(action='click', id=find(lst, r'"Contact us"'), text='')])
    tabs = msg.split('Open tabs:\n')[1].split('\n\nHeadings')[0]
    if cmd == 'switch to the shop tab':
        assert '(current)' in tabs, tabs
        return dict(understood='Switch to the shop tab', say='Switching tabs.', confirm=False, done=True,
                    steps=[dict(action='switch_tab', id=int(re.search(r'tab (\d+): Cozy Threads: demo shop', tabs).group(1)), text='')])
    if cmd == 'open the shop in a new tab':
        return dict(understood='Open the shop in a new tab', say='Opening it.', confirm=False, done=True,
                    steps=[dict(action='new_tab', id=-1, text=BASE + '/shop.html')])
    raise AssertionError(cmd)

def route(r):
    if r.request.method == 'OPTIONS':
        return r.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*'})
    r.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'},
              body=json.dumps({'stop_reason': 'end_turn', 'content': [{'type': 'text', 'text': json.dumps(plan(json.loads(r.request.post_data)))}]}))

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel='chromium', headless=True,
        args=[f'--disable-extensions-except={DIR}', f'--load-extension={DIR}'])
    ctx.route('https://api.anthropic.com/**', route)
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    ext_id = sw.url.split('/')[2]
    sw.evaluate("chrome.storage.local.set({key: 'test-key', name: 'T'})")
    for pg in ctx.pages:   # close the settings tab the extension opens on install
        if 'options.html' in pg.url: pg.close()

    shop = ctx.new_page(); shop.goto(BASE + '/shop.html')
    tab_id = sw.evaluate(f"chrome.tabs.query({{}}).then(ts => ts.find(t => t.url?.startsWith('{BASE}/shop.html')).id)")

    panel = ctx.new_page(); panel.goto(f'chrome-extension://{ext_id}/sidepanel.html?tab={tab_id}')
    errors = []; panel.on('pageerror', lambda e: errors.append(str(e))); shop.on('pageerror', lambda e: errors.append(str(e)))
    panel.wait_for_function("document.querySelector('.target').textContent.includes('Cozy Threads')")
    box = panel.locator('input[aria-label="Type a command"]')

    box.fill('add the green one'); box.press('Enter')
    shop.wait_for_function('document.getElementById("count").textContent === "1"', timeout=10000)
    panel.wait_for_function("document.querySelector('.understood').textContent.includes('green hoodie')")
    panel.locator('.dot.work').wait_for(state='detached', timeout=10000)   # agent finished

    box.fill('go to the about page and contact them'); box.press('Enter')
    try: shop.wait_for_url('**/about.html', timeout=10000)
    except Exception: print('LOG:', panel.locator('.log').inner_text(), 'CALLS:', calls, 'ERR:', errors); raise
    shop.wait_for_function('document.getElementById("thanks").textContent.startsWith("Thanks")', timeout=15000)
    assert [u.split('/')[-1] for _, u in calls[1:]] == ['shop.html', 'about.html'], calls

    # Tabs: open a second tab, switch to it by voice, then open a new one.
    panel.locator('.dot.work').wait_for(state='detached', timeout=10000)
    other = ctx.new_page(); other.goto(BASE + '/shop.html'); shop.bring_to_front()   # first tab is on the About page by now
    box.fill('switch to the shop tab'); box.press('Enter')
    try: panel.locator('.log div', has_text='Switched to Cozy Threads: demo shop.').wait_for(timeout=10000)
    except Exception: print('LOG:', panel.locator('.log').inner_text()); raise
    assert other.evaluate('document.visibilityState') == 'visible', 'about tab is now in front'
    panel.locator('.dot.work').wait_for(state='detached', timeout=10000)
    before = len(ctx.pages)
    box.fill('open the shop in a new tab'); box.press('Enter')
    panel.locator('.log div', has_text='in a new tab.').wait_for(timeout=10000)
    assert len(ctx.pages) == before + 1
    panel.locator('.dot.work').wait_for(state='detached', timeout=10000)
    box.fill('help'); box.press('Enter')   # answered locally, no Claude call
    try: panel.locator('.log div', has_text="Start with Roger").wait_for(timeout=5000)
    except Exception: print('LOG2:', panel.locator('.log').inner_text()[:600]); raise

    print('panel log:', panel.locator('.log').inner_text().replace('\n', ' | '))
    assert not errors, errors
    print('ok')
