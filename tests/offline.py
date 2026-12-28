"""End-to-end tests. Only use a production build configured for demo-note emulators."""
import os
import json
from tempfile import TemporaryDirectory
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

URL = 'http://127.0.0.1:3111'
email = 'offline-' + uuid4().hex + '@example.test'
password = uuid4().hex
errors = []
expect.set_options(timeout=18000)


def page_for(ctx):
    # Refuse to run sign-up against any real Firebase endpoint.
    ctx.route('https://**/*', lambda route: route.abort())
    page = ctx.new_page()
    page.set_default_timeout(18000)
    page.add_init_script("""window.addEventListener("note-sync-error", e => console.error(e.detail.error.message))""")
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('console', lambda msg: print('Console error:', msg.text[:140])
            if msg.type == 'error' and 'ERR_INTERNET_DISCONNECTED' not in msg.text else None)
    return page


def sign_in(page, signup=False):
    page.goto(URL + ('/signup' if signup else '/login'))
    page.wait_for_function('() => !!navigator.serviceWorker.controller')
    page.locator('#email').fill(email)
    page.locator('#password').fill(password)
    page.locator('button[type=submit]').click()
    expect(page.locator('h1')).to_have_text('Scratch')
    expect(page.locator('.tiptap')).to_be_visible()


def replace(page, text):
    editor = page.locator('.tiptap')
    editor.click()
    page.keyboard.press('Control+a')
    page.keyboard.type(text)


def tab(page, label):
    page.locator('nav').get_by_text(label, exact=True).click()


def stored(page, store):
    return page.evaluate("""async name => {
      const db = await new Promise(res => indexedDB.open('notes-db').onsuccess = e => res(e.target.result));
      const rows = await new Promise(res => db.transaction(name).objectStore(name).getAll().onsuccess = e => res(e.target.result));
      db.close();
      return rows;
    }""", store)


def synced(page):
    expect(page.get_by_role('status').first).to_have_text('Synced')


