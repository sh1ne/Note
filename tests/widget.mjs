// Run the exact clipboard bundle in a JavaScriptCore-like environment with
// synthetic Scriptable APIs. No Web Crypto, browser globals or live credentials.
import assert from 'node:assert/strict';
import { randomBytes, createCipheriv } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const script = await readFile('out/noter-widget.js', 'utf8');
const key = randomBytes(32);
const token = randomBytes(32).toString('base64');
const code = token + '.' + key.toString('base64');
const data = { slug:'my-notebook', at: Date.now(), lines:['Meal prep: today','Buy milk','Write','Run', ...Array.from({length:14}, (_,i) => 'Row '+i)],
  styles:['3333333333'] };
function seal(view) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(view)),cipher.final(),cipher.getAuthTag()]);
  return iv.toString('base64') + '.' + encrypted.toString('base64');
}
let box = seal(data);
const keys = new Map();
let screen;
let hits = 0;
class Size { constructor(x,y) { this.x=x; this.y=y; } }
class Canvas {
  texts = [];
  rects = [];
  setTextColor() {}
  setFillColor() {}
  setFont(font) { this.font = font; }
  drawText(text, pos) { this.texts.push({ text, pos, font:this.font }); }
  fillRect(rect) { this.rects.push(rect); }
  getImage() { return this; }
}
class Stack {
  rows = [];
  addImage(canvas) {
    this.canvas = canvas;
    return this.body = {applyFittingContentMode() {}, centerAlignImage() {}};
  }
  addRefreshButton(name) { this.refresh = name; }
  setAction(label, options) { this.action = [label,options.id]; }
  setPadding(...insets) { (this.insets ||= []).push(insets); }
  addSpacer() {}
  addStack() { return this; }
  centerAlignContent() {}
  addText(text) { this.rows.push(text); const item = {}; if (text === "Scratch") this.title = item; return item; }
  async presentMedium() { screen = this; }
}
let opened;
async function run(family, widgetParameter = null, queryParameters = {}) {
  screen = undefined;
  await runInNewContext('(async()=>{' + script + '})()', {
    Safari: { open: url => { opened = url; } },
    URLScheme: { forRunningScript: () => 'scriptable:///run?scriptName=Scratch' },
    args: {widgetParameter, queryParameters}, config: {runsInApp: !family, runsInWidget: !!family, widgetFamily: family},
    Keychain: {contains: k => keys.has(k), get: k => keys.get(k), set: (k,v) => keys.set(k,v)},
    Script: {setWidget: w => { screen = w; }, complete() {}},
    ListWidget: Stack, Color: class {}, Font: {
      boldSystemFont: n => 'bold '+n, systemFont: n => 'regular '+n },
    DrawContext:Canvas, Point:Size, Size, Rect:class { constructor(x,y,w,h) { Object.assign(this,{x,y,w,h}); } },
    Alert: class {
      addSecureTextField() {} addAction() {} addCancelAction() {}
      async presentAlert() { return 0; }
      textFieldValue() { return code; }
    },
    Data: {
      fromBase64String: s => ({getBytes: () => [...Buffer.from(s,'base64')]}),
      fromBytes: b => ({toRawString: () => Buffer.from(b).toString('utf8')}),
    },
    Request: class {
      constructor(url) { assert.match(url,/^https:\/\/noter\.ryankrajniak\.com\/api\/widget\?check=\d+$/); }
      async loadJSON() {
        assert.equal(this.headers['X-Noter-Widget'], token);
        assert.equal(this.onRedirect(), null);
        this.response = {statusCode:200};
        hits++;
        return {box};
      }
    },
  });
  return screen;
}
assert.equal((await run('medium')).rows.at(-1), 'Run Scratch in Scriptable to pair');
assert.equal((await run()).canvas.texts[0].text,'Meal prep:');
assert.equal(keys.size,1);
const medium = await run('medium');
assert.deepEqual(medium.action,['Refresh Scratch','refresh']);
assert.equal(medium.spacing,0);
assert.deepEqual(medium.insets[0],[1,5,5,5]);
assert.match(medium.rows[1],/^Preview .*Checked .+:..:.. [AP]M$/);
assert.equal(medium.rows[2],'↻');
const {texts, rects} = medium.canvas;
assert.equal(texts[0].font,'bold 12');
assert.equal(texts[1].font,'regular 12');
assert.equal(texts[1].text,' today');
assert.equal(texts.at(-1).text,'Row 13');
assert(texts.at(-1).pos.x>150 && texts.every(t=>t.pos.y+14<=132));
assert(rects.some(rect=>rect.h<1 && rect.w>55 && rect.w<71));
assert.equal((await run()).canvas.texts[0].text,'Meal prep:');
assert.equal(medium.url,'webapp://noter.ryankrajniak.com/');
assert.equal(medium.body.url,medium.url);
assert.equal(medium.title.url,medium.url);
assert.equal((await run('accessoryRectangular')).rows[1],'Choose Medium');
assert.equal(hits,3);
assert.equal((await run('medium','https://noter.ryankrajniak.com/base/now')).body.url,'webapp://noter.ryankrajniak.com/base/now');
const fast = await run('medium', 'fast');
for (const target of [fast, fast.title, fast.body])
  assert.equal(target.url, 'scriptable:///run?scriptName=Scratch&noterOpen=1');
