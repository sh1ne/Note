"""End-to-end tests. Only use a production build configured for demo-note emulators."""
import os
import json
from tempfile import TemporaryDirectory
from pathlib import Path
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

URL = 'http://127.0.0.1:3111'
email = 'owner@example.test'
password = 'local-emulator-only'
phrase = 'Disposable test only ' + uuid4().hex
errors = []
expect.set_options(timeout=18000)


def page_for(ctx):
    # Refuse to run sign-up against any real Firebase endpoint.
    ctx.route('https://**/*', lambda route: route.abort())
    page = ctx.new_page()
    page.set_default_timeout(18000)
    page.add_init_script("""Object.defineProperty(navigator,'share',{value:async data=>{window.testShare=data}});
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async data=>{window.testCopy=data}}});
      window.addEventListener("note-sync-error", e => console.error(e.detail.error.message))""")
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('console', lambda msg: print('Console error:', msg.text[:140])
            if msg.type == 'error' and 'ERR_INTERNET_DISCONNECTED' not in msg.text else None)
    return page


def unlock(page, setup=False, wrong=False):
    field = page.locator('[name=phrase]')
    if wrong:
        field.fill('incorrect passphrase')
        page.locator('button[type=submit]').click()
        expect(page.locator('p[role=alert]')).to_contain_text('Could not unlock')
        expect(page.locator('.tiptap')).to_have_count(0)
    field.fill(phrase)
    if setup:
        page.locator('[name=confirm]').fill(phrase)
    page.locator('button[type=submit]').click()
    expect(field).to_have_count(0)


def sign_in(page, signup=False):
    page.goto(URL + ('/signup' if signup else '/login'))
    page.wait_for_function('() => !!navigator.serviceWorker.controller')
    expect(page.get_by_text('Sign up', exact=True)).to_have_count(0)
    page.locator('#email').fill(email)
    page.locator('#password').fill(password)
    page.locator('button[type=submit]').click()
    unlock(page,setup=signup)
    expect(page.locator('h1')).to_have_text('Scratch')
    expect(page.locator('.tiptap')).to_be_visible()


def replace(page, text):
    editor = page.locator('.tiptap')
    # A center click can now open the photo viewer. Focus the editor itself.
    editor.focus()
    page.keyboard.press('Control+a')
    page.keyboard.type(text)


def tab(page, label):
    page.locator('nav').get_by_text(label, exact=True).click()


def stored(page, store):
    return page.evaluate("""async name => {
      const db = await new Promise(res => indexedDB.open('noter-v1-noter-demo-owner').onsuccess = e => res(e.target.result));
      const rows = await new Promise(res => db.transaction(name).objectStore(name).getAll().onsuccess = e => res(e.target.result));
      db.close();
      return rows;
    }""", store)


def synced(page):
    expect(page.get_by_role('status').first).to_have_text('Synced: Firebase')


def decode_backup(page,data,label="export"):
    return page.evaluate("""async ([data,phrase,label])=>{
      const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
      const enc=new TextEncoder();
      const base=await crypto.subtle.importKey('raw',enc.encode(phrase),'PBKDF2',false,['deriveKey']);
      const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:un64(data.header.salt),iterations:600000},
        base,{name:'AES-GCM',length:256},false,['decrypt']);
      const [iv,cipher]=data.box.split('.');
      return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({
        name:'AES-GCM',iv:un64(iv),additionalData:enc.encode('noter:v1:'+data.uid+':'+label)},key,un64(cipher))));
    }""",[data,phrase,label])


def photos(page,count):
    expect(page.locator('.tiptap img:not(.ProseMirror-separator)')).to_have_count(count)
    page.wait_for_function('''count=>{const nodes=[...document.querySelectorAll('.tiptap img:not(.ProseMirror-separator)')];
      return nodes.length===count && nodes.every(img=>img.complete && img.naturalWidth>0 && img.src.startsWith("blob:"))}''',arg=count)

def automatic_backup(page):
    if not os.getenv('PAGES_TEST_BIN'):
        return
    api=URL+'/api/backup'
    assert page.request.get(api).status==401
    assert page.request.post(api,data={}).status==401
    assert page.request.delete(api).status==405
    assert page.request.get(api,headers={'Origin':'https://example.test'}).status==403
    token=page.request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',
        data={'email':'second@example.test','password':password,'returnSecureToken':True}).json()['idToken']
    other={'Authorization':'Bearer '+token}
    assert page.request.get(api, headers=other).status==401
    assert page.request.post(api, headers=other, data={}).status==401
    page.goto(URL+'/base/now')
    unlock(page)
    synced(page)
    # Continued sync notifications used to keep moving the timer into the future.
    page.evaluate("window.burst=setInterval(()=>window.dispatchEvent(new Event('note-synced')), 400)")
    tab(page,'More')
    page.locator('summary').filter(has_text='Backup').click()
    latest=page.locator('.backup-date').first
    expect(latest).to_be_visible()
    page.evaluate("clearInterval(window.burst)")
    expect(page.get_by_text('Download Backup',exact=True)).to_have_count(0)
    expect(page.get_by_text('Back up now',exact=True)).to_have_count(0)
    verify = page.get_by_role('button',name='Verify latest backup')
    verify.click()
    expect(page.get_by_text('✓ Backup verified',exact=True)).to_be_visible()
    # A corrupt download must never get a positive result. Verification must
    # leave the existing copy and current editor untouched.
    page.route('**/api/backup?id=*',lambda r:r.fulfill(status=200,content_type='application/json',body='{}'))
    verify.click()
    expect(page.get_by_text('Couldn’t verify this backup.',exact=False)).to_be_visible()
    expect(page.get_by_text('✓ Backup verified',exact=True)).to_have_count(0)
    page.unroute('**/api/backup?id=*')
    verify.click()
    expect(page.get_by_text('✓ Backup verified',exact=True)).to_be_visible()
    print('PASS latest archive verified against Firebase and damaged download rejected')
    # Inspect an emulator backup through the authenticated read API.
    token=page.request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',
        data={'email':email,'password':password,'returnSecureToken':True}).json()['idToken']
    owner={'Authorization':'Bearer '+token}
    versions=page.request.get(api, headers=owner).json()
    raw=page.request.get(api+'?id='+versions[0]['id'],headers=owner).text()
    assert 'Belongs only' not in raw and phrase not in raw and 'noter-photo:' not in raw
    exported=decode_backup(page,json.loads(raw))
    assert len(exported['pictures'])==4 and not exported['missing']
    assert not exported['pending'] and exported['notebooks']
    assert all(not n.get('deletedAt') for book in exported['notebooks'] for n in book['notes'])
    with page.expect_download() as download:
        page.get_by_role('button',name='Save encrypted copy',exact=True).click()
    local=download.value.path().read_text()
    assert 'Belongs only' not in local and phrase not in local and 'noter-photo:' not in local
    recovered=decode_backup(page,json.loads(local))
    assert recovered['pictures']==exported['pictures'] and recovered['notebooks']==exported['notebooks']
    assert versions==page.request.get(api,headers=owner).json()
    print('PASS continuous sync signals, independent encrypted copy with photos and unchanged rotation')
    print('PASS automatic Cloudflare backup, authenticated recovery, four photos, guest and second account denied')
    return json.loads(raw)

def fresh_reader(browser, data):
    # Start with no Noter profile, credentials, network, cached notes or pictures.
    context = browser.new_context(offline=True, service_workers='block')
    try:
        reader = context.new_page()
        reader.goto(Path('public/recover.html').resolve().as_uri())
        reader.locator('#backup').set_input_files({
            'name':'test.json', 'mimeType':'application/json', 'buffer':json.dumps(data).encode()})
        reader.locator('#phrase').fill('wrong passphrase')
        reader.locator('#read').click()
        expect(reader.locator('#status')).to_contain_text('Could not open')
        expect(reader.locator('article')).to_have_count(0)
        reader.locator('#phrase').fill(phrase)
        reader.locator('#read').click()
        expect(reader.locator('#status')).to_contain_text('4 pictures')
        expect(reader.locator('main img')).to_have_count(4)
        expect(reader.locator('main')).to_contain_text('Belongs only to the first account')
        reader.locator('main img').evaluate_all('imgs => Promise.all(imgs.map(i => i.decode()))')
        reader.locator('#lock').click()
        expect(reader.locator('#reader')).to_be_visible()
        expect(reader.locator('article')).to_have_count(0)
        print('PASS fresh offline profile rejected wrong passphrase, recovered text and decoded four photos')
    finally:
        context.close()


def restore_test(a, b, copy):
    if not os.getenv('PAGES_TEST_BIN'):
        return
    api=URL+'/api/backup'
    token=b.request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',
        data={'email':email,'password':password,'returnSecureToken':True}).json()['idToken']
    owner={'Authorization':'Bearer '+token}
    originals=b.request.get(api,headers=owner).json()
    version=next(v for v in originals if b.request.get(api+'?id='+v['id'],headers=owner).json()['box']==copy['box'])
    tab(a,'Now')
    tab(b,'Now')
    replace(b,'Edited after the backup')
    synced(b)
    expect(a.locator('.tiptap')).to_have_text('Edited after the backup')
    b.get_by_role('button', name='Create new note',exact=True).click()
    expect(b.locator('h1')).to_have_text('Note')
    replace(b,'Created later')
    synced(b)
    # Exercise a missing photo in the isolated demo project.
    pid=next(iter(decode_backup(b,copy)['pictures']))
    photo='http://127.0.0.1:8080/v1/projects/demo-note/databases/(default)/documents/noterPictures/'+pid
    assert b.request.delete(photo,headers=owner).ok
    b.route('**/api/backup', lambda route: route.fulfill(status=503,body='{}'))
    b.goto(URL+'/base/now')
    unlock(b)
    synced(b)
    warning=b.get_by_text('Backup failed. Check More → Backup.',exact=True)
    expect(warning).to_be_visible()
    synced(b)
    tab(b,'More')
    b.locator('summary').filter(has_text='Backup').click()
    again=b.get_by_role('button',name='Back up now',exact=True)
    expect(again).to_be_visible()
    b.unroute('**/api/backup')
    again.click()
    rows=b.locator('.backup-date')
    expect(rows.first).to_be_visible()
    expect(warning).to_have_count(0)
    expect(again).to_have_count(0)
    versions=b.request.get(api,headers=owner).json()
    # A safety copy can move a row down between the failed attempt and
    # retry. Keep the user's chosen date rather than its former position.
    index=next(i for i,v in enumerate(versions) if v['id']==version['id'])
    date=rows.nth(index).inner_text().split('›')[0].strip()
    selected=rows.filter(has_text=date)
    selected.click()
    dialog=b.get_by_role('dialog',name='Restore this backup?')
    expect(dialog).to_contain_text('Trash')
    dialog.get_by_role('button',name='Cancel').click()
    expect(a.locator('.tiptap')).to_have_text('Edited after the backup')
    replace(a,'Safety copy must contain this')
    synced(a)
    def block_write(route):
        if route.request.method=='POST': route.fulfill(status=503,body='{}')
        else: route.continue_()
    b.route('**/api/backup',block_write)
    selected.click()
    dialog.get_by_role('button',name='Restore',exact=True).click()
    expect(b.get_by_text('Restore could not be confirmed',exact=False)).to_be_visible()
    expect(a.locator('.tiptap')).to_have_text('Safety copy must contain this')
    b.unroute('**/api/backup')
    selected.click()
    dialog.get_by_role('button',name='Restore',exact=True).click()
    expect(b.get_by_text('Backup restored',exact=True)).to_be_visible()
    expect(a.locator('.tiptap')).to_have_text('Belongs only to the first account')
    photos(a,4)
    assert b.request.get(photo,headers=owner).ok
    versions=b.request.get(api,headers=owner).json()
    before=decode_backup(b,b.request.get(api+'?id='+versions[0]['id'],headers=owner).json())
    assert any(n['contentPlain']=='Safety copy must contain this' for book in before['notebooks'] for n in book['notes'])
    tab(b,'All Notes')
    expect(b.get_by_text('Travel list',exact=True)).to_be_visible()
    tab(b,'More')
    b.get_by_role('button',name='Trash',exact=True).click()
    expect(b.get_by_title('Restore note')).to_have_count(1)
    b.get_by_role('button',name='✕',exact=True).click()
    print('PASS dated restore, retry, cancel, blocked safety write, recovery copy, purged note, missing photo, newer note in Trash and cross-device update')


def photo_viewer(page):
    picture=page.locator('.tiptap img:not(.ProseMirror-separator)').first
    preview=page.get_by_role('dialog',name='Photo preview')
    original=picture.get_attribute('src')
    # Simulate a finger starting to scroll a picture, then an intentional hold.
    start={'pointerId':5,'isPrimary':True,'pointerType':'touch','clientX':70,'clientY':200,'button':0}
    picture.dispatch_event('pointerdown',start)
    picture.dispatch_event('pointermove',{**start,'clientY':155})
    page.wait_for_timeout(480)
    expect(preview).to_have_count(0)
    picture.dispatch_event('pointerup',start)
    picture.dispatch_event('pointerdown',start)
    expect(preview).to_be_visible()
    picture.dispatch_event('pointerup',start)
    expect(preview.locator('img')).to_have_attribute('src',original)
    preview.get_by_role('button',name='Fit',exact=True).click()
    before=preview.locator('img').bounding_box()
    preview.get_by_role('button',name='Zoom in',exact=True).click()
    expect(preview.get_by_role('button',name='Fit',exact=True)).to_be_visible()
    assert preview.locator('img').bounding_box()['width']>1.9*before['width']
    preview.get_by_role('button',name='Fit',exact=True).click()
    preview.get_by_role('button',name='Close photo').click()
    expect(preview).to_have_count(0)
    expect(picture).to_have_attribute('src',original)
    assert not stored(page,'syncQueue')
    picture.hover()
    page.mouse.down()
    try:
        expect(preview).to_be_visible()
    finally:
        page.mouse.up()
    page.keyboard.press('Escape')
    expect(preview).to_have_count(0)
    print('PASS photo hold, drag cancellation, zoom, fit and close without editing')
    # A single tap or click opens the existing photo, never a resized copy.
    picture.tap()
    expect(preview).to_be_visible()
    page.keyboard.press('Space')
    expect(preview).to_be_visible()
    stage=preview.locator('img')
    expect(stage).to_have_attribute('src',original)
    preview.get_by_role('button',name='Fit',exact=True).tap()
    fit=stage.bounding_box()['width']
    panel=stage.locator('..')
    def touch(event,pid,x):
        panel.dispatch_event(event,{'pointerId':pid,'pointerType':'touch','clientX':x,'clientY':200,'button':0})
    touch('pointerdown',10,100)
    touch('pointerdown',11,175)
    touch('pointermove',11,250)
    touch('pointerup',10,100)
    touch('pointerup',11,250)
    assert stage.bounding_box()['width']>fit*1.9
    preview.get_by_role('button',name='Zoom out').tap()
    assert abs(stage.bounding_box()['width']-fit)<1
    preview.get_by_role('button',name='Select',exact=True).tap()
    expect(preview).to_have_count(0)
    expect(page.locator('img.ProseMirror-selectednode')).to_have_count(1)
    page.keyboard.press('ArrowRight')
    picture.click()
    expect(preview).to_be_visible()
    preview.get_by_role('button',name='Fit',exact=True).tap()
    box=panel.bounding_box()
    # Our square test photo is letterboxed on both portrait and desktop.
    # A tap on the photo and a drag over a black bar must keep the zoom open.
    x,y=box['width']/2,box['height']/2
    panel.tap(position={'x':x,'y':y})
    expect(preview).to_be_visible()
    mx,my=(8,y) if x>y else (x,8)
    page.mouse.move(box['x']+mx,box['y']+my)
    page.mouse.down()
    page.mouse.move(box['x']+mx+24,box['y']+my+18)
    page.mouse.up()
    expect(preview).to_be_visible()
    panel.tap(position={'x':mx,'y':my})
    expect(preview).to_have_count(0)
    expect(picture).to_have_attribute('src',original)
    assert not stored(page,'syncQueue')
    print('PASS photo single tap, pinch, zoom out, selection and mouse click without changes')
    print('PASS only a stationary tap outside the visible photo closes the preview')



