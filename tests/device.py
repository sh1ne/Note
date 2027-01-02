"""Trusted-device, backup and disaster drills for the isolated demo project."""
import base64
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from offline import (URL, email, errors, fresh_reader, idle_lock, page_for, password, phrase,
                     photos, replace, sign_in, synced, tab, unlock)

def device(browser, name):
    ctx = browser.new_context(has_touch=True, is_mobile=True, viewport={'width':402, 'height':874})
    ctx.add_init_script('Object.defineProperty(navigator,"standalone",{value:true})')
    p = page_for(ctx)
    try:
        sign_in(p)
        synced(p)
        idle_lock(p)
        p.locator('[name=remember]').check()
        unlock(p)
        synced(p)
        idle_lock(p)
        expect(p.locator('.tiptap')).to_be_visible()
        q = page_for(ctx)
        q.goto(URL + '/base/now')
        synced(q)
        expect(q.locator('h1')).to_have_text('Now')
        expect(q.locator('[name=phrase]')).to_have_count(0)
        assert q.evaluate("""async () => {
          const db = await new Promise(r => indexedDB.open('noter-device').onsuccess=e=>r(e.target.result));
          const item = await new Promise(r => db.transaction('devices').objectStore('devices')
              .get('noter-demo-owner').onsuccess=e=>r(e.target.result));
          db.close();
          return item.device.extractable === false && item.box.byteLength===48 && !item.key && !item.phrase;
        }""")
        assert phrase not in q.evaluate('JSON.stringify(localStorage)')
        tab(q, 'More')
        q.get_by_text('Backup', exact=True).click()
        q.get_by_text('Check saved passphrase', exact=True).click()
        field = q.get_by_label('Saved passphrase', exact=True)
        for value, result in [('not the phrase', 'Could not verify.'), (phrase, '✓ Passphrase verified')]:
            field.fill(value)
            q.get_by_role('button', name='Check passphrase', exact=True).click()
            expect(q.get_by_text(result, exact=False)).to_be_visible()
            expect(field).to_have_value('')
        q.get_by_text('Check saved passphrase', exact=True).click()
        tab(q, 'Long')
        expect(q.locator('h1')).to_have_text('Long-term')
        ctx.set_offline(True)
        expect(q.get_by_role('status').first).to_have_text('Saved here · Offline')
        idle_lock(q)
        expect(q.locator('.tiptap')).to_be_visible()
        if name == 'Chromium':
            # Playwright WebKit rejects new navigation in offline mode before
            # the service worker can run. Test a cold offline launch in Chromium.
            offline = page_for(ctx)
            offline.goto(URL+'/base/now')
            expect(offline.locator('.tiptap')).to_be_visible()
        ctx.set_offline(False)
        synced(q)
        tab(q,'More')
        q.get_by_text('Sign Out', exact=True).click()
        expect(q.locator('#email')).to_be_visible()
        expect(p.locator('.tiptap')).to_have_count(0)
        assert not q.evaluate("Object.keys(localStorage).some(k=>k.startsWith('noter:trusted:'))")
        q.locator('#email').fill(email)
        q.locator('#password').fill(password)
        q.locator('button[type=submit]').click()
        expect(q.locator('[name=phrase]')).to_be_visible()
        expect(q.locator('.tiptap')).to_have_count(0)
        print('PASS',name,'trusted resume, idle, offline, passphrase check, cross-tab logout and fresh login')
    except:
        for page in ctx.pages:
            print(page.url, page.locator('body').inner_text()[:150])
        raise
    finally:
        ctx.close()