const requests = hits;
assert.equal(await run(null, null, {noterOpen:'1', url:'https://example.org/'}), undefined);
assert.equal(opened, 'webapp://noter.ryankrajniak.com/base/now');
assert.equal(hits, requests);
assert.deepEqual(fast.action,['Refresh Scratch','refresh']);
console.log('PASS fast tap opens only the installed Noter link without a preview request');
const shortcut = await run('medium',' Shortcut ');
for (const target of [shortcut, shortcut.body, shortcut.title])
  assert.equal(target.url,'shortcuts://run-shortcut?name=Open%20Noter');
assert.deepEqual(shortcut.action,['Refresh Scratch','refresh']);
assert.equal(keys.size,1);
console.log('PASS shortcut on widget, note text and title, independent refresh and existing pairing');
assert.equal((await run('medium','shortcut?input=clipboard')).url,medium.url);
assert.equal((await run('medium','https://noter.ryankrajniak.com/')).url,'webapp://noter.ryankrajniak.com/');
assert.equal((await run('medium','https://example.com/')).url,medium.url);
assert.equal((await run('medium','//example.com')).url,medium.url);
assert.equal((await run('medium','/a/b?code=private')).url,medium.url);
const sentence = 'A longer entry should wrap onto several lines without splitting a word or losing the end of the text.';
box = seal({...data,lines:[sentence,'One more'],styles:[]});
const wide = (await run('medium')).canvas.texts;
assert.equal(wide.map(t=>t.text).join(' '), sentence+' One more');
assert(wide.length>=3 && wide.every(t=>t.pos.x===1 && t.text.length<=60));
// The installed script can read a first-generation preview before Noter upgrades it.
box = seal({slug:'my-notebook', at:Date.now(),lines:['Original']});
assert.equal((await run('medium')).canvas.texts[0].text,'Original');
box = box.slice(0,17) + (box[17] === 'A' ? 'B' : 'A') + box.slice(18);
assert.deepEqual((await run('medium')).rows, ['Scratch','↻','Preview unavailable']);
delete Stack.prototype.setAction;
assert.equal((await run('medium')).refresh,'↻');
console.log('PASS Scriptable bundle with simulated pairing, bold, underline, 18 lines, refresh, link, Lock Screen exclusion and damaged data');

// Even on a stalled connection, both entry points should use the installed
// public shell. Neither a sign-in navigation nor a private API can use it.
{
  const origin = 'https://noter.test';
  const html = await readFile('out/index.html');
  const sw = await readFile('out/sw.js', 'utf8');
  const { createHash } = await import('node:crypto');
  const build = createHash('sha256').update(html).digest('hex');
  const cached = new Response(html);
  let handle, network = 0;
  runInNewContext(sw, {
    self: { location: { href: origin + '/sw.js?v=previous' },
      addEventListener(type, fn) { if (type === 'fetch') handle = fn; } },
    location: { origin }, URL, Response, setTimeout,
    caches: { async open(name) {
      assert.equal(name, 'note-shell-' + build);
      return { match: async path => path === '/' ? cached : undefined };
    } },
    fetch: async () => { network++; return new Response('online'); },
  });
  function open(path) {
    let result;
    handle({ request: { url: origin + path, mode: 'navigate', method: 'GET', cache: 'default' },
      respondWith(promise) { result = promise; } });
    return result;
  }
  for (const path of ['/base/now', '/my-notebook/scratch']) assert.equal(await open(path), cached);
  for (const path of ['/login', '/api/widget', '/api/backup']) assert.equal(open(path), undefined);
  assert.equal(network, 0);
  console.log('PASS cached launches use this build without waiting for network, private routes excluded');
}