def editing_controls(page):
    body=page.locator('.tiptap')
    before=body.inner_text()
    page.get_by_title('Select All',exact=True).tap()
    page.wait_for_function('text => String(getSelection()).trim() === text', arg=before, timeout=2000)
    undo=page.get_by_title('Undo',exact=True)
    redo=page.get_by_title('Redo',exact=True)
    expect(redo).to_be_disabled()
    expect(page.locator('.note-heading .note-actions button')).to_have_text(['Undo','Redo','Select All'])
    expect(page.locator('.notebook-header .history-action')).to_have_count(0)
    btns=[(page.get_by_title(title,exact=True),body.locator(tag)) for title,tag in
          [('Bold','strong'),('Italic','em'),('Underline','u'),('Strikethrough','s')]]
    for btn,tag in btns:
        btn.tap()
        expect(btn).to_have_attribute('aria-pressed','true')
        expect(tag).to_have_text(before)
    for btn,tag in reversed(btns):
        undo.tap()
        expect(tag).to_have_count(0)
        expect(btn).to_have_attribute('aria-pressed','false')
        expect(redo).to_be_enabled()
    for btn,tag in btns:
        redo.tap()
        expect(tag).to_have_text(before)
        expect(btn).to_have_attribute('aria-pressed','true')
    expect(redo).to_be_disabled()
    for btn,tag in btns:
        btn.tap()
        expect(tag).to_have_count(0)
        expect(btn).to_have_attribute('aria-pressed','false')
    # A fresh edit after Undo must invalidate the old Redo branch.
    undo.tap()
    expect(redo).to_be_enabled()
    btns[-1][0].tap()
    expect(redo).to_be_disabled()
    expect(body).to_have_text(before)
    page.get_by_title('Select All',exact=True).tap()
    page.keyboard.press('ArrowLeft')
    page.keyboard.press('Shift+ArrowRight')
    page.keyboard.press('Shift+ArrowRight')
    assert page.evaluate('String(getSelection())')==before[:2]
    page.get_by_title('Send text',exact=True).tap()
    expect(page.get_by_text('Email selection',exact=True)).to_be_visible()
    assert not page.evaluate("document.activeElement.isContentEditable || getSelection().toString().length>0")
    expect(page.get_by_role('button',name='Copy to Long')).to_be_visible()
    menu=page.locator('.send-menu')
    assert menu.evaluate("""el=>el.scrollWidth<=el.clientWidth && el.offsetHeight<160 &&
        [...el.querySelectorAll("button")].every(b=>b.offsetWidth>=43 && b.offsetHeight>=38)""")
    page.get_by_label('Dismiss panel').click(position={'x':5,'y':260})
    expect(body).to_have_text(before)
    synced(page)
    print('PASS Select All, four independent format states, rapid undo/redo, redo invalidation and selected text menu')


def verify_photo(page):
    proof=page.get_by_title('Verify note and photos on Firebase')
    proof.click()
    expect(proof).to_contain_text('Verified · 1 photo')
    # Only the disposable emulator. Take away the server picture while
    # the editor can still show it from this device's encrypted cache.
    root='http://127.0.0.1:8080/v1/projects/demo-note/databases/(default)/documents/noterPictures'
    headers={'Authorization':'Bearer owner'}
    docs=page.request.get(root,headers=headers).json()['documents']
    assert len(docs)==1
    url=root+'/'+docs[0]['name'].split('/')[-1]
    assert page.request.delete(url,headers=headers).ok
    try:
        proof.click()
        expect(proof).to_contain_text('Unverified')
        photos(page,1)
    finally:
        assert page.request.patch(url,headers=headers,data={'fields':docs[0]['fields']}).ok
    proof.click()
    expect(proof).to_contain_text('Verified · 1 photo')
    print('PASS verification rejects a cached photo missing from Firebase and accepts the restored copy')


def extended(a,b):
    import base64
    image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
    def upload(page, width):
        with page.expect_file_chooser() as pick:
            page.get_by_role('button',name='Insert Image',exact=True).click()
        pick.value.set_files({'name':'private-test.png','mimeType':'image/png','buffer':image})
        page.locator('[data-size="'+width+'"]').click()

    upload(a,'150px')
    photos(a,1)
    synced(a)
    photos(b,1)
    verify_photo(a)
    photo_viewer(b)
    assert b.locator('.tiptap img:not(.ProseMirror-separator)').first.evaluate('e=>e.style.width')=='150px'
    b.reload()
    unlock(b)
    photos(b,1)
    upload(b,'auto')
    photos(a,2)
    synced(b)
    b.context.set_offline(True)
    b.reload()
    unlock(b)
    photos(b,2)
    b.context.set_offline(False)
    synced(b)
    print('PASS photo picker, resize, second device, offline reopen and reverse upload')
    a.locator('.tiptap').click()
    a.keyboard.press('End')
    for type in ['paste','drop']:
        a.evaluate('''type=>{
          const dt=new DataTransfer(),canvas=document.createElement('canvas');
          const bytes=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0));
          dt.items.add(new File([bytes],'test.png',{type:'image/png'}));
          const e=type==='paste'?new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}):
            new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true});
          document.querySelector('.tiptap').dispatchEvent(e);
        }''',type)
        photos(a,3 if type=='paste' else 4)
        synced(a)
    photos(b,4)
    print('PASS pasting and dropping pictures and authenticated sync')
    if os.getenv('PAGES_TEST_BIN'):
        data=automatic_backup(b)
    else:
        b.context.set_offline(True)
        tab(b,'More')
        b.locator('summary').filter(has_text='Backup').click()
        with b.expect_download() as download:
            b.get_by_text('Download Backup',exact=True).click()
        data=json.loads(download.value.path().read_text())
        b.context.set_offline(False)
    exported=decode_backup(b,data)
    assert len(exported['pictures'])==4 and not exported['missing']
    fresh_reader(a.context.browser, data)
    tab(a,'Short')
    replace(a,'Format this line')
    a.keyboard.press('Control+a')
    for label,selector in [('Bold','strong'),('Italic','em'),('Underline','u'),('Strikethrough','s')]:
        a.get_by_title(label,exact=True).click()
        expect(a.locator('.tiptap '+selector)).to_be_visible()
    a.keyboard.press('ArrowRight')
    a.keyboard.press('Enter')
    a.keyboard.type('Check me')
    a.get_by_title('Task List',exact=True).click()
    a.locator('.tiptap input[type=checkbox]').check()
    synced(a)
    tab(b,'Short')
    expect(b.locator('.tiptap input[type=checkbox]')).to_be_checked()
    a.get_by_title('Find',exact=True).click()
    field=a.get_by_placeholder('Search in note...')
    field.fill('format')
    assert a.evaluate('CSS.highlights.get("note-match").size')==1
    field.press('Escape')
    a.get_by_title('Send text').click()
    for removed in ('Copy to Clipboard','Share via App','Export as Text File'):
        expect(a.get_by_text(removed,exact=False)).to_have_count(0)
    expect(a.get_by_text('Unencrypted text only')).to_have_count(0)
    a.keyboard.press('Escape')
    print('PASS bold, italic, underline, strikethrough, checklist sync, find and minimal send menu')
    tab(a,'All Notes')
    a.get_by_title('Search',exact=True).click()
    a.get_by_placeholder('Search notes...').fill('format this')
    expect(a.locator('.line-clamp-2').first).to_contain_text('Format this line')
    a.get_by_placeholder('Search notes...').fill('Travel list')
    a.get_by_text('Travel list',exact=True).click()
    assert 'travel-list' not in a.url
    a.get_by_title('Delete Note',exact=True).click()
    a.get_by_role('button',name='Delete',exact=True).click()
    tab(a,'More')
    a.get_by_role('button',name='Trash',exact=True).click()
    a.get_by_title('Restore note').click()
    expect(a.get_by_title('Restore note')).to_have_count(0)
    a.get_by_role('button',name='✕',exact=True).first.click()
    tab(a,'All Notes')
    expect(a.get_by_text('Travel list',exact=True)).to_be_visible()
    print('PASS search fixed and custom notes, private title URL, delete and restore')
    tab(a,'More')
    a.get_by_text('Appearance',exact=True).click()
    a.get_by_title('Purple',exact=True).click()
    expect(a.locator('html')).to_have_attribute('data-theme','purple')
    a.get_by_role('button',name='Large',exact=True).click()
    expect(a.locator('body')).to_have_attribute('data-font-size','large')
    a.get_by_text('Notebooks',exact=True).click()
    a.get_by_title('Create new notebook').click()
    a.get_by_placeholder('Enter notebook name').fill('Testing private notebook')
    a.get_by_role('button',name='Create',exact=True).click()
    book = a.get_by_role('link',name='Testing private notebook')
    expect(book).to_be_visible()
    book.locator('../..').get_by_title('Rename notebook').click()
    a.get_by_placeholder('Enter notebook name').fill('Renamed Test')
    a.get_by_role('button',name='Rename',exact=True).last.click()
    book=a.get_by_role('link',name='Renamed Test')
    expect(book).to_be_visible()
    book.locator('../..').get_by_title('Set as default').click()
    a.get_by_role('button',name='Set Default',exact=True).click()
    expect(book).to_contain_text('Default')
    a.goto(URL+'/base/now')
    unlock(a)
    expect(a.locator('h1')).to_have_text('Now')
    expect(a.locator('.tiptap')).to_have_text('')
    assert '/book-' in a.url and 'renamed' not in a.url
    expect(a.locator('html')).to_have_attribute('data-theme','purple')
    expect(a.locator('body')).to_have_attribute('data-font-size','large')
    print('PASS theme, font selection, create, rename, default notebook and Now shortcut')
    tab(a,'More')
    a.get_by_text('Notebooks',exact=True).click()
    old=a.get_by_role('link',name='My Notebook')
    old.locator('../..').get_by_title('Set as default').click()
    a.get_by_role('button',name='Set Default',exact=True).click()
    expect(old).to_contain_text('Default')
    book.locator('../..').get_by_title('Delete notebook').click()
    a.get_by_role('button',name='Delete',exact=True).last.click()
    expect(a.locator('h1')).to_have_text('Scratch')
    assert 'Testing private notebook' not in str(stored(a,'notebooks'))
    print('PASS notebook removal with default preserved')
    a.get_by_role('button',name='Create new note',exact=True).first.click()
    expect(a.locator('h1')).to_have_text('Note')
    upload(a,'100px')
    photos(a,1)
    synced(a)
    tab(a,'All Notes')
    a.wait_for_function('() => [...document.querySelectorAll("img")].some(e=>e.alt==="Note preview" && e.naturalWidth>0)')
    a.get_by_title('Search',exact=True).click()
    a.get_by_placeholder('Search notes...').fill('Format this')
    expect(a.get_by_title('Delete note',exact=True)).to_have_count(0)
    expect(a.locator('input[type=checkbox]')).to_have_count(0)
    print('PASS protected built-in notes in search and decoded list thumbnail')
    tab(a,'Long')
    replace(a,'List example')
    a.get_by_title('Bullet List').click()
    expect(a.locator('.tiptap ul')).to_be_visible()
    a.get_by_title('Undo',exact=True).click()
    expect(a.locator('.tiptap ul')).to_have_count(0)
    a.get_by_title('Redo',exact=True).click()
    expect(a.locator('.tiptap ul')).to_be_visible()
    a.get_by_title('Numbered List').click()
    expect(a.locator('.tiptap ol')).to_be_visible()
    for pos in ['Center','Right','Left']:
        a.get_by_title('Align '+pos).click()
        expect(a.locator('.tiptap p').first).to_have_css('text-align',pos.lower())
    synced(a)
    print('PASS list types, undo, redo, alignment and menu dismissal')
    tab(a,'All Notes')
    select=a.get_by_role('button',name='Select All',exact=True)
    expect(select).to_have_css('background-color','rgb(120, 225, 196)')
    expect(select).to_have_css('color','rgb(6, 40, 33)')
    assert select.bounding_box()['height']>=44
    select.click()
    a.get_by_role('button',name='Deselect All',exact=True).click()
    expect(a.get_by_role('button',name='Delete (3)',exact=True)).to_have_count(0)
    select.click()
    a.get_by_role('button',name='Delete (3)',exact=True).click()
    a.get_by_role('button',name='Delete',exact=True).click()
    expect(a.get_by_text('3 notes moved to Trash',exact=True)).to_be_visible()
    synced(a)
    expect(a.get_by_text('No notes yet.',exact=False)).to_be_visible()
    tab(a,'More')
    a.get_by_role('button',name='Trash',exact=True).click()
    expect(a.get_by_title('Restore note')).to_have_count(3)
    a.get_by_title('Permanently delete',exact=True).first.click()
    a.get_by_role('button',name='Delete Permanently',exact=True).click()
    expect(a.get_by_title('Restore note')).to_have_count(2)
    empty = a.get_by_role('button',name='Empty Trash',exact=True)
    title=a.get_by_role('heading',name='Trash (2)',exact=True).bounding_box()
    action=empty.bounding_box()
    assert action['x']>title['x'] and action['y']<=title['y']<action['y']+action['height']
    assert action['y']<a.get_by_title('Restore note').first.bounding_box()['y']
    empty.click()
    dialog = a.get_by_role('alertdialog')
    expect(dialog).to_contain_text('all 2 notes')
    expect(dialog).to_contain_text('cannot be undone')
    dialog.get_by_role('button',name='Cancel').click()
    expect(a.get_by_title('Restore note')).to_have_count(2)
    # A confirmation on one device must not remove a note restored from another.
    empty.click()
    tab(b,'More')
    b.get_by_role('button',name='Trash',exact=True).click()
    expect(b.get_by_title('Restore note')).to_have_count(2)
    b.get_by_title('Restore note').first.click()
    expect(b.get_by_title('Restore note')).to_have_count(1)
    b.get_by_role('button',name='✕',exact=True).click()
    dialog.get_by_role('button',name='Delete All Forever',exact=True).click()
    expect(a.get_by_text('Could not confirm every change.',exact=False)).to_be_visible()
    a.get_by_role('button',name='✕',exact=True).click()
    tab(a,'All Notes')
    expect(a.locator('input[type=checkbox]')).to_have_count(1)
    a.get_by_title('Delete note',exact=True).click()
    a.get_by_role('button',name='Delete',exact=True).click()
    expect(a.get_by_text('1 note moved to Trash',exact=True)).to_be_visible()
    tab(a,'More')
    a.get_by_role('button',name='Trash',exact=True).click()
    expect(a.get_by_title('Restore note')).to_have_count(2)
    empty.click()
    dialog.get_by_role('button',name='Delete All Forever',exact=True).click()
    expect(a.get_by_text('Trash is empty',exact=True)).to_be_visible()
    expect(empty).to_have_count(0)
    a.get_by_role('button',name='✕',exact=True).click()
    b.get_by_role('button',name='Trash',exact=True).click()
    expect(b.get_by_text('Trash is empty',exact=True)).to_be_visible()
    b.get_by_role('button',name='✕',exact=True).click()
    print('PASS bulk sync, Trash cancellation, stale confirmation, restore and empty on two devices')
    restore_test(a,b,data)
    a.evaluate('''()=>{const orig=Date.now;Date.now=()=>orig()+310000;document.dispatchEvent(new Event('visibilitychange'))}''')
    expect(a.locator('[name=phrase]')).to_be_visible()
    expect(a.get_by_placeholder('Search notes...')).to_have_count(0)
    print('PASS idle lock on return from background')