def run(pw, profile):
    options = {'headless': True}
    if os.environ.get('TEST_BROWSER'):
        options['executable_path'] = os.environ['TEST_BROWSER']
    browser = pw.chromium.launch(**options)
    desktop = browser.new_context()
    phone_params = dict(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    phone = pw.chromium.launch_persistent_context(profile, **phone_params, **options)
    a, b = page_for(desktop), page_for(phone)
    try:
        sign_in(a, signup=True)
        replace(a, 'The last keystroke!')
        tab(a, 'Now')
        expect(a.locator('h1')).to_have_text('Now')
        tab(a, 'Scratch')
        expect(a.locator('.tiptap')).to_have_text('The last keystroke!')
        synced(a)
        assert len(stored(a, 'notes')) == 4
        assert not stored(a, 'syncQueue')
        print('PASS empty note, immediate tab switch and durable upload')
        sign_in(b)
        expect(b.locator('.tiptap')).to_have_text('The last keystroke!')
        replace(b, 'Phone -> desktop')
        expect(a.locator('.tiptap')).to_have_text('Phone -> desktop')
        replace(a, 'Desktop -> phone')
        expect(b.locator('.tiptap')).to_have_text('Desktop -> phone')
        synced(a)
        print('PASS two independent sessions, live in both directions')
        phone.set_offline(True)
        tab(b, 'Now')
        expect(b.locator('h1')).to_have_text('Now')
        replace(b, 'Offline text.')
        tab(b, 'Short')
        expect(b.locator('h1')).to_have_text('Short-Term')
        tab(b, 'Long')
        expect(b.locator('h1')).to_have_text('Long-term')
        tab(b, 'Now')
        expect(b.locator('.tiptap')).to_have_text('Offline text.')
        expect(b.get_by_role('status').first).to_have_text('On device')
        assert len(stored(b, 'syncQueue')) == 1
        print('PASS offline navigation to previously unopened notes')
        phone.close()
        phone = pw.chromium.launch_persistent_context(profile, offline=True, **phone_params, **options)
        b = page_for(phone)
        b.goto(URL + '/my-notebook/now')
        expect(b.locator('.tiptap')).to_have_text('Offline text.')
        b.get_by_role('button', name='Create new note', exact=True).first.click()
        expect(b.locator('h1')).to_have_text('Note')
        replace(b, 'Made offline!')
        b.locator('h1').click()
        b.locator('input[type=text]').first.fill('Travel list')
        b.locator('input[type=text]').first.press('Enter')
        expect(b.locator('h1')).to_have_text('Travel list')
        expect(b.get_by_role('status').first).to_have_text('On device')
        b.reload()
        expect(b.locator('.tiptap')).to_have_text('Made offline!')
        expect(b.locator('h1')).to_have_text('Travel list')
        assert len(stored(b, 'syncQueue')) == 2
        print('PASS browser process restart offline, create, edit, rename and reload')
        phone.set_offline(False)
        synced(b)
        tab(a, 'Now')
        expect(a.locator('.tiptap')).to_have_text('Offline text.')
        tab(a, 'All Notes')
        expect(a.get_by_text('Travel list', exact=True)).to_have_count(1)
        a.get_by_text('Travel list', exact=True).click()
        expect(a.locator('.tiptap')).to_have_text('Made offline!')
        b.wait_for_function('''async () => {
          const db = await new Promise(res => indexedDB.open('notes-db').onsuccess = e => res(e.target.result));
          const rows = await new Promise(res => db.transaction('syncQueue').objectStore('syncQueue').count().onsuccess = e => res(e.target.result));
          db.close();
          return rows === 0;
        }''')
        print('PASS queued notes reached second device with no duplicate')
        phone.set_offline(True)
        replace(b, 'Unsynced edit from phone')
        expect(b.get_by_role('status').first).to_have_text('On device')
        replace(a, 'Desktop changed the original')
        synced(a)
        phone.set_offline(False)
        expect(b.locator('.tiptap')).to_have_text('Desktop changed the original')
        tab(a, 'All Notes')
        copy = a.get_by_text('Travel list (conflict copy', exact=False)
        expect(copy).to_have_count(1)
        copy.click()
        expect(a.locator('.tiptap')).to_have_text('Unsynced edit from phone')
        assert not stored(b, 'syncQueue')
        print('PASS concurrent edits preserved as original and one conflict copy')
        phone.set_offline(True)
        b.goto(URL + '/')
        expect(b.locator('h1')).to_have_text('Scratch')
        expect(b.locator('.tiptap')).to_have_text('Desktop -> phone')
        replace(b, 'Keep my latest sentence')
        expect(b.get_by_role('status').first).to_have_text('On device')
        tab(b, 'More')
        expect(b.get_by_text('Download Backup', exact=True)).to_be_visible()
        with b.expect_download() as export:
            b.get_by_text('Download Backup', exact=True).click()
        data = json.loads(export.value.path().read_text())
        assert data['pending'][0]['data']['contentPlain'] == 'Keep my latest sentence'
        assert len(data['notebooks'][0]['notes']) == 6
        print('PASS offline home launch and JSON backup includes device edits')
        phone.set_offline(False)
        b.get_by_text('Sync Now', exact=True).click()
        tab(a, 'Scratch')
        expect(a.locator('.tiptap')).to_have_text('Keep my latest sentence')
        expect(b.get_by_text('All changes saved', exact=True)).to_be_visible()
        b.get_by_text('Sign Out', exact=True).click()
        expect(b.locator('#email')).to_be_visible()
        b.goto(URL + '/my-notebook/now')
        expect(b.locator('#email')).to_be_visible()
        b.locator('#email').fill(email)
        b.locator('#password').fill(password)
        b.locator('button[type=submit]').click()
        expect(b.locator('h1')).to_have_text('Now')
        expect(b.locator('.tiptap')).to_have_text('Offline text.')
        print('PASS manual sync, sign out, sign back in through saved shortcut')
        # Append a real editor change exactly as the preceding upload starts.
        b.evaluate('''() => window.addEventListener('note-syncing', () => {
          const editor = document.querySelector('.tiptap');
          editor.focus();
          const selection = getSelection();
          selection.selectAllChildren(editor);
          selection.collapseToEnd();
          document.execCommand('insertText', false, ' revised');
        }, {once: true})''')
        replace(b, 'Draft')
        tab(a, 'Now')
        expect(a.locator('.tiptap')).to_have_text('Draft revised')
        synced(b)
        assert not stored(b, 'syncQueue')
        print('PASS edit arriving while an older upload is in flight')
        phone.set_offline(True)
        replace(b, 'Belongs only to the first account')
        expect(b.get_by_role('status').first).to_have_text('On device')
        original = stored(b, 'syncQueue')[0]
        # Use the demo sign-up form to switch local Firebase identities.
        phone.set_offline(False)
        b.goto(URL + '/signup')
        b.locator('#email').fill('second-' + email)
        b.locator('#password').fill(password)
        b.locator('button[type=submit]').click()
        expect(b.locator('h1')).to_have_text('Scratch')
        tab(b, 'Now')
        expect(b.locator('.tiptap')).to_have_text('')
        assert original['data']['userId'] != stored(b, 'auth')[0]['userId']
        replace(b, 'Second account')
        synced(b)
        expect(a.locator('.tiptap')).not_to_have_text('Second account')
        tab(b, 'More')
        b.get_by_text('Sign Out', exact=True).click()
        expect(b.locator('#email')).to_be_visible()
        sign_in(b)
        tab(b, 'Now')
        expect(b.locator('.tiptap')).to_have_text('Belongs only to the first account')
        expect(a.locator('.tiptap')).to_have_text('Belongs only to the first account')
        synced(b)
        print('PASS separate account on a shared device and recovery after switching back')
        assert not errors, errors
    except Exception:
        for page in [a, b]:
            if not page.is_closed():
                print(page.url, page.locator('body').inner_text()[:450], errors[:3], [(row['data']['title'],row['create']) for row in stored(page,'syncQueue')])
        raise
    finally:
        phone.close()
        browser.close()


if __name__ == '__main__':
    with sync_playwright() as playwright, TemporaryDirectory() as folder:
        run(playwright, folder)
