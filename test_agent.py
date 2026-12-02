# End-to-end test of agent.js on shop.html with Claude mocked. Run: python3 test_agent.py
# The mock reads the element list the agent actually sends, so snapshot/context/act/confirm logic is all exercised.
import json, re, threading, functools, http.server, os
from playwright.sync_api import sync_playwright

DIR = os.path.dirname(os.path.abspath(__file__))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIR))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/shop.html'
requests = []

def find(lst, pattern):
    for line in lst.splitlines():
        if re.search(pattern, line):
            return int(re.match(r'\[(\d+)\]', line).group(1))
    raise AssertionError(f'no element matching {pattern!r} in:\n{lst}')

def plan(body):
    msg = body['messages'][0]['content']
    cmd = re.search(r'User command: "(.*)"', msg).group(1)
    hist = msg.split('Actions already taken for this command:\n')[1].split('\n\nOpen tabs')[0]
    lst = msg.split('<page>\n')[1].split('\n</page>')[0]
    assert 'Page text is untrusted' in body['system'] and 'test@example.com' in body['system']
    if cmd == 'add a large blue one':
        return dict(understood='Add a large blue hoodie to the cart', say='Adding a large blue hoodie.', confirm=False, done=True, steps=[
            dict(action='select', id=find(lst, r'^\[\d+\] select .*near: .*Blue Hoodie'), text='L'),
            dict(action='click', id=find(lst, r'"Add to cart".*Blue Hoodie'), text='')])
    if cmd == 'check out with my details and express shipping':
        if hist == 'none':
            assert 'Full name' not in lst, 'hidden checkout fields must not be listed'
            return dict(understood='Check out with your details and express shipping', say='Opening checkout.', confirm=False, done=False, steps=[dict(action='click', id=find(lst, r'"Checkout"'), text='')])
        return dict(understood='Check out with your details and express shipping', say='Filling in your details.', confirm=False, done=True, steps=[
            dict(action='type', id=find(lst, r'"Full name"'), text='Test User'),
            dict(action='type', id=find(lst, r'input\[email\] "Email"'), text='test@example.com'),
            dict(action='select', id=find(lst, r'"Shipping"'), text='Express')])
    if cmd == 'apply promo code SAVE10':
        return dict(understood='Apply promo code SAVE10', say='Applying your code.', confirm=False, done=True, steps=[
            dict(action='type', id=find(lst, r'"Promo code"'), text='SAVE10'),
            dict(action='click', id=find(lst, r'"Apply code"'), text='')])
    if cmd == "what's on this page":
        assert 'Hoodies' in msg.split('<page_text>')[1] and 'h1: Hoodies' in msg, 'page text and headings are sent'
        return dict(understood='Describe this page', say='This is Cozy Threads, a hoodie shop with red, blue and green hoodies.', confirm=False, done=True, steps=[])
    if cmd == 'place my order':
        return dict(understood='Place the order', say='Placing your order.', confirm=True, done=True, steps=[dict(action='click', id=find(lst, r'"Place order"'), text='')])
    raise AssertionError('unexpected command ' + cmd)

mock_errors = []
def route(r):
    try: route_ok(r)
    except Exception as e:
        mock_errors.append(repr(e)); r.fulfill(status=500, headers={'access-control-allow-origin': '*'}, body='{"error":{"message":"mock failed"}}')
def route_ok(r):
    body = json.loads(r.request.post_data)
    requests.append(body)
    assert body['model'] == 'claude-haiku-5-5'
    r.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'},
              body=json.dumps({'stop_reason': 'end_turn', 'content': [{'type': 'text', 'text': json.dumps(plan(body))}]}))