def idle_lock(page):
    expect(page.get_by_text('Lock notes',exact=True)).to_have_count(0)
    page.evaluate("""() => {
       const original = Date.now;
       Date.now = () => original()+301000;
       document.dispatchEvent(new Event('visibilitychange'));
       Date.now = original;
    }""")

def single_active(page,label):
    current=page.locator('nav button[aria-current="page"]')
    expect(current).to_have_count(1)
    expect(current.locator('span').last).to_have_text(label)
    colors=page.locator('nav .nav-destination').evaluate_all("buttons=>buttons.map(b=>getComputedStyle(b).backgroundColor)")
    assert sum(c!='rgba(0, 0, 0, 0)' for c in colors)==1, colors

def above_bar(page):
    gap=page.locator('[data-nav-buffer]').bounding_box()
    assert gap['height']>=17
    url=page.url
    for offset in (1, 7, gap['height']-1):
        for fraction in (0.08,0.215,0.57,0.93):
            page.touchscreen.tap(int(gap['width']*fraction),int(gap['y']+offset))
            assert not page.evaluate("document.activeElement.isContentEditable")
            assert page.url==url
    assert page.locator('nav button').first.evaluate("""b=>{
        const box=b.getBoundingClientRect(), ic=b.firstElementChild.getBoundingClientRect();
        const more=b.parentElement.lastElementChild, rect=more.getBoundingClientRect(), dots=more.firstElementChild.getBoundingClientRect(), word=more.lastElementChild.getBoundingClientRect();
        return ic.left+ic.width/2-box.left-box.width/2>=5 && rect.right-rect.width/2-dots.left-dots.width/2>=5 && rect.right-rect.width/2-word.left-word.width/2>=5;
    }""")
    print('PASS one selected tab, inset icons and non-editing strip')

def mobile_layout(page):
    expect(page.locator('time')).to_have_count(0)
    expect(page.locator('nav button')).to_have_count(7)
    original = page.viewport_size
    for width in (320, 375, 390, 430):
        page.set_viewport_size({'width':width,'height':812})
        # Wait for the viewport resize to reach the fixed navigation before measuring it.
        page.wait_for_function("""w => innerWidth === w && innerHeight === 812 &&
            Math.abs(document.querySelector('nav button').getBoundingClientRect().bottom - 812) < 1""",
            arg=width, timeout=2000)
        boxes = page.locator('nav button').evaluate_all('els=>els.map(el=>el.getBoundingClientRect().toJSON())')
        assert abs(boxes[0]['left']) < 1 and abs(boxes[-1]['right'] - width) < 1
        assert all(x['height'] >= 58 and abs(x['bottom'] - 812) < 1 for x in boxes)
        assert page.locator('nav').bounding_box()['height'] == 76
        assert page.locator('.editor-toolbar').evaluate('el=>el.scrollWidth<=el.clientWidth')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.set_viewport_size(original)
    initial = page.locator('h1').inner_text()
    for label in ['Now','Short','Long','Scratch','Short','Now' if initial == 'Now' else 'Scratch']:
        tab(page,label)
        single_active(page, label)
    above_bar(page)
    for label in ['Short','Now','Long','Scratch',initial]:
        btn=page.locator('nav').get_by_text(label, exact=True).locator('..')
        box=btn.bounding_box()
        page.touchscreen.tap(round(box['x']+box['width']/2),round(box['y']+4))
        single_active(page,label)
    print('PASS the extended top edges activate the intended tabs')
    top = page.locator('.tiptap').bounding_box()['y']
    for label in ('Send text','Find'):
        page.get_by_title(label,exact=True).tap()
        expect(page.get_by_label('Dismiss panel')).to_be_visible()
        page.touchscreen.tap(8,round(top+25))
        expect(page.get_by_label('Dismiss panel')).to_have_count(0)
        assert not page.evaluate("document.activeElement.isContentEditable")
        assert abs(page.locator('.tiptap').bounding_box()['y'] - top) < 2
    page.locator('.tiptap').tap(position={'x':10,'y':10})
    assert abs(page.locator('.tiptap').bounding_box()['y'] - top) < 2
    print('PASS compact phone nav at four widths, tap, Find and Share without editor jumps')

def caret_and_keyboard(page):
    page.get_by_role('button', name='Create new note', exact=True).first.tap()
    expect(page.locator('h1')).to_contain_text('Note')
    synced(page)
    custom=page.locator('h1').inner_text()
    single_active(page,custom)
    expect(page.locator('nav button')).to_have_count(8)
    expect(page.locator('nav button').nth(1)).to_have_attribute('aria-current','page')
    expect(page.locator('nav button').nth(2)).to_contain_text('Scratch')
    editor=page.locator('.tiptap')
    surface=page.locator('.writing-surface')
    async_status=page.get_by_role('status').first
    original=page.viewport_size
    top=editor.bounding_box()['y']
    def tap_bottom():
        box=surface.bounding_box()
        page.touchscreen.tap(int(box['width']*0.65),int(box['y']+box['height']-3))
        assert page.evaluate("document.activeElement.isContentEditable")
    for fraction in [0.3, 0.55, 0.8, 0.98]:
        box=surface.bounding_box()
        page.touchscreen.tap(int(box['width']*0.35), int(box['y']+box['height']*fraction))
        assert page.evaluate("document.activeElement.isContentEditable")
        editor.evaluate('e=>e.blur()')
    tap_bottom()
    page.keyboard.type('ABCD1234')
    expect(async_status).to_have_text('Sync pending')
    synced(page)
    assert abs(editor.bounding_box()['y']-top)<2
    # A click below text must append without a stray newline or another draft.
    editor.evaluate('e=>e.blur()')
    tap_bottom()
    page.keyboard.type('Z')
    expect(editor).to_have_text('ABCD1234Z')
    # Tap between D and 1, inside a single existing run of text.
    x,y=editor.evaluate("""e=>{
        const r=document.createRange();
        r.setStart(e.querySelector('p').firstChild,4);
        r.collapse(true);
        const b=r.getBoundingClientRect();
        return [b.x,b.y+b.height/2];
    }""")
    page.touchscreen.tap(round(x),round(y))
    page.keyboard.type('X')
    expect(editor).to_have_text('ABCDX1234Z')
    editing_controls(page)
    # Simulate WebKit panning the visual viewport after focus, without
    # resizing the layout viewport or emitting a second focus event.
    page.evaluate("""() => {
      Object.defineProperties(visualViewport, {
        height: {value: 395, configurable: true},
        offsetTop: {value: 91, configurable: true}
      });
      visualViewport.dispatchEvent(new Event('resize'));
    }""")
    page.wait_for_function("()=>document.querySelector('.book-frame').classList.contains('keyboard-up')")
    expect(page.locator('nav')).to_be_hidden()
    for offset in [91, 133, 17]:
        page.evaluate("""y => {
          Object.defineProperty(visualViewport,'offsetTop',{value:y,configurable:true});
          window.dispatchEvent(new Event('scroll'));
        }""",offset)
        page.wait_for_function("y=>Math.abs(document.querySelector('.notebook-header').getBoundingClientRect().top-y)<2",arg=offset)
        assert abs(editor.bounding_box()['y']-top-offset)<2
    page.evaluate("""() => {
      delete visualViewport.height;
      delete visualViewport.offsetTop;
      visualViewport.dispatchEvent(new Event('resize'));
    }""")
    expect(page.locator('nav')).to_be_visible()
    page.set_viewport_size({'width':390, 'height':410})
    page.wait_for_function("()=>Math.abs(document.querySelector('.book-frame').getBoundingClientRect().height-410)<2")
    assert abs(editor.bounding_box()['y']-top)<2
    assert page.evaluate("window.scrollY===0")
    assert page.locator('.notebook-header').bounding_box()['y'] < 2
    tap_bottom()
    pinned=page.locator('h1').bounding_box()['y']
    tools=page.locator('.editor-toolbar')
    scroll=page.locator('.editor-scroll')
    tools_y=tools.bounding_box()['y']
    assert scroll.locator('.editor-toolbar').count()==0
    assert scroll.bounding_box()['y']>=tools_y+tools.bounding_box()['height']-1
    for i in range(16):
        page.keyboard.press('Enter')
        page.keyboard.insert_text('Line '+str(i))
    synced(page)
    assert scroll.evaluate('e=>e.scrollTop')>0
    assert abs(tools.bounding_box()['y']-tools_y)<1
    for fraction in [0.4, 0, 1, 0.5, 0]:
        scroll.evaluate('(e,f)=>e.scrollTop=f*(e.scrollHeight-e.clientHeight)',fraction)
        assert abs(tools.bounding_box()['y']-tools_y)<1
        assert abs(page.locator('h1').bounding_box()['y']-pinned)<1
    print('PASS formatting and title pinned above long notes while scrolling in both directions')
    assert abs(page.locator('h1').bounding_box()['y']-pinned)<1
    for title in ['Back','Send text','Find']:
        box = page.get_by_title(title,exact=True).bounding_box()
        assert 0 <= box['y'] < 58
    heading = page.locator('.note-heading').bounding_box()
    for title in ['Undo','Redo','Select All']:
        box = page.get_by_title(title,exact=True).bounding_box()
        assert heading['y'] <= box['y'] < tools_y
        assert box['y'] + box['height'] <= tools_y + 1
    assert page.evaluate("window.scrollY===0")
    page.set_viewport_size(original)
    page.get_by_role('button',name='Create new note',exact=True).tap()
    expect(page.locator('h1')).not_to_have_text(custom)
    second=page.locator('h1').inner_text()
    single_active(page,second)
    expect(page.locator('nav button')).to_have_count(8)
    tab(page,'Short')
    single_active(page,'Short')
    expect(page.locator('nav button')).to_have_count(7)
    tab(page,'All Notes')
    single_active(page,'All Notes')
    expect(page.get_by_text(second,exact=True)).to_be_visible()
    page.get_by_text(custom,exact=True).click()
    single_active(page,custom)
    page.get_by_title('Back',exact=True).tap()
    single_active(page,'All Notes')
    print('PASS temporary tab replacement, title pinned on scroll, list reopen and Back')
    print('PASS blank tap, exact in-text caret, save transitions, keyboard resize and pinned actions')


def review_restored_copy(page):
    # restore_test brought the earlier conflict back. A fresh browser must
    # acknowledge it before testing normal header geometry or new conflicts.
    if not os.environ.get('PAGES_TEST_BIN'):
        return
    notice=page.get_by_role('alert').filter(has_text='Edited on two devices.')
    expect(notice.get_by_role('button',name='Open copy',exact=True)).to_be_visible()
    notice.get_by_role('button',name='Dismiss',exact=True).click()
    expect(notice).to_have_count(0)