def drill(p, browser):
    replace(p,'Belongs only to the first account')
    synced(p)
    image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
    for n in range(4):
        with p.expect_file_chooser() as pick:
            p.get_by_role('button',name='Insert Image',exact=True).click()
        pick.value.set_files({'name':'test.png','mimeType':'image/png','buffer':image})
        p.locator('[data-size="150px"]').click()
        photos(p,n+1)
        synced(p)
    p.reload()
    unlock(p)
    synced(p)
    tab(p, 'More')
    p.locator('summary').filter(has_text='Backup').click()
    expect(p.locator('.backup-date').first).to_be_visible()
    verify = p.get_by_role('button', name='Verify latest backup')
    verify.click()
    expect(p.get_by_text('✓ Backup verified',exact=True)).to_be_visible()
    # Simulate an outage. Only the Wrangler CLI and static reader are available.
    p.context.set_offline(True)
    with TemporaryDirectory() as root:
        script = Path('scripts/recover.mjs').resolve()
        subprocess.run(['node',str(script),'NOTER_BACKUPS',os.environ['NOTER_KV_TEST_STATE']],
                       cwd=root,check=True)
        data = json.loads(next(Path(root).glob('Noter-*.json')).read_text())
        fresh_reader(browser, data)
        print('PASS owner recovery from local KV without Firebase, no production access')
    p.context.set_offline(False)
    tab(p, "Scratch")
    synced(p)
    url = 'http://127.0.0.1:8080/v1/projects/demo-note/databases/(default)/documents/noterPictures'
    headers = {'Authorization':'Bearer owner'}
    record = p.request.get(url,headers=headers).json()['documents'][0]
    target = url + '/' + record['name'].split('/')[-1]
    assert p.request.delete(target,headers=headers).ok
    try:
        p.reload()
        unlock(p)
        warning=p.get_by_text('Couldn’t verify a photo on Firebase.', exact=False)
        expect(warning).to_be_visible()
    finally:
        assert p.request.patch(target,headers=headers,data={'fields':record['fields']}).ok
    p.get_by_role('button', name='Check again', exact=True).click()
    expect(warning).to_have_count(0)
    print('PASS automatic photo audit catches missing server image despite cache, clears after repair')
    tab(p, 'Long')
    expect(p.locator('h1')).to_have_text('Long-term')
    p.context.set_offline(True)
    replace(p, 'Delayed backup')
    expect(p.get_by_role('status').first).to_have_text('Saved here · Offline')
    p.evaluate("""() => {
      const key='noter:backup-pending:noter-demo-owner';
      if(!localStorage.getItem(key)) throw Error('Missing timer');
      localStorage.setItem(key,String(Date.now()-660000));
    }""")
    p.reload()
    unlock(p)
    alert = p.get_by_text('Recent changes still need', exact=False)
    expect(alert).to_be_visible()
    p.context.set_offline(False)
    synced(p)
    expect(alert).to_have_count(0)
    expect(p.locator('.tiptap')).to_have_text('Delayed backup')
    print('PASS overdue edits warn after offline restart and clear after confirmed backup')

def capacity(p):
    # Simulate size metadata on both list reads and new upload receipts. Never upload a
    # 33 MiB archive or touch a real account to exercise the warning.
    def near_limit(route):
        response=route.fetch()
        if not response.ok:
            return route.fulfill(response=response)
        data=response.json()
        rows=data if isinstance(data,list) else [data]
        if rows: rows[0]['bytes']=33*1024*1024
        route.fulfill(response=response,json=data)
    p.route('**/api/backup',near_limit)
    p.reload()
    unlock(p)
    warning=p.get_by_text('Backup 82% full.',exact=False)
    expect(warning).to_be_visible()
    tab(p,'More')
    p.locator('summary').filter(has_text='Backup').click()
    expect(p.get_by_text('Latest backup uses 82%',exact=False)).to_be_visible()
    p.unroute('**/api/backup',near_limit)
    p.reload()
    unlock(p)
    tab(p,'Now')
    synced(p)
    expect(warning).to_have_count(0)
    # Exercise the real note field with offline test text. A failed oversize
    # edit must preserve the previous saved draft and recover on shortening.
    p.context.set_offline(True)
    try:
        editor=p.locator('.tiptap')
        editor.focus()
        p.keyboard.press('Control+a')
        p.keyboard.insert_text('x ' * 150000)
        note_warning=p.get_by_text('Continue in a new note soon.',exact=False)
        expect(note_warning).to_be_visible()
        expect(p.get_by_role('status').first).to_have_text('Saved here · Offline')
        p.keyboard.insert_text('x ' * 50000)
        expect(p.get_by_text('Note too large to save.',exact=False)).to_be_visible()
        expect(p.get_by_role('status').first).not_to_have_text('Synced: Firebase')
        replace(p,'A smaller note')
        expect(note_warning).to_have_count(0)
        expect(p.get_by_text('Note too large to save.',exact=False)).to_have_count(0)
    finally:
        p.context.set_offline(False)
    synced(p)
    expect(p.locator('.tiptap')).to_have_text('A smaller note')
    print('PASS backup capacity, large note, oversized edit, shortening and resync')


if __name__ == '__main__':
    assert os.environ['GCLOUD_PROJECT']=='demo-note' and os.environ['NOTER_KV_TEST_STATE']
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(executable_path=os.environ.get('TEST_BROWSER') or None)
        desktop = page_for(chrome.new_context())
        sign_in(desktop,signup=True)
        synced(desktop)
        webkit = pw.webkit.launch()
        device(webkit,'WebKit')
        webkit.close()
        device(chrome,'Chromium')
        drill(desktop,chrome)
        capacity(desktop)
        chrome.close()
        assert not errors,errors
