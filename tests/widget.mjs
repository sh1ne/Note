// Run the exact clipboard bundle in a JavaScriptCore-like environment with
// synthetic Scriptable APIs. No Web Crypto, browser globals or live credentials.
import assert from 'node:assert/strict';
import { randomBytes, createCipheriv } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const script = await readFile('out/noter-widget.js', 'utf8');
const key = randomBytes(32), iv = randomBytes(12);
const token = randomBytes(32).toString('base64');
const code = token + '.' + key.toString('base64');
const data = { slug:'my-notebook', at: Date.now(), lines:['Read 📘','Buy milk','Write','Run'] };
const cipher = createCipheriv('aes-256-gcm',key,iv);
const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final(),cipher.getAuthTag()]);
let box = iv.toString('base64') + '.' + encrypted.toString('base64');
const keys = new Map();
let screen;
let hits = 0;
class Stack {
  rows = [];
  setPadding() {}
  addSpacer() {}
  addStack() { return this; }
  centerAlignContent() {}
  addText(text) { this.rows.push(text); return {}; }
  async presentMedium() { screen = this; }
}
async function run(family) {
  screen = undefined;
  await runInNewContext('(async()=>{' + script + '})()', {
    config: {runsInApp: !family, runsInWidget: !!family, widgetFamily: family},
    Keychain: {contains: k => keys.has(k), get: k => keys.get(k), set: (k,v) => keys.set(k,v)},
    Script: {setWidget: w => { screen = w; }, complete() {}},
    ListWidget: Stack, Color: class {}, Font: { systemFont() {}, boldSystemFont() {} },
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
      constructor(url) { assert.equal(url,'https://noter.ryankrajniak.com/api/widget'); }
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
assert.equal((await run('medium')).rows[1], 'Run Scratch in Scriptable to pair');
assert.deepEqual((await run()).rows.slice(2), data.lines);
assert.equal(keys.size,1);
const medium = await run('medium');
assert.deepEqual(medium.rows.slice(2), data.lines);
assert.equal(medium.url,'https://noter.ryankrajniak.com/my-notebook/scratch');
assert.equal((await run('accessoryRectangular')).rows[1],'Choose Medium');
assert.equal(hits,2);
box = box.slice(0,17) + (box[17] === 'A' ? 'B' : 'A') + box.slice(18);
assert.deepEqual((await run('medium')).rows, ['Scratch','Preview unavailable']);
console.log('PASS Scriptable bundle with simulated pairing, decryption, link, Lock Screen exclusion and damaged data');