def webkit_smoke(pw):
    import time
    browser=pw.webkit.launch()
    ctx=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    p=page_for(ctx)
    uploads=[]
    def observe_archive(response):
        if response.url == URL+'/api/backup' and response.request.method == 'POST':
            uploads.append(response.status)
    ctx.on('response',observe_archive)
    try:
        sign_in(p)
        synced(p)
        review_restored_copy(p)
        # Open a saved link in a fresh tab with the existing sign-in. Navigating
        # the live editor away cancels WebKit's open Firestore HTTP requests.
        p=page_for(ctx)
        p.goto(URL+'/login?returnTo=%2Fbase%2Fnow')
        expect(p.locator('[name=phrase]')).to_have_attribute('autocomplete','current-password')
        expect(p.locator('#email')).to_have_count(0)
        start=time.monotonic()
        unlock(p)
        expect(p.locator('h1')).to_have_text('Now')
        expect(p.locator('.tiptap')).to_be_visible()
        print('PASS WebKit session, unlock and Now in %.2fs on emulator' % (time.monotonic()-start))
        synced(p)
        mobile_layout(p)
        options = {'headless': True}
        if os.environ.get('TEST_BROWSER'):
            options['executable_path'] = os.environ['TEST_BROWSER']
        desktop = pw.chromium.launch(**options)
        try:
            other = page_for(desktop.new_context())
            sign_in(other)
            if os.environ.get('PAGES_TEST_BIN'):
                installed = browser.new_context(viewport={'width':402,'height':874}, is_mobile=True, has_touch=True)
                installed.add_init_script('Object.defineProperty(navigator,"standalone",{value:true})')
                try:
                    app = page_for(installed)
                    sign_in(app)
                    synced(app)
                    review_restored_copy(app)
                    paired_launch(app, other)
                finally:
                    installed.close()
            tab(other, 'Now')
            expect(other.locator('h1')).to_have_text('Now')
            # Preserve the earlier text and pictures. Ctrl+A is not Select All on iOS.
            original = 'Belongs only to the first account'
            for page in (p, other):
                expect(page.locator('.tiptap')).to_have_text(original)
                photos(page, 4)
            # Anchor the insertion before the first glyph. A coordinate tap
            # can land inside the fixture when fonts differ across engines.
            p.locator('.tiptap').evaluate('el=>{el.focus(); getSelection().collapse(el.querySelector("p"),0)}')
            p.keyboard.type('WebKit to desktop')
            expect(other.locator('.tiptap')).to_contain_text('WebKit to desktop')
            synced(p)
            other.locator('.tiptap').focus()
            other.keyboard.press('Control+End')
            other.keyboard.type('Desktop to WebKit')
            expect(other.locator('.tiptap')).to_contain_text('Desktop to WebKit')
            synced(other)
            expect(p.locator('.tiptap')).to_contain_text('Desktop to WebKit')
            synced(p)
            for page in (p, other):
                expect(page.locator('.tiptap')).to_contain_text(original)
                expect(page.locator('.tiptap')).to_contain_text('WebKit to desktop')
                photos(page, 4)
            expect(p.locator('.tiptap')).to_have_text(other.locator('.tiptap').text_content())
            print('PASS WebKit and Chromium sync in both directions with four photos')
        finally:
            desktop.close()
        photo_viewer(p)
        caret_and_keyboard(p)
        tab(p,'More')
        expect(p.get_by_text('Delete All Notes')).to_have_count(0)
        expect(p.locator('.more-item > summary')).to_have_count(4)
        idle_lock(p)
        expect(p.locator('[name=phrase]')).to_be_visible()
        expect(p.locator('nav')).to_have_count(0)
        if os.getenv('PAGES_TEST_BIN'):
            assert uploads and all(code in (200,201) for code in uploads), uploads
            print('PASS WebKit same-origin encrypted backup upload')
        assert not errors, errors
        print('PASS WebKit More and lock')
    except Exception:
        print('WebKit', p.url, p.locator('body').inner_text()[:320],errors[:3])
        raise
    finally:
        browser.close()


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
        manifest=a.request.get(URL+'/manifest.json').json()
        assert manifest['start_url']=='/base/now' and manifest['short_name']=='Noter'
        for icon in manifest['icons']:
            assert a.request.get(URL+icon['src']).body().startswith(b'\x89PNG')
        sign_in(a, signup=True)
        replace(a, 'The last keystroke!')
        tab(a, 'Now')
        expect(a.locator('h1')).to_have_text('Now')
        tab(a, 'Scratch')
        expect(a.locator('.tiptap')).to_have_text('The last keystroke!')
        synced(a)
        assert len(stored(a, 'notes')) == 4
        assert not stored(a, 'syncQueue')
        tab(a,'Now')
        tab(a,'Short')
        a.locator('nav').get_by_text('Now',exact=True).hover()
        single_active(a,'Short')
        tab(a,'Scratch')
        print('PASS empty note, desktop hover and immediate tab switch with durable upload')
        synced(a)
        a.locator('.tiptap').click()
        a.keyboard.press('Control+End')
        # Model a receipt consumed by another tab after the edit is undone.
        # Firestore will not send a new snapshot for an unchanged document.
        a.evaluate('''() => window.addEventListener('note-synced', e => {
            document.body.dataset.receiptTest='missed';
            e.stopImmediatePropagation();
        }, {once:true, capture:true})''')
        a.keyboard.type('!')
        a.keyboard.press('Backspace')
        expect(a.locator('body')).to_have_attribute('data-receipt-test','missed')
        synced(a)
        assert not stored(a,'syncQueue')
        expect(a.locator('.tiptap')).to_have_text('The last keystroke!')
        print('PASS missing sync receipt after return to original text')
        sign_in(b)
        expect(b.locator('.tiptap')).to_have_text('The last keystroke!')
        mobile_layout(b)
        replace(b, 'Phone -> desktop')
        expect(a.locator('.tiptap')).to_have_text('Phone -> desktop')
        expect(a.get_by_title('Undo',exact=True)).to_be_disabled()
        replace(a, 'Desktop -> phone')
        expect(b.locator('.tiptap')).to_have_text('Desktop -> phone')
        expect(b.get_by_title('Undo',exact=True)).to_be_disabled()
        expect(b.get_by_title('Redo',exact=True)).to_be_disabled()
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
        expect(b.get_by_role('status').first).to_have_text('Saved here · Offline')
        assert len(stored(b, 'syncQueue')) == 1
        print('PASS offline navigation to previously unopened notes')
        phone.close()
        phone = pw.chromium.launch_persistent_context(profile, offline=True, **phone_params, **options)
        b = page_for(phone)
        b.goto(URL + '/base/now')
        unlock(b,wrong=True)
        expect(b.locator('.tiptap')).to_have_text('Offline text.')
        b.get_by_role('button', name='Create new note', exact=True).first.click()
        expect(b.locator('h1')).to_have_text('Note')
        replace(b, 'Made offline!')
        b.locator('h1').click()
        b.locator('input[type=text]').first.fill('Travel list')
        b.locator('input[type=text]').first.press('Enter')
        expect(b.locator('h1')).to_have_text('Travel list')
        single_active(b,'Travel list')
        expect(b.get_by_role('status').first).to_have_text('Saved here · Offline')
        b.reload()
        unlock(b)
        expect(b.locator('.tiptap')).to_have_text('Made offline!')
        expect(b.locator('h1')).to_have_text('Travel list')
        single_active(b,'Travel list')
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
          const db = await new Promise(res => indexedDB.open('noter-v1-noter-demo-owner').onsuccess = e => res(e.target.result));
          const rows = await new Promise(res => db.transaction('syncQueue').objectStore('syncQueue').count().onsuccess = e => res(e.target.result));
          db.close();
          return rows === 0;
        }''')
        print('PASS queued notes reached second device with no duplicate')
        phone.set_offline(True)
        replace(b, 'Unsynced edit from phone')
        expect(b.get_by_role('status').first).to_have_text('Saved here · Offline')
        replace(a, 'Desktop changed the original')
        synced(a)
        phone.set_offline(False)
        expect(b.locator('.tiptap')).to_have_text('Desktop changed the original')
        tab(a, 'All Notes')
        for page in (a,b):
            expect(page.get_by_role('button',name='Open copy',exact=True)).to_be_visible()
        a.get_by_role('button',name='Dismiss',exact=True).click()
        expect(a.get_by_role('button',name='Open copy',exact=True)).to_have_count(0)
        copy = a.get_by_text('Travel list (conflict copy', exact=False)
        expect(copy).to_have_count(1)
        copy.click()
        expect(a.locator('.tiptap')).to_have_text('Unsynced edit from phone')
        b.get_by_role('button',name='Open copy').click()
        expect(b.locator('.tiptap')).to_have_text('Unsynced edit from phone')
        assert not stored(b, 'syncQueue')
        print('PASS concurrent edits preserved as original and one conflict copy')
        phone.set_offline(True)
        b.goto(URL + '/')
        unlock(b)
        expect(b.locator('h1')).to_have_text('Scratch')
        expect(b.locator('.tiptap')).to_have_text('Desktop -> phone')
        replace(b, 'Keep my latest sentence')
        expect(b.get_by_role('status').first).to_have_text('Saved here · Offline')
        tab(b, 'More')
        b.locator('summary').filter(has_text='Backup').click()
        expect(b.get_by_text('Download Backup', exact=True)).to_be_visible()
        with b.expect_download() as export:
            b.get_by_text('Download Backup', exact=True).click()
        data = json.loads(export.value.path().read_text())
        assert data['format']=='noter-1' and 'Keep my latest sentence' not in json.dumps(data)
        assert 'Keep my latest sentence' not in str(stored(b,'syncQueue')+stored(b,'notes'))
        exported = decode_backup(b,data)
        assert exported['pending'][0]['data']['contentPlain']=='Keep my latest sentence'
        assert len(exported['notebooks'][0]['notes'])==6
        print('PASS offline home launch and JSON backup includes device edits')
        phone.set_offline(False)
        expect(b.get_by_text('Sync Now', exact=True)).to_have_count(0)
        tab(a, 'Scratch')
        expect(a.locator('.tiptap')).to_have_text('Keep my latest sentence')
        expect(b.get_by_text('Offline', exact=True)).to_have_count(0)
        assert not stored(b,'syncQueue')
        b.get_by_text('Sign Out', exact=True).click()
        expect(b.locator('#email')).to_be_visible()
        b.goto(URL + '/base/now')
        expect(b.locator('#email')).to_be_visible()
        b.locator('#email').fill(email)
        b.locator('#password').fill(password)
        b.locator('button[type=submit]').click()
        unlock(b)
        expect(b.locator('h1')).to_have_text('Now')
        expect(b.locator('.tiptap')).to_have_text('Offline text.')
        print('PASS automatic reconnection, sign out, sign back in through saved shortcut')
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
        expect(b.get_by_role('status').first).to_have_text('Saved here · Offline')
        phone.set_offline(False)
        synced(b)
        expect(a.locator('.tiptap')).to_have_text('Belongs only to the first account')
        tab(b,'More')
        idle_lock(b)
        expect(b.locator('.tiptap')).to_have_count(0)
        unlock(b,wrong=True)
        b.get_by_text('Sign Out',exact=True).click()
        b.locator('#email').fill('second@example.test')
        b.locator('#password').fill(password)
        b.locator('button[type=submit]').click()
        expect(b.locator('p[role=alert]')).to_contain_text('not enabled')
        expect(b.locator('.tiptap')).to_have_count(0)
        b.get_by_text('Sign Out',exact=True).click()
        expect(b.locator("#email")).to_be_visible()
        sign_in(b)
        tab(b,'Now')
        expect(b.locator('.tiptap')).to_have_text('Belongs only to the first account')
        print('PASS idle lock, wrong passphrase, second account denied and original account recovery')
        extended(a,b)
        assert not errors, errors
    except Exception:
        for page in [a, b]:
            if not page.is_closed():
                print(page.url, page.locator('body').inner_text()[:450], errors[:3], '')
        raise
    finally:
        phone.close()
        browser.close()


def new_lines(p, values):
    p.bring_to_front()
    p.locator('.tiptap').focus()
    p.get_by_title('Select All',exact=True).tap()
    p.keyboard.press('Backspace')
    for i,line in enumerate(values):
        if i: p.keyboard.press('Enter')
        p.keyboard.insert_text(line)
    expect(p.locator('.tiptap > p')).to_have_text(values)
    synced(p)


def drag(p, browser, start, stop, cancel=False, preview=None):
    x,y=start
    if browser=='chromium':
        session=p.context.new_cdp_session(p)
        def touch(kind,x=0,y=0):
            session.send('Input.dispatchTouchEvent',{'type':kind, 'touchPoints':
                [] if kind in ['touchEnd','touchCancel'] else [{'x':x,'y':y}]})
        touch('touchStart',x,y)
        for i in range(1,7):
            touch('touchMove',round(x+(stop[0]-x)*i/6),round(y+(stop[1]-y)*i/6))
        if preview: preview()
        touch('touchCancel' if cancel else 'touchEnd')
        session.detach()
    else:
        p.mouse.move(x,y)
        p.mouse.down()
        p.mouse.move(*stop,steps=6)
        if preview: preview()
        p.mouse.up()


def sync_proof(p):
    # Stop the queue in an otherwise connected, server-confirmed notebook.
    p.evaluate("""() => new Promise(ready => {
      navigator.locks.request('note-sync', () => new Promise(release => {
        window.allowUpload=release; ready()
      }))
    })""")
    status=p.get_by_role('status').first
    marker='Exact version '+uuid4().hex
    area=p.locator('.tiptap')
    area.focus()
    p.get_by_title('Select All',exact=True).tap()
    p.keyboard.insert_text(marker)
    expect(status).to_have_text('Sync pending')
    queued=stored(p,'syncQueue')
    assert len(queued)==1
    note_id=queued[0]['noteId']
    # Leaving the edited note must not turn an outstanding write green.
    tab(p,'Now')
    expect(p.locator('h1')).to_have_text('Now')
    expect(status).to_have_text('Sync pending')
    tab(p,'Scratch')
    expect(area).to_have_text(marker)
    expect(status).to_have_text('Sync pending')
    p.evaluate("""() => {
      window.addEventListener('note-synced', e => window.testReceipt=e.detail, {once:true})
      window.allowUpload()
    }""")
    synced(p)
    assert not stored(p,'syncQueue')
    # Independent read of the disposable emulator, with no SDK or device cache.
    endpoint='http://127.0.0.1:8080/v1/projects/demo-note/databases/(default)/documents/'
    def fields(path):
        return p.request.get(endpoint+path,headers={'Authorization':'Bearer owner'}).json()['fields']
    uid='noter-demo-owner'
    salt=fields('noterKeys/'+uid)['salt']['stringValue']
    server=fields('noterNotes/'+note_id)
    assert server['changeId']['stringValue']==queued[0]['changeId']
    record=decode_backup(p,dict(uid=uid,header={'salt':salt},box=server['box']['stringValue']), 'note:'+note_id)
    assert record['title']=='Scratch' and record['contentPlain']==marker and record['content']=='<p>'+marker+'</p>'
    print('PASS pending across tabs until Firebase confirms, independent server read verifies exact edit')
    # Simulate a stale in-memory overlay that inherited the same revision,
    # with no pending IndexedDB entry. Neither fact proves the content matches.
    tab(p,'Now')
    synced(p)
    p.evaluate("""() => window.dispatchEvent(new CustomEvent('note-queued', {
      detail:{...window.testReceipt.saved,content:'<p>Unconfirmed</p>'}
    }))""")
    expect(status).to_have_text('Checking')
    assert not stored(p,'syncQueue')
    p.evaluate("""() => window.dispatchEvent(new CustomEvent('note-synced',{detail:window.testReceipt}))""")
    synced(p)
    print('PASS mismatched content with empty queue and identical revision blocks green status')
    # A second tab finished uploading after this tab received its snapshot.
    # The visible draft still carries the old revision. No further snapshot
    # will arrive. Reload from shared storage on the correct account's receipt.
    p.evaluate("""() => window.dispatchEvent(new CustomEvent('note-queued', {
      detail:{...window.testReceipt.saved,revision:window.testReceipt.saved.revision-1}
    }))""")
    expect(status).to_have_text('Checking')
    p.evaluate("""() => window.dispatchEvent(new StorageEvent('storage', {
      key:'lastSyncTime:'+window.testReceipt.saved.userId,newValue:String(Date.now())
    }))""")
    synced(p)
    tab(p,'Scratch')
    expect(area).to_have_text(marker)
    synced(p)
    print('PASS another tab finishing the upload clears the stale draft after server comparison')


def resume_app(page):
    page.evaluate("""() => {
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }""")


def retry_local_write(p, q):
    new_lines(p, ['Original'])
    expect(q.locator('.tiptap')).to_have_text('Original')
    p.evaluate("""() => {
      const original = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function(names, mode, ...opts) {
        if (mode === 'readwrite' && Array.isArray(names) &&
            names.includes('syncQueue') && names.includes('notes')) {
          IDBDatabase.prototype.transaction = original;
          throw new DOMException('Simulated local write failure', 'QuotaExceededError');
        }
        return original.call(this, names, mode, ...opts);
      };
    }""")
    p.get_by_title('Select All', exact=True).tap()
    p.keyboard.insert_text('Keep the retried text')
    expect(p.get_by_role('status').first).to_have_text('Not saved')
    resume_app(p)
    expect(p.locator('.tiptap')).to_have_text('Keep the retried text')
    p.get_by_role('button', name='Retry', exact=True).click()
    expect(q.locator('.tiptap')).to_have_text('Keep the retried text')
    synced(p)
    expect(p.locator('.tiptap')).to_have_text('Keep the retried text')
    print('PASS local write failure, resume, retry and second-device confirmation')


def paired_launch(p, q):
    def panel():
        tab(p, 'More')
        p.locator('summary').filter(has_text='iPhone widget').tap()

    def title(text):
        expect(p.locator('h1')).to_have_text(text)

    panel()
    p.get_by_role('button', name='Enable preview', exact=True).tap()
    preference = p.get_by_role('checkbox', name='Open Scratch')
    expect(preference).to_be_checked()
    p.wait_for_function("() => Object.keys(localStorage).some(k=>k.startsWith('noter:widget-book:'))")
    resume_app(p)
    title('Scratch')
    tab(q, 'Long')
    tab(p, 'Long')
    title('Long-term')
    retry_local_write(p, q)
    resume_app(p)
    title('Scratch')
    resume_app(q)
    expect(q.locator('h1')).to_have_text('Long-term')
    tab(p, 'Long')
    expect(p.locator('.tiptap')).to_have_text('Keep the retried text')
    # Open a fresh tab to avoid cancelling WebKit's active Firestore listener.
    p = page_for(p.context)
    p.goto(URL + '/base/now')
    unlock(p)
    title('Scratch')
    synced(p)
    tab(p, 'More')
    p.locator('summary').filter(has_text='Backup').tap()
    resume_app(p)
    title('Scratch')
    panel()
    preference = p.get_by_role('checkbox', name='Open Scratch')
    preference.uncheck()
    tab(p, 'Long')
    title('Long-term')
    resume_app(p)
    title('Long-term')
    panel()
    preference.check()
    p.get_by_role('button', name='Turn off', exact=True).tap()
    expect(p.get_by_role('button', name='Enable preview', exact=True)).to_be_enabled()
    p.wait_for_function("() => !Object.keys(localStorage).some(k=>k.startsWith('noter:widget-book:'))")
    tab(p, 'Long')
    title('Long-term')
    resume_app(p)
    title('Long-term')
    print('PASS paired cold and warm launches, desktop, opt out and widget revocation')


def widget_setup(p, browser):
    if not os.environ.get('PAGES_TEST_BIN'):
        return
    url = URL + '/api/widget'
    def panel():
        tab(p, 'More')
        p.locator('summary').filter(has_text='iPhone widget').tap()
    def button(name):
        return p.get_by_role('button', name=name, exact=True)
    new_lines(p, ['First', '', 'Second 🥐', 'Third', 'Fourth', 'Fifth'])
    select_word(p,0,5)
    p.get_by_title('Bold', exact=True).tap()
    p.get_by_title('Underline', exact=True).tap()
    synced(p)
    panel()
    button('Copy script').tap()
    assert p.evaluate("window.testCopy.startsWith('// Noter Scratch for Scriptable')")
    button('Enable preview').tap()
    help_link=p.get_by_text('Widget opens Scriptable?',exact=True)
    help_link.tap()
    button('Copy app link').tap()
    assert p.evaluate("window.testCopy")=='webapp://noter.ryankrajniak.com/base/now'
    expect(p.get_by_role('link',name='Test shortcut')).to_have_attribute('href',
        'shortcuts://run-shortcut?name=Open%20Noter')
    help_link.tap()
    print('PASS',browser,'widget launch help uses only the installed app address and named shortcut')
    button('Copy pairing code').tap()
    code = p.evaluate("window.testCopy")
    token,key = code.split('.')
    assert len(token)==len(key)==44
    auth = {'X-Noter-Widget':token}
    assert p.request.get(url).status==401
    assert p.request.get(URL+'/api/backup',headers=auth).status==401
    def read():
        response = p.request.get(url, headers=auth)
        assert response.ok and list(response.json())==['box']
        return p.evaluate("""async ([box,secret]) => {
          const decode=s=>Uint8Array.from(atob(s), c=>c.charCodeAt(0));
          const [iv, data] = box.split('.').map(decode);
          const key=await crypto.subtle.importKey('raw', decode(secret), 'AES-GCM', false, ['decrypt']);
          const bytes=await crypto.subtle.decrypt({name:'AES-GCM', iv}, key, data);
          return JSON.parse(new TextDecoder().decode(bytes));
        }""", [response.json()['box'],key])
    original = read()
    assert original['lines']==['First','Second 🥐','Third','Fourth','Fifth'],original
    assert original['styles'][0]=='33333',original
    assert original['slug']==p.url.split('/')[3]
    tab(p,'Scratch')
    with p.expect_response(lambda r: r.url==url and r.request.method=='PUT',timeout=25000) as automatic:
        new_lines(p,['Automatic '+str(i) for i in range(20)])
    assert automatic.value.ok
    lines=read()['lines']
    assert lines==['Automatic '+str(i) for i in range(18)],lines
    panel()
    button('Update preview').tap()
    expect(p.get_by_text('Preview ready.',exact=False)).to_be_visible()
    tab(p, 'Scratch')
    with p.expect_response(lambda r: r.url==url and r.request.method=='PUT',timeout=25000) as update:
        new_lines(p, ['First task','Second task'])
        p.get_by_title('Select All',exact=True).tap()
        p.get_by_title('Numbered List',exact=True).tap()
        expect(p.locator('.tiptap ol li')).to_have_count(2)
        synced(p)
        panel()
        button('Update preview').tap()
    assert update.value.ok
    assert read()['lines']==['1. First task','2. Second task']
    button('Turn off').tap()
    expect(button('Enable preview')).to_be_enabled()
    assert p.request.get(url, headers=auth).status==401
    tab(p,'Scratch')
    synced(p)
    print('PASS',browser,'encrypted formatting, numbering, 18 entries, automatic and manual refresh, revocation')


def offline_layout(p,browser):
    area=p.locator('.tiptap')
    bar=p.locator('.notebook-header')
    new_lines(p, ['Typing'])
    proof=p.get_by_title('Verify note and photos on Firebase')
    proof.tap()
    expect(proof).to_contain_text('Note verified')
    area.focus()
    p.context.set_offline(True)
    expect(p.get_by_role('status').first).to_have_text('Saved here · Offline')
    expect(proof).to_have_count(0)
    original=area.bounding_box()['y']
    # Detect a transient layout change as well as a settled one.
    area.evaluate("""el => {
        window.ys=new Set();
        window.observer=new MutationObserver(()=>window.ys.add(el.getBoundingClientRect().y));
        window.observer.observe(el.closest('.editor-shell'),{childList:true,subtree:true,characterData:true});
    }""")
    p.keyboard.type(' offline',delay=46)
    expect(p.get_by_role('status').first).to_have_text('Saved here · Offline')
    ys=p.evaluate('()=>{window.observer.disconnect();return [...window.ys]}')
    assert ys and max(abs(y-original) for y in ys)<1, ys
    p.context.set_offline(False)
    synced(p)
    print('PASS',browser,'steady offline header across every save and reconnect')
    new_lines(p, ['Line '+str(i) for i in range(15)])
    p.evaluate("""() => {
      Object.defineProperty(visualViewport, 'height',{value:374, configurable:true});
      visualViewport.dispatchEvent(new Event('resize'));
    }""")
    p.wait_for_function("()=>document.querySelector('.book-frame').classList.contains('keyboard-up')")
    for i in range(3):
        p.keyboard.press('Enter')
        p.keyboard.insert_text('Next')
        p.wait_for_function("""()=>{
          const last=document.querySelector('.tiptap > p:last-child').getBoundingClientRect();
          const gap=document.querySelector('.editor-scroll').getBoundingClientRect().bottom-last.bottom;
          return gap>=0 && gap<=12;
        }""")
    assert bar.bounding_box()['y'] < 2
    # Browser mode still allows scrolling by hand past an unreported overlay.
    scroller=p.locator('.editor-scroll')
    assert scroller.evaluate("""s=>{
      s.scrollTop=s.scrollHeight;
      return s.getBoundingClientRect().bottom-s.querySelector('.tiptap > p:last-child').getBoundingClientRect().bottom>=60
    }""")
    p.evaluate("""() => {delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize'))}""")
    expect(p.locator('nav')).to_be_visible()
    synced(p)
    print('PASS',browser,'repeated Return keeps the last line visible near the keyboard with optional extra scroll')
    new_lines(p, ['Read '+str(i) for i in range(36)])
    assert scroller.evaluate("""s=>{
      s.scrollTop=s.scrollHeight;
      return Math.abs(s.getBoundingClientRect().bottom-s.querySelector('.tiptap > p:last-child').getBoundingClientRect().bottom)<2
    }""")
    print('PASS',browser,'reading to the bottom uses the entire editor height')
    new_lines(p, ['One'])
    p.get_by_title('Numbered List',exact=True).tap()
    p.keyboard.press('Enter')
    area.evaluate("""el=>el.dispatchEvent(new InputEvent('beforeinput',
        {inputType:'deleteContentBackward',bubbles:true,cancelable:false}))""")
    expect(area.locator('ol li')).to_have_text(['One'])
    expect(area.locator(':scope > p')).to_have_count(1)
    p.keyboard.type('Plain')
    expect(area.locator(':scope > p')).to_have_text('Plain')
    assert abs(area.locator(':scope > p').bounding_box()['x']-area.bounding_box()['x']) < 1
    synced(p)
    new_lines(p, ['One'])
    p.get_by_title('Numbered List',exact=True).tap()
    p.keyboard.press('Enter')
    p.keyboard.insert_text('\u00a0')
    p.keyboard.press('Backspace')
    expect(area.locator('ol li')).to_have_text(['One'])
    expect(area.locator(':scope > p')).to_have_text('')
    p.keyboard.type('Text')
    expect(area.locator(':scope > p')).to_have_text('Text')
    synced(p)
    print('PASS',browser,'empty number, non-cancelable delete and invisible list filler')
    new_lines(p, ['99.'])
    p.keyboard.press('Space')
    p.keyboard.type('Late start')
    numbered=area.locator('ol')
    expect(numbered).to_have_attribute('start','99')
    width=lambda: numbered.evaluate("el=>parseFloat(getComputedStyle(el).paddingInlineStart)")
    before=width()
    p.keyboard.press('Enter')
    p.keyboard.type('Next')
    expect(numbered.locator('li')).to_have_text(['Late start','Next'])
    assert 6 < width() - before < 14
    def aligned_numbers():
        assert numbered.evaluate("""ol=>[...ol.children].every(li=>{
          const mark=getComputedStyle(li,'::before');
          return mark.content.includes('list-item') && mark.position==='absolute' &&
            Math.abs(li.getBoundingClientRect().left+parseFloat(mark.left)-
              ol.closest('.tiptap').getBoundingClientRect().left)<1
        })""")
    aligned_numbers()
    for _ in 'Next': p.keyboard.press('ArrowLeft')
    p.keyboard.press('Backspace')
    expect(area.locator(':scope > p')).to_have_text('Next')
    assert width()==before
    aligned_numbers()
    synced(p)
    print('PASS',browser,'exact list padding at 99, 100 and after removing the last number')
    # Measure the text itself. The enclosing paragraph can be flush even
    # when WebKit left an invisible space before the first character.
    def check_left(text):
        plain=area.locator(':scope > p')
        expect(plain).to_have_count(1)
        assert plain.text_content()==text,repr(plain.text_content())
        x=plain.evaluate("""p=>{const r=document.createRange();r.selectNodeContents(p);
              return r.getBoundingClientRect().left}""")
        assert abs(x-area.bounding_box()['x'])<1 and x<=4, x
    new_lines(p,['One'])
    p.get_by_title('Numbered List',exact=True).tap()
    aligned_numbers()
    p.keyboard.press('Enter')
    p.keyboard.insert_text(' ')
    p.keyboard.press('Backspace')
    p.keyboard.type('Flat')
    check_left('Flat')
    synced(p)
    new_lines(p,['One','Two','Three','Four','Five'])
    p.get_by_title('Select All',exact=True).tap()
    p.get_by_title('Numbered List',exact=True).tap()
    expect(area.locator('ol li')).to_have_count(5)
    area.locator('ol li p').nth(2).evaluate("""el=>{
        const sel=window.getSelection();sel.collapse(el.firstChild,0);
    }""")
    p.keyboard.insert_text('\u00a0')
    p.keyboard.press('ArrowLeft')
    p.keyboard.press('Backspace')
    check_left('Three')
    expect(area.locator('ol li')).to_have_text(['One','Two','Four','Five'])
    p.get_by_title('Undo',exact=True).tap()
    expect(area.locator('ol li')).to_have_count(5)
    p.get_by_title('Redo',exact=True).tap()
    check_left('Three')
    synced(p)
    print('PASS',browser,'first glyph on left after a blank new item and middle item with leading space')


def list_boundaries(p, browser):
    area=p.locator('.tiptap')
    select=p.get_by_title('Select All',exact=True)
    number=p.get_by_title('Numbered List',exact=True)
    plain=area.locator(':scope > p')
    items=area.locator('ol li')
    def start():
        new_lines(p,['First'])
        number.tap()
        p.keyboard.press('Enter')
        expect(items).to_have_count(2)
    def flat():
        expect(items).to_have_count(1)
        expect(plain).to_have_text('')
        assert plain.text_content()==''
        assert area.evaluate("""el=>{
            const sel=getSelection();
            const line=el.querySelector(':scope > p');
            return sel.isCollapsed && line.contains(sel.anchorNode) && sel.anchorOffset===0 &&
                Math.abs(line.getBoundingClientRect().left-el.getBoundingClientRect().left)<1
        }""")
    start()
    p.keyboard.press('Backspace')
    flat()
    p.keyboard.press('Backspace')
    expect(items).to_have_text(['First'])
    expect(plain).to_have_count(0)
    p.get_by_title('Undo',exact=True).tap()
    flat()
    p.get_by_title('Redo',exact=True).tap()
    expect(items).to_have_text(['First'])
    synced(p)
    print('PASS',browser,'second Backspace after leaving list never brings the number back')
    start()
    area.evaluate("""el=>{
      const row=el.querySelector('li:last-child p');
      el.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:false,inputType:'deleteContentBackward'}));
      row.textContent='\\u00a0';
      getSelection().collapse(row.firstChild,1);
      el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContentBackward'}));
    }""")
    flat()
    p.keyboard.insert_text('Flat')
    expect(plain).to_have_text('Flat')
    assert plain.text_content()=='Flat'
    synced(p)
    start()
    area.evaluate("""el=>{
      el.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'deleteContentBackward'}));
      const row=el.querySelector(':scope > p');
      row.textContent='\\u00a0';
      getSelection().collapse(row.firstChild,1);
    }""")
    p.wait_for_function("()=>document.querySelector('.tiptap > p')?.textContent===''")
    flat()
    p.keyboard.insert_text('Valid')
    synced(p)
    print('PASS',browser,'non-cancelable native filler and post-delete NBSP both leave a clean caret')
    new_lines(p,['First','Second','Third','Fourth','Fifth'])
    select.tap()
    number.tap()
    expect(items).to_have_count(5)
    p.keyboard.press('ArrowRight')
    # Tap the marker rather than the text. In WebKit it may hit the OL.
    rect=items.nth(2).locator('p').bounding_box()
    p.touchscreen.tap(rect['x']-9,rect['y']+10)
    expect(plain).to_have_text('Third')
    expect(items).to_have_text(['First','Second','Fourth','Fifth'])
    assert plain.evaluate("""el=>getSelection().anchorOffset===0 && el.contains(getSelection().anchorNode)""")
    p.keyboard.insert_text('New ')
    expect(plain).to_have_text('New Third')
    synced(p)
    print('PASS',browser,'direct number tap in five items preserves text and moves caret to column one')
    new_lines(p,['First visible','Second visible']+['']*30)
    scroller=p.locator('.editor-scroll')
    scroller.evaluate('el=>el.scrollTop=el.scrollHeight')
    p.wait_for_function("""()=>document.querySelector('.tiptap p').getBoundingClientRect().bottom <
        document.querySelector('.editor-scroll').getBoundingClientRect().top""")
    select.tap()
    p.wait_for_function("""()=>{
      const line=document.querySelector('.tiptap p').getBoundingClientRect();
      const box=document.querySelector('.editor-scroll').getBoundingClientRect();
      const str=String(getSelection());
      return str.includes('First visible') && str.includes('Second visible') &&
          line.top>=box.top && line.bottom<box.bottom;
    }""")
    p.keyboard.press('Backspace')
    expect(plain).to_have_count(1)
    expect(area).to_have_text('')
    p.get_by_title('Undo',exact=True).tap()
    expect(plain).to_have_count(32)
    expect(plain.nth(1)).to_have_text('Second visible')
    synced(p)
    print('PASS',browser,'Select All brings offscreen text into view and Undo restores both lines and blanks')


def simultaneous_additions(phone, desktop):
    new_lines(phone, ['Same start'])
    expect(desktop.locator('.tiptap')).to_have_text('Same start')
    phone.context.set_offline(True)
    for p, text in [(phone,'From phone'),(desktop,'From desktop')]:
        p.bring_to_front()
        p.get_by_title('Select All',exact=True).tap()
        p.keyboard.press('ArrowRight')
        p.keyboard.press('Enter')
        p.keyboard.insert_text(text)
        expect(p.locator('.tiptap > p')).to_have_text(['Same start',text])
    expect(phone.get_by_role('status').first).to_have_text('Saved here · Offline')
    synced(desktop)
    phone.context.set_offline(False)
    phone.bring_to_front()
    for page in (phone,desktop):
        expect(page.locator('.tiptap > p')).to_have_text(['Same start','From desktop','From phone'])
        expect(page.get_by_text('Open copy',exact=True)).to_have_count(0)
        synced(page)
    print('PASS independent appended tasks from online and offline devices merged once')


def edit_steps(p, browser):
    area=p.locator('.tiptap')
    undo=p.get_by_title('Undo',exact=True)
    redo=p.get_by_title('Redo',exact=True)
    new_lines(p,['Keep'])
    p.keyboard.type(' abc two th')
    p.wait_for_timeout(650)  # A mid-word pause must not split a step.
    p.keyboard.type('ree!')
    for expected in ['Keep abc two','Keep abc','Keep']:
        undo.tap()
        assert area.text_content().replace('\xa0',' ')==expected, area.inner_html()
    for expected in ['Keep abc','Keep abc two','Keep abc two three!']:
        redo.tap()
        assert area.text_content().replace('\xa0',' ')==expected, area.inner_html()
    undo.tap()
    undo.tap()
    p.keyboard.insert_text(' pasted phrase')
    undo.tap()
    expect(area).to_have_text('Keep abc')
    p.keyboard.press('Enter')
    p.keyboard.insert_text('One action')
    undo.tap()
    expect(area.locator('p')).to_have_text(['Keep abc',''])
    undo.tap()
    expect(area.locator('p')).to_have_text(['Keep abc'])
    p.keyboard.press('Backspace')
    expect(area).to_have_text('Keep ab')
    undo.tap()
    expect(area).to_have_text('Keep abc')
    synced(p)
    p.get_by_title('Select All',exact=True).tap()
    p.keyboard.type('Buy milk today')
    for expected in ['Buy milk','Buy','Keep abc']:
        undo.tap()
        expect(area).to_have_text(expected)
    redo.tap()
    expect(area).to_have_text('Buy')
    synced(p)
    print('PASS',browser,'word-by-word Undo and Redo, selection replacement, paste, Enter and Backspace')
    for text in ['', 'Second']:
        new_lines(p,['First'])
        p.get_by_title('Numbered List',exact=True).tap()
        p.keyboard.press('Enter')
        if text:
            p.keyboard.insert_text(text)
            for _ in text:p.keyboard.press('ArrowLeft')
            assert area.evaluate("""el=>!el.dispatchEvent(new InputEvent('beforeinput',
                {inputType:'deleteContentBackward',bubbles:true,cancelable:true}))""")
        else:p.keyboard.press('Backspace')
        plain=p.locator('.tiptap > p')
        expect(plain).to_have_text(text)
        expect(area.locator('ol li')).to_have_text(['First'])
        assert abs(plain.bounding_box()['x']-area.bounding_box()['x']) < 1
        undo.tap()
        expect(area.locator('ol li')).to_have_text(['First',text])
        redo.tap()
        expect(plain).to_have_text(text)
        synced(p)
        p.get_by_title('Select All',exact=True).tap()
        p.keyboard.press('Backspace')
    print('PASS',browser,'number removal by keyboard and iOS beforeinput, flush left with Undo and Redo')
    if browser=='chromium':
        # This is the exact markup left behind by the old Backspace handling.
        area.evaluate("""el=>{
          const data=new DataTransfer()
          data.setData('text/html','<ol><li><p>First</p><p>Old indent</p></li></ol>')
          el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
        }""")
        expect(area.locator('li p')).to_have_text(['First','Old indent'])
        for _ in 'Old indent':p.keyboard.press('ArrowLeft')
        p.keyboard.press('Backspace')
        expect(area.locator('ol li')).to_have_text(['First'])
        expect(p.locator('.tiptap > p')).to_have_text('Old indent')
        print('PASS previously stranded paragraph can be unindented without removing the previous number')


def titled_sections(p,browser):
    area=p.locator('.tiptap')
    labels=area.locator('p')
    sheet=p.get_by_role('dialog',name='Line details')
    def plan(index,priority,minutes=None):
        p.locator('[data-line-index]').nth(index).tap()
        expect(sheet).to_be_visible()
        for label in ['Priority '+str(priority),minutes,'Done']:
            if label:
                sheet.get_by_role('button',name=label,exact=True).tap()
        expect(sheet).to_have_count(0)
    p.bring_to_front()
    area.focus()
    p.get_by_title('Select All',exact=True).tap()
    p.keyboard.press('Backspace')
    area.evaluate("""el=>{
        const html='<p>Keep at top</p><p><strong><u>Yard work</u></strong>:</p>'+
        '<ol start="3"><li>Wash</li><li>Paint</li><li>Repair</li></ol>'+
        '<p><strong>Work</strong></p><p>- File</p><p>- Call</p>'+
        '<p><u>Home</u></p><p>Read <strong>today</strong></p><p>Buy milk</p>'+
        '<p>Garage:</p><ul><li>Tools</li><li>Oil</li></ul>';
        const data=new DataTransfer();
        data.setData('text/html',html);
        el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
    }""")
    initial=['Keep at top','Yard work:','Wash','Paint','Repair','Work','- File','- Call',
             'Home','Read today','Buy milk','Garage:','Tools','Oil']
    expect(labels).to_have_text(initial)
    synced(p)
    plan(3,7,'1h')
    plan(4,7,'15m')
    expect(area.locator('ol li')).to_have_text(['Repair','Paint','Wash'])
    expect(area.locator('ol')).to_have_attribute('start','3')
    plan(7,10)
    plan(10,9)
    plan(13,10,'15m')
    final=['Keep at top','Yard work:','Repair','Paint','Wash','Work','- Call','- File',
           'Home','Buy milk','Read today','Garage:','Oil','Tools']
    expect(labels).to_have_text(final)
    expect(labels.nth(1).locator('strong')).to_have_text('Yard work')
    expect(labels.nth(1).locator('u')).to_have_text('Yard work')
    p.get_by_title('Undo',exact=True).tap()
    expect(labels).to_have_text(final[:-2]+['Tools','Oil'])
    p.get_by_title('Redo',exact=True).tap()
    expect(labels).to_have_text(final)
    synced(p)
    tab(p,'Now')
    expect(p.locator('h1')).to_have_text('Now')
    tab(p,'Scratch')
    expect(labels).to_have_text(final)
    print('PASS',browser,'titles bound numbered, dash, plain and bullet tasks with stable times, Undo, Redo and reopening')



def manual_section_sort(p,browser):
    area=p.locator('.tiptap')
    labels=area.locator('p')
    def paste(html):
        area.focus()
        p.get_by_title('Select All',exact=True).tap()
        p.keyboard.press('Backspace')
        area.evaluate("""(el,html)=>{
          const data=new DataTransfer();
          data.setData('text/html',html);
          el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
        }""",html)
    def choose(index,label):
        p.locator('[data-line-index]').nth(index).tap()
        sheet=p.get_by_role('dialog',name='Line details')
        sheet.get_by_role('button',name=label,exact=True).tap()
        expect(sheet).to_have_count(0)
    jobs=('<p data-priority="2">Sweep</p><p data-priority="9" data-minutes="60">Shop</p>'
          '<p data-priority="9" data-minutes="5" data-manual="1">Call</p><p>Other</p>')
    initial=['Sweep','Shop','Call','Other']
    done=['Call','Shop','Sweep','Other']
    paste('<p><strong><u>Home:</u></strong></p><ol start="3">'+jobs.replace('<p','<li><p').replace('</p>','</p></li>')+
          '</ol><p><u>Weekend</u></p>'+jobs)
    original=['Home:',*initial,'Weekend',*initial]
    first=['Home:',*done,'Weekend',*initial]
    expect(labels).to_have_text(original)
    expect(labels.nth(3)).to_have_attribute('data-manual','1')
    actions=p.locator('.sort-section')
    expect(actions).to_have_count(2)
    expect(actions.first).to_have_text('Sort')
    assert 'Sort' not in area.inner_text()
    size=p.viewport_size
    labels.first.locator('u').tap()
    p.set_viewport_size({'width':size['width'],'height':420})
    labels.nth(2).tap()
    area.blur()
    expect(actions).to_have_count(2)
    actions.first.tap()
    expect(labels).to_have_text(first)
    expect(p.locator('.line-notice')).to_have_text('Sorted')
    p.set_viewport_size(size)
    actions.first.tap()
    expect(p.locator('.line-notice')).to_have_text('Already sorted')
    expect(area.locator('ol')).to_have_attribute('start','3')
    expect(area.locator('[data-manual]')).to_have_count(1)
    p.get_by_title('Undo',exact=True).tap()
    expect(labels).to_have_text(original)
    expect(area.locator('[data-manual]')).to_have_count(2)
    p.get_by_title('Redo',exact=True).tap()
    expect(labels).to_have_text(first)
    choose(6,'Sort section')
    expect(labels).to_have_text(['Home:',*done,'Weekend',*done])
    expect(area.locator('[data-manual]')).to_have_count(0)
    synced(p)
    # The second section starts at a different document position after typing.
    # Changing focus or wrapping a heading cannot detach the action from its section.
    long_title='A long title that wraps on an iPhone and still leaves the Sort button clear'
    paste('<p>Intro</p><p>Work:</p>'+jobs+'<p><strong>'+long_title+'</strong></p>'+
          '<p>Later</p><p></p><p data-priority="10">First</p>')
    expect(actions).to_have_count(2)
    labels.first.tap()
    p.keyboard.press('Home')
    p.keyboard.type('New ')
    expect(labels.first).to_have_text('New Intro')
    assert labels.nth(6).evaluate("""el=>{
        const range=document.createRange()
        range.selectNodeContents(el)
        const button=document.querySelectorAll('.sort-section')[1].getBoundingClientRect()
        return [...range.getClientRects()].every(r=>r.right <= button.left+1)
    }""")
    actions.last.tap()
    expect(labels).to_have_text(['New Intro','Work:',*initial,long_title,'First','','Later'])
    paste('<p>Home</p>'+jobs)
    expect(actions).to_have_count(0)
    labels.first.tap()
    p.keyboard.press('End')
    p.keyboard.type(':')
    expect(actions).to_have_count(1)
    p.keyboard.press('Backspace')
    expect(actions).to_have_count(0)
    paste(jobs)
    expect(labels).to_have_text(initial)
    choose(2,'Sort note')
    expect(labels).to_have_text(done)
    synced(p)
    tab(p,'Now')
    expect(p.locator('h1')).to_have_text('Now')
    tab(p,'Scratch')
    expect(labels).to_have_text(done)
    print('PASS',browser,'persistent Sort, focus, wrap, typing, gaps, sections, manual rows, numbered list, ties, Undo, Redo and reopen')


def manual_order_and_focus(p,browser):
    import base64
    p.bring_to_front()
    tab(p,'Now')
    expect(p.locator('h1')).to_have_text('Now')
    p.locator('.nav-create').tap()
    area=p.locator('.tiptap')
    expect(area).to_be_focused()
    p.keyboard.type('From plus')
    expect(area).to_have_text('From plus')
    synced(p)
    expect(p.locator('textarea[data-creating]')).to_have_count(0)
    bar=p.locator('.editor-toolbar')
    for width in [320,375,390,402,768]:
        p.set_viewport_size({'width':width,'height':874})
        p.wait_for_function('w=>innerWidth===w',arg=width)
        p.evaluate('()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))')
        dims=bar.evaluate("""el=>[el.scrollWidth,el.clientWidth,
          el.lastElementChild.getAttribute('aria-label'),el.lastElementChild.getBoundingClientRect().right,innerWidth]""")
        assert dims[0]<=dims[1] and dims[2]=='Add picture' and dims[3]<=dims[4]+0.5, dims
    p.set_viewport_size({'width':402,'height':874})
    with p.expect_file_chooser() as pick:
        bar.get_by_role('button',name='Add picture').tap()
    image=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
    pick.value.set_files({'name':'photo.png','mimeType':'image/png','buffer':image})
    p.locator('[data-size="150px"]').tap()
    photos(p,1)
    synced(p)
    print('PASS',browser,'plus autofocus, typing without a tap, photo button and 320 to 768 px toolbar')
    tab(p,'Scratch')
    expect(p.locator('h1')).to_have_text('Scratch')
    area.focus()
    p.get_by_title('Select All',exact=True).tap()
    p.keyboard.press('Backspace')
    area.evaluate("""el=>{
        const d=new DataTransfer();
        d.setData('text/html','<p><strong>First</strong></p><ol><li>Wash</li><li>Repair</li></ol>'+
          '<p><u>Next</u></p><ol><li>Shop</li><li>Call</li></ol><p>Other:</p><p>- Walk</p>');
        el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))
    }""")
    rows=area.locator('p')
    grips=p.locator('[data-line-index]')
    def plan(i,rank=None):
        grips.nth(i).tap()
        sheet=p.get_by_role('dialog',name='Line details')
        if rank: sheet.get_by_role('button',name='Priority '+str(rank),exact=True).tap()
        sheet.get_by_role('button',name='Done').tap()
        expect(sheet).to_have_count(0)
    def move(i,j):
        box=grips.nth(i).locator('svg').bounding_box()
        y=rows.nth(j).bounding_box()
        x=round(box['x']+box['width']/2)
        drag(p,browser,(x,round(box['y']+box['height']/2)),(x,round(y['y']+y['height']*(0.78 if j>i else 0.22))))
    orig=['First','Wash','Repair','Next','Shop','Call','Other:','- Walk']
    expect(rows).to_have_text(orig)
    plan(2,10)
    expect(rows).to_have_text(['First','Repair','Wash',*orig[3:]])
    move(1,2)
    expect(rows).to_have_text(orig)
    plan(2)
    expect(rows).to_have_text(orig)
    move(2,4)
    result=['First','Wash','Next','Shop','Repair','Call','Other:','- Walk']
    expect(rows).to_have_text(result)
    expect(area.locator('ol')).to_have_count(2)
    expect(rows.nth(4)).to_have_attribute('data-priority','10')
    p.get_by_title('Undo',exact=True).tap()
    expect(rows).to_have_text(orig)
    p.get_by_title('Redo',exact=True).tap()
    expect(rows).to_have_text(result)
    plan(5,7)
    after=['First','Wash','Next','Call','Repair','Shop','Other:','- Walk']
    expect(rows).to_have_text(after)
    synced(p)
    tab(p,'Now')
    expect(p.locator('h1')).to_have_text('Now')
    tab(p,'Scratch')
    expect(rows).to_have_text(after)
    expect(rows.nth(4)).to_have_attribute('data-manual','1')
    plan(4,9)
    expect(rows).to_have_text(['First','Wash','Next','Repair','Call','Shop','Other:','- Walk'])
    move(3,6)
    expect(rows).to_have_text(['First','Wash','Next','Call','Shop','Other:','Repair','- Walk'])
    expect(area.locator('ol')).to_have_count(3)
    move(6,3)
    expect(rows).to_have_text(['First','Wash','Next','Repair','Call','Shop','Other:','- Walk'])
    expect(area.locator('ol')).to_have_count(2)
    synced(p)
    print('PASS',browser,'manual placement, cross-title reordering, numbering, undo, reopen and return to sorting')


def plan_lines(p, browser):
    manual_order_and_focus(p,browser)
    manual_section_sort(p,browser)
    titled_sections(p,browser)
    rows=p.locator('.tiptap > p')
    grips=p.locator('[data-line-index]')
    sheet=p.get_by_role('dialog',name='Line details')
    def button(label):return sheet.get_by_role('button',name=label,exact=True)
    def edit(index,rank=None,estimate=None):
        grips.nth(index).tap()
        expect(sheet).to_be_visible()
        assert sheet.evaluate('e => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth')
        if rank: button('Priority '+str(rank)).tap()
        if estimate: button(estimate).tap()
        button('Done').tap()
        expect(sheet).to_have_count(0)
    initial=['First line','Second line','Third line','Fourth line']
    new_lines(p,initial)
    grips.nth(2).tap()
    expect(sheet).to_be_visible()
    button('Priority 10').tap()
    slider=sheet.get_by_role('slider')
    slider.focus()
    p.keyboard.press('End')
    for _ in range(12):p.keyboard.press('ArrowLeft')
    expect(sheet.locator('output')).to_have_text('5h')
    assert sheet.bounding_box()['height']<230
    expect(button('Off')).to_have_count(0)
    assert slider.bounding_box()['height'] >= 44
    b=slider.bounding_box()
    x,y=round(b['x']+b['width']*.7),round(b['y']+6)
    drag(p,browser,(x,y),(x,y-12))
    expect(sheet.locator('output')).to_have_text('5h 15m')
    drag(p,browser,(x,y),(x,y+12))
    expect(sheet.locator('output')).to_have_text('5h')
    drag(p,browser,(x,y),(round(b['x']+b['width']-1),y+2))
    expect(sheet.locator('output')).to_have_text('8h')
    slider.focus()
    for _ in range(12):p.keyboard.press('ArrowLeft')
    expect(sheet.locator('output')).to_have_text('5h')
    p.touchscreen.tap(14,80)
    expect(sheet).to_have_count(0)
    ranked=['Third line','First line','Second line','Fourth line']
    expect(rows).to_have_text(ranked)
    expect(grips.first.locator('.time-badge')).to_have_text('5h')
    expect(grips.first.locator('.rank-badge')).to_have_text('10')
    rank=grips.first.locator('.rank-badge').bounding_box()
    time=grips.first.locator('.time-badge').bounding_box()
    assert 0 < time['x']-rank['x']-rank['width'] <= 5
    p.get_by_title('Undo',exact=True).tap()
    expect(rows).to_have_text(initial)
    expect(p.locator('.time-badge')).to_have_count(0)
    p.get_by_title('Redo',exact=True).tap()
    expect(rows).to_have_text(ranked)
    assert grips.first.bounding_box()['width'] <= 24
    def adjust_time(dy, cancel=False):
        bounds=grips.first.locator('.time-badge').bounding_box()
        x=round(bounds['x']+bounds['width']/2)
        y=round(bounds['y']+bounds['height']/2)
        drag(p,browser,(x,y),(x,y+dy),cancel)
    if browser=='chromium':
        adjust_time(36,True)
        expect(grips.first.locator('.time-badge')).to_have_text('5h')
    adjust_time(-12)
    expect(grips.first.locator('.time-badge')).to_have_text('5h 15m')
    expect(rows).to_have_text(ranked)
    adjust_time(12)
    expect(grips.first.locator('.time-badge')).to_have_text('5h')
    print('PASS',browser,'slider axes, inline estimate, 15-minute steps and stable line order')
    edit(3,7)
    edit(3,7)
    edit(3,estimate='15m')
    ordered=['Third line','Fourth line','Second line','First line']
    expect(rows).to_have_text(ordered)
    expect(p.locator('.rank-badge')).to_have_text(['10','7','7'])
    expect(p.locator('.time-badge')).to_have_text(['5h','15m'])
    grips.first.tap()
    button('Clear both').tap()
    expect(sheet.locator('output')).to_have_text('None')
    expect(sheet.locator('.plan-levels [aria-pressed=true]')).to_have_count(0)
    button('Cancel').tap()
    expect(rows.first).to_have_attribute('data-priority','10')
    synced(p)
    tab(p,'Now')
    expect(p.locator('h1')).to_have_text('Now')
    tab(p,'Scratch')
    expect(rows).to_have_text(ordered)
    expect(p.locator('.time-badge')).to_have_text(['5h','15m'])
    expect(p.locator('.rank-badge')).to_have_text(['10','7','7'])
    select_word(p,0,10)
    p.keyboard.press('ArrowRight')
    p.keyboard.press('Enter')
    p.keyboard.insert_text('New task')
    expect(rows.nth(1)).to_have_text('New task')
    expect(p.locator('.rank-badge')).to_have_text(['10','7','7'])
    expect(rows.nth(1)).not_to_have_attribute('data-minutes','300')
    synced(p)
    print('PASS',browser,'priority, duration, stable sorting, cancel, undo, redo, reopen and clean Enter')
    new_lines(p,['Review','Call','Email','Plan','', 'Quick','First'])
    edit(0,7)
    edit(1,7)
    edit(2,7,'1h')
    edit(3,7,'1h')
    expect(rows).to_have_text(['Email','Plan','Review','Call','','Quick','First'])
    edit(4,7,'15m')
    expect(rows).to_have_text(['Quick','Email','Plan','Review','','Call','First'])
    edit(5,10,'4h')
    expect(rows).to_have_text(['First','Quick','Email','Plan','','Review','Call'])
    edit(3,estimate='30m')
    after=['First','Quick','Plan','Email','','Review','Call']
    expect(rows).to_have_text(after)
    p.get_by_title('Undo',exact=True).tap()
    expect(rows).to_have_text(['First','Quick','Email','Plan','','Review','Call'])
    p.get_by_title('Redo',exact=True).tap()
    expect(rows).to_have_text(after)
    synced(p)
    tab(p,'Long')
    expect(p.locator('h1')).to_have_text('Long-term')
    expect(p.locator('.tiptap')).not_to_contain_text('Quick')
    tab(p,'Scratch')
    expect(rows).to_have_text(after)
    print('PASS',browser,'whole-note priorities, shorter time, stable ties, untimed tasks, undo, isolation')
    new_lines(p,['Ordinary line','', 'Section two','Buy milk'])
    edit(2,9,'30m')
    expect(rows).to_have_text(['Ordinary line','','Buy milk','Section two'])
    grips.nth(1).tap()
    button('Clear both').tap()
    expect(sheet.locator('output')).to_have_text('None')
    expect(sheet.locator('.plan-levels [aria-pressed=true]')).to_have_count(0)
    button('Done').tap()
    expect(p.locator('.time-badge,.rank-badge')).to_have_count(0)
    print('PASS',browser,'blank group boundaries and optional field removal')
    long_task='Check the appointment time and call back before Friday. ' * 3 + 'Done'
    new_lines(p,[long_task,'Next task'])
    # The same two slider steps cover a compact time and a wider mixed estimate.
    for preset,label in [(None,'10m'), ('1h','1h 30m')]:
        grips.first.tap()
        if preset: button(preset).tap()
        else: button('Priority 8').tap()
        slider.focus()
        for _ in range(2): p.keyboard.press('ArrowRight')
        expect(sheet.locator('output')).to_have_text(label)
        button('Done').tap()
        expect(grips.first.locator('.rank-badge')).to_have_text('8')
        expect(grips.first.locator('.time-badge')).to_have_text(label)
        assert rows.first.evaluate("""row => {
          const controls=document.querySelector('[data-line-index="0"]')
          const rank=controls.querySelector('.rank-badge'), time=controls.querySelector('.time-badge')
          const box=rank.getBoundingClientRect(), clock=time.getBoundingClientRect()
          const range=document.createRange()
          range.selectNodeContents(row)
          const lines=Array.from(range.getClientRects())
          const icon=controls.querySelector('svg').getBoundingClientRect()
          return lines.length>1 && lines.every(line=>line.right <= box.left-3)
            && clock.left > box.right && time.scrollWidth <= time.clientWidth + 1
            && Math.abs(box.y-clock.y)<1 && box.height===clock.height
            && Math.abs((icon.top+icon.bottom)-(box.top+box.bottom))<2
            && getComputedStyle(time).borderTopStyle==='solid'
            && getComputedStyle(rank).backgroundColor!==getComputedStyle(time).backgroundColor
        }""")
    select_word(p,0,len(long_task))
    p.keyboard.insert_text(' ')
    expect(rows.first).not_to_have_attribute('data-priority','8')
    expect(rows.first).not_to_have_attribute('data-minutes','90')
    p.keyboard.insert_text('Replacement')
    expect(rows.first).to_have_text('Replacement')
    expect(p.locator('.line-badges')).to_have_count(0)
    p.get_by_title('Select All',exact=True).tap()
    p.keyboard.press('Backspace')
    expect(rows.first).to_have_attribute('data-placeholder','Start writing...')
    p.keyboard.insert_text('New task')
    expect(p.locator('.tiptap [data-placeholder]')).to_have_count(0)
    expect(rows.first).to_have_text('New task')
    print('PASS',browser,'wrapped text, aligned time outline and no stale badges on reused lines')
    new_lines(p,['First task','Check this','Call back'])
    p.get_by_title('Select All',exact=True).tap()
    p.get_by_title('Task List',exact=True).tap()
    items=p.locator('.tiptap li')
    items.last.locator('input').check()
    edit(2,8,'4h')
    expect(items).to_have_text(['Call back','First task','Check this'])
    expect(items.first.locator('input')).to_be_checked()
    expect(grips.first.locator('.rank-badge')).to_have_text('8')
    p.get_by_title('Select All',exact=True).tap()
    p.get_by_title('Task List',exact=True).tap()
    expect(items).to_have_count(0)
    synced(p)
    print('PASS',browser,'list-item rank and estimate move with checkbox state')


def copy_gestures(p):
    new_lines(p,['Read mail','Call the shop','Stretch'])
    session=p.context.new_cdp_session(p)
    def touch(kind,coords=None):
        session.send('Input.dispatchTouchEvent',{'type':'touch'+kind,
                     'touchPoints':[] if not coords else [{'x':coords[0],'y':coords[1]}]})
    def center(locator):
        b=locator.bounding_box()
        return (round(b['x']+b['width']/2),round(b['y']+b['height']/2))
    row=p.locator('.tiptap > p').nth(1)
    handle=p.locator('[data-line-index]').nth(1)
    lit=p.locator('.line-highlight')
    p.evaluate('window.testCopy = null')
    point=center(handle)
    touch('Start',point)
    expect(lit).to_be_visible()
    expect(p.locator('.line-controls')).to_have_attribute('data-hold','ready')
    assert not p.evaluate('window.testCopy')
    touch('End')
    notice=p.get_by_text('Line copied',exact=True)
    expect(notice).to_be_visible()
    expect(notice).to_be_hidden(timeout=1400)
    assert p.evaluate('window.testCopy')=='Call the shop'
    expect(p.locator('.task-plan')).to_have_count(0)
    p.evaluate('window.testCopy=null')
    x,y=center(row)
    touch('Start',(41,y))
    expect(p.locator('.line-controls')).to_have_attribute('data-hold','ready')
    expect(lit).to_be_visible()
    touch('End')
    p.wait_for_function("window.testCopy==='Call the shop'")
    p.evaluate('window.testCopy=null')
    touch('Start',(41,y))
    touch('Move',(41,y-30))
    touch('End')
    expect(lit).to_be_hidden()
    assert not p.evaluate('window.testCopy')
    expect(row).to_have_text('Call the shop')
    # Simulate denied async writes and verify the browser's actual copy
    # event by pasting in a throwaway field outside the notebook.
    p.evaluate("""() => {
      window.originalWrite=navigator.clipboard.writeText
      navigator.clipboard.writeText=async()=>{throw new DOMException('Test denial','NotAllowedError')}
      window.testSink=document.createElement('textarea')
      document.body.append(window.testSink)
    }""")
    def long_press():
        touch('Start',point)
        expect(p.locator('.line-controls')).to_have_attribute('data-hold','ready')
        touch('End')
    long_press()
    p.evaluate("window.testSink.focus({preventScroll:true})")
    p.keyboard.press('Control+v')
    assert p.evaluate('window.testSink.value')=='Call the shop'
    p.evaluate("""() => {
      window.testSink.remove()
      window.originalCommand=document.execCommand
      document.execCommand=()=>false
    }""")
    long_press()
    expect(p.get_by_text('Use Copy on the selection',exact=True)).to_be_visible()
    expect(p.get_by_text('Copy line',exact=True)).to_have_count(0)
    expect(notice).to_be_hidden()
    assert p.evaluate("String(getSelection())")=='Call the shop'
    p.evaluate("() => { navigator.clipboard.writeText=window.originalWrite; document.execCommand=window.originalCommand }")
    p.keyboard.press('ArrowRight')
    expect(p.locator('.tiptap > p')).to_have_text(['Read mail','Call the shop','Stretch'])
    session.detach()
    print('PASS denied clipboard write, plain-text paste and native selection fallback')
    print('PASS instant grip feedback, long press line and handle copy only that line, vertical movement cancels')


def line_gestures(p, browser):
    lines=['First task', 'Read the book', 'Clean up']
    new_lines(p,lines)
    rows=p.locator('.tiptap > p')
    handles=p.locator('[data-line-index]')
    expect(handles).to_have_count(3)
    def center(item):
        box=item.bounding_box()
        return (round(box['x']+box['width']/2), round(box['y']+box['height']/2))
    x,y=center(handles.first)
    _,last=center(handles.last)
    def check_preview():
        expect(p.locator('.line-drag')).to_be_visible()
        expect(p.locator('.line-drag')).to_have_text(lines[0])
        expect(p.locator('.line-drop')).to_be_visible()
        expect(rows).to_have_text(lines)
    drag(p,browser,(x,y),(x,last+9),preview=check_preview)
    expect(p.locator('.line-drag')).to_be_hidden()
    expect(rows).to_have_text(lines[1:]+lines[:1])
    p.get_by_title('Undo',exact=True).tap()
    expect(rows).to_have_text(lines)
    p.get_by_title('Redo',exact=True).tap()
    expect(rows).to_have_text(lines[1:]+lines[:1])
    drag(p,browser,(x,last),(x,y-8))
    expect(rows).to_have_text(lines)
    print('PASS',browser,'ordinary Enter lines, drag in both directions and undo/redo')
    # WebKit can deliver a non-cancelable move after native scrolling is
    # restricted to the vertical axis. Model it with a small initial wobble.
    rows.nth(1).evaluate("""el=>{
      const rect=el.getBoundingClientRect()
      const send=(kind,dx,dy)=>{
        const point={clientX:rect.right-5-dx,clientY:rect.top+10+dy,identifier:7}
        const event=new Event('touch'+kind,{bubbles:true,cancelable:kind!=='move'})
        Object.defineProperties(event,{touches:{value:kind==='end'?[]:[point]},changedTouches:{value:[point]}})
        el.dispatchEvent(event)
      }
      send('start',0,0);send('move',3,8);send('move',30,10);send('move',66,25);send('end',66,25)
    }""")
    expect(rows).to_have_text([lines[0],lines[2]])
    p.get_by_title('Undo',exact=True).tap()
    expect(rows).to_have_text(lines)
    print('PASS',browser,'non-cancelable swipe with a small wobble and Undo')
    if browser=='chromium':
        x,y=center(rows.nth(1))
        drag(p,browser,(x,y),(x-44,y))
        expect(rows).to_have_text(lines)
        drag(p,browser,(x,y),(x-115,y),True)
        expect(rows).to_have_text(lines)
        drag(p,browser,(x,y),(x-48,y+78))
        expect(rows).to_have_text(lines)
        drag(p,browser,(x,y),(x-62,y+26),preview=lambda:
            expect(p.locator('.line-controls')).to_have_attribute('data-done','ready'))
        expect(rows).to_have_text([lines[0],lines[2]])
        p.get_by_title('Undo',exact=True).tap()
        expect(rows).to_have_text(lines)
        drag(p,browser,(x,y),(x-115,y+41))
        expect(rows).to_have_text([lines[0],lines[2]])
        p.get_by_title('Undo',exact=True).tap()
        expect(rows).to_have_text(lines)
        print('PASS short swipe, cancelled swipe, complete with left swipe and Undo')
    p.get_by_title('Select All',exact=True).tap()
    p.get_by_title('Task List',exact=True).tap()
    items=p.locator('.tiptap li')
    expect(items).to_have_count(3)
    items.first.locator('input').check()
    expect(items.first.locator('input')).to_be_checked()
    x,y=center(handles.first)
    _,last=center(handles.last)
    drag(p,browser,(x,y),(x,last+10))
    expect(items).to_have_text(lines[1:]+lines[:1])
    expect(items.last.locator('input')).to_be_checked()
    synced(p)
    p.get_by_title('Select All',exact=True).tap()
    p.get_by_title('Task List',exact=True).tap()
    expect(items).to_have_count(0)
    print('PASS',browser,'dragging a checked task preserves its checkbox')


def select_word(p, index, count):
    p.bring_to_front()
    p.locator('.tiptap').focus()
    # Make an actual DOM range, even when the selected phrase spans marks.
    # This models adjusting native selection handles on a touch device.
    p.locator('.tiptap > p').first.evaluate("""(el, indices) => {
      const point = offset => {
        const nodes = document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
        while (nodes.nextNode()) {
          const node=nodes.currentNode;
          if (offset<=node.length) return [node, offset];
          offset-=node.length;
        }
        throw Error('invalid selection');
      };
      const range=document.createRange();
      range.setStart(...point(indices[0]));
      range.setEnd(...point(indices[1]));
      const sel=getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }""",[index,index+count])
    p.wait_for_function("len=>getSelection().toString().length===len",arg=count)


def send_and_merge(pw, setup=False):
    browser=pw.chromium.launch(executable_path=os.environ['TEST_BROWSER'])
    phone=browser.new_context(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True)
    p=page_for(phone)
    q=page_for(browser.new_context(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True))
    try:
        sign_in(p,signup=setup)
        synced(p)
        if not setup: review_restored_copy(p)
        sync_proof(p)
        widget_setup(p,'chromium')
        offline_layout(p,'chromium')
        list_boundaries(p,'chromium')
        edit_steps(p,'chromium')
        plan_lines(p,'chromium')
        copy_gestures(p)
        line_gestures(p,'chromium')
        sign_in(q)
        synced(q)
        if not setup: review_restored_copy(q)
        simultaneous_additions(p,q)
        retry_local_write(p, q)
        new_lines(p,['Blue ocean','green grass','red bike'])
        expect(q.locator('.tiptap > p')).to_have_count(3)
        phone.set_offline(True)
        select_word(p,0,4)
        p.keyboard.insert_text('Deep')
        expect(p.get_by_role('status').first).to_have_text('Saved here · Offline')
        p.get_by_title('Select All',exact=True).tap()
        p.get_by_title('Send text').tap()
        expect(p.get_by_role('button',name='Cut to Short')).to_be_disabled()
        p.get_by_label('Dismiss panel').click(position={'x':5,'y':260})
        q.get_by_title('Select All',exact=True).tap()
        q.keyboard.press('ArrowRight')
        q.keyboard.insert_text(' ride')
        synced(q)
        phone.set_offline(False)
        for page in [q,p]:
            expect(page.locator('.tiptap > p')).to_have_text(['Deep ocean','green grass','red bike ride'])
            synced(page)
            expect(page.get_by_text('Both versions kept.',exact=False)).to_have_count(0)
        print('PASS independent edits on two devices merged and offline Cut disabled')
        tab(q,'Short')
        new_lines(q,['Keep this'])
        select_word(p,0,4)
        assert p.evaluate('String(getSelection())')=='Deep'
        p.get_by_title('Bold',exact=True).tap()
        synced(p)
        p.get_by_title('Send text').tap()
        p.get_by_role('button',name='Copy to Short').tap()
        expect(q.locator('.tiptap > p')).to_have_text(['Keep this','Deep'])
        expect(q.locator('.tiptap strong')).to_have_text('Deep')
        expect(p.locator('.tiptap strong')).to_have_text('Deep')
        expect(p.get_by_text('Copied to Short',exact=True)).to_be_visible()
        select_word(p,5,5)
        assert p.evaluate('String(getSelection())')=='ocean'
        p.get_by_title('Send text').tap()
        p.get_by_role('button',name='Cut to Short').tap()
        expect(q.locator('.tiptap > p')).to_have_text(['Keep this','Deep','ocean'])
        expect(p.locator('.tiptap > p')).to_have_text(['Deep','green grass','red bike ride'])
        synced(p)
        tab(q,'Long')
        new_lines(q,['Another task'])
        p.get_by_title('Select All',exact=True).tap()
        p.get_by_title('Send text').tap()
        p.get_by_role('button',name='Cut to Long').tap()
        expect(q.locator('.tiptap > p')).to_have_text(['Another task','Deep','green grass','red bike ride'])
        expect(p.locator('.tiptap')).to_have_text('')
        synced(p)
        print('PASS formatted copy, partial cut, whole note cut and destination append across devices')
        if os.environ.get('NOTER_TEST_WEBKIT'):
            wk=pw.webkit.launch()
            try:
                # Mobile sizing alone still identifies as desktop Safari. Use the actual
                # iOS editor path for rapid Return, Backspace and native input tests.
                mobile=page_for(wk.new_context(viewport={'width':402,'height':874},is_mobile=True,has_touch=True,
                    user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1'))
                sign_in(mobile)
                if not setup: review_restored_copy(mobile)
                widget_setup(mobile,'webkit')
                offline_layout(mobile,'webkit')
                list_boundaries(mobile,'webkit')
                edit_steps(mobile,'webkit')
                plan_lines(mobile,'webkit')
                line_gestures(mobile,'webkit')
                new_lines(mobile,['Read mail','Call back'])
                select_word(mobile,0,9)
                assert mobile.evaluate('String(getSelection())')=='Read mail'
                mobile.get_by_title('Send text').tap()
                mobile.get_by_role('button',name='Cut to Long').tap()
                expect(mobile.locator('.tiptap > p')).to_have_text(['Call back'])
                expect(q.locator('.tiptap > p').last).to_have_text('Read mail')
                print('PASS WebKit cut removes one full line without a leftover blank')
            finally:
                wk.close()
        # In a disposable emulator only, remove every server-side note. A
        # verified empty query must never hide the last usable device copy.
        new_lines(p,['Keep the offline original'])
        before=stored(p,'notes')
        assert before
        endpoint='http://127.0.0.1:8080/v1/projects/demo-note/databases/(default)/documents/noterNotes'
        owner={'Authorization':'Bearer owner'}
        docs=p.request.get(endpoint+'?pageSize=500',headers=owner).json()['documents']
        deleted=p.request.post(endpoint.split('/noterNotes')[0]+':commit',headers=owner,
            data={'writes':[{'delete':d['name']} for d in docs]})
        assert deleted.ok
        expect(p.get_by_text('Firebase returned an incomplete notebook.',exact=False)).to_be_visible()
        expect(p.locator('.tiptap')).to_have_text('Keep the offline original')
        assert sorted((n['id'],n.get('deletedAt') is None) for n in stored(p,'notes'))==sorted((n['id'],n.get('deletedAt') is None) for n in before)
        phone.set_offline(True)
        p.reload()
        unlock(p)
        expect(p.locator('.tiptap')).to_have_text('Keep the offline original')
        print('PASS completely empty Firebase response preserves the offline notebook across reload')
        assert not errors, errors
    except Exception:
        for page in [p,q]:
            print(page.url,page.locator('body').inner_text()[:340],errors[:3])
        raise
    finally:
        browser.close()


if __name__ == '__main__':
    with sync_playwright() as playwright, TemporaryDirectory() as folder:
        run(playwright, folder)
        if os.environ.get("NOTER_TEST_WEBKIT"):
            webkit_smoke(playwright)
        send_and_merge(playwright)