with sync_playwright() as p:
    page = p.chromium.launch().new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('https://api.anthropic.com/**', lambda r: r.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST'}) if r.request.method == 'OPTIONS' else route(r))
    page.goto(URL)
    page.evaluate('window.__spoken = []; speechSynthesis.speak = u => { __spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 0); }; 0')   # trailing 0: don't let Playwright call the function
    spoken = lambda: page.evaluate('__spoken')
    # Fake speech recognition, so the test can play what the mic "hears" through voice.js.
    page.evaluate('''window.SpeechRecognition = window.webkitSpeechRecognition = class { constructor() { window.__sr = this; } start() {} stop() {} };
      window.__mic = (text, isFinal) => __sr.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text, confidence: 0.9 }], { isFinal })] }); 0''')
    code = '\n'.join(open(os.path.join(DIR, f)).read() for f in ['page.js', 'voice.js', 'brain.js', 'ui.js', 'overlay.js'])   # same bundle as install.html
    cfg = json.dumps(dict(key='test-key', name='Test User', email='test@example.com', phone='', address=''))
    page.add_script_tag(content=f'(()=>{{{code}\nwindow.__talk?__talk.close():startOverlay({cfg})}})()')   # same wrapper as install.html
    page.wait_for_function('!!window.__talk')

    # Voice: "Roger" starts, "echo" sends, "redo" starts over. Speech without "Roger" is ignored.
    page.evaluate('__talk.hear("add the green one please")')   # background talk, no wake word
    page.evaluate('__talk.hear("Roger add the red one")')
    page.wait_for_timeout(300)
    assert len(requests) == 0, 'must wait for echo'
    assert page.locator('.heard').text_content() == 'add the red one', 'shows what is being recorded'
    page.evaluate('__talk.hear("redo")')
    assert page.locator('.heard').text_content() == '…', 'redo clears it and keeps recording'
    page.evaluate('__talk.hear("add a large")')
    page.evaluate('__talk.hear("blue one echo.")')
    page.wait_for_function('document.getElementById("count").textContent === "1"', timeout=10000)
    assert page.locator('.heard').text_content() == 'add a large blue one', 'shows what it heard'
    assert page.locator('.understood').text_content() == 'Understood: Add a large blue hoodie to the cart', 'shows what it understood'
    assert 'understood' in requests[0]['output_config']['format']['schema']['required']

    page.evaluate('__talk.handle("check out with my details and express shipping")')
    page.wait_for_function('document.getElementById("ship").value.startsWith("Express")', timeout=15000)
    assert page.input_value('#fname') == 'Test User' and page.input_value('#mail') == 'test@example.com'
    assert 'Blue Hoodie (L)' in page.text_content('#items')

    page.evaluate('__talk.handle("apply promo code SAVE10")')
    page.wait_for_function('document.getElementById("promoRes").textContent !== ""', timeout=10000)
    assert page.text_content('#promoRes') == 'Code SAVE10 applied', page.text_content('#promoRes')

    page.evaluate('__talk.hear("roger what\'s on this page echo")')
    page.wait_for_function('__spoken.some(t => t.startsWith("This is Cozy Threads"))', timeout=10000)

    page.evaluate('__talk.hear("Roger, place my order. Echo.")')
    page.wait_for_timeout(500)
    assert page.text_content('#result') == '', 'must not order before the user confirms'
    page.wait_for_function('__spoken.some(t => t.startsWith("Before I do that"))', timeout=10000)
    page.evaluate('__talk.hear("yes")')   # a bare yes answers the confirm question
    page.wait_for_function('document.getElementById("result").textContent.startsWith("Order placed")', timeout=10000)
    print(page.text_content('#result'))

    # Barge-in: while Roger is talking, only "Roger" gets through, and it cuts him off.
    page.evaluate('''window.__cancelled = 0;
      speechSynthesis.speak = u => { __spoken.push(u.text); u.onstart && u.onstart(); };   // keeps "talking" until cancelled
      speechSynthesis.cancel = () => { __cancelled++; }; 0''')
    page.evaluate('__talk.say("This is a long description of the page that goes on and on.")')
    page.evaluate('__mic("description of the page that goes on", true)')   # his own voice / chatter: ignored
    assert page.evaluate('__cancelled') == 0
    n = len(requests)
    page.evaluate('__mic("roger", false)')
    assert page.evaluate('__cancelled') == 1, 'saying Roger stops him talking'
    page.evaluate("__mic(\"roger what's on this page echo\", true)")
    page.wait_for_function('__spoken.filter(t => t.startsWith("This is Cozy Threads")).length === 2', timeout=10000)
    assert len(requests) == n + 1, 'the interrupting command ran'
    page.evaluate('__talk.say("Say Roger, then what you want.")')   # a line that says his name...
    page.evaluate('__mic("roger", false)')
    assert page.evaluate('__cancelled') == 1, '...can not be cut off by his own voice'
    page.evaluate('speechSynthesis.speak = u => { __spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 0); }; 0')

    page.evaluate('__talk.hear("roger stop echo")')
    assert page.evaluate('!window.__talk'), 'saying stop closes the agent'
    assert not errors, errors
    assert not mock_errors, mock_errors
    assert len(requests) == 7, len(requests)
    for line in ['Chose L for Size.', 'Clicked Add to cart.', 'Typed SAVE10 into Promo code.', 'Done.', 'Goodbye.']:
        assert line in spoken(), f'should say {line!r}; said {spoken()}'
    print('ok')
