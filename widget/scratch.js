// Scriptable on iPhone. This script never downloads executable code.
import { gcm } from '@noble/ciphers/aes.js';

const origin = 'https://noter.ryankrajniak.com';
const keyName = 'com.ryankrajniak.noter.scratch.v1';
const decode = text => Uint8Array.from(Data.fromBase64String(text).getBytes());

async function preview(code) {
  if (!/^[A-Za-z0-9+/]{43}=\.[A-Za-z0-9+/]{43}=$/.test(code)) throw Error();
  const [token, key] = code.split('.');
  const request = new Request(origin + '/api/widget');
  request.headers = { 'X-Noter-Widget': token, 'Cache-Control': 'no-store' };
  request.timeoutInterval = 8;
  request.onRedirect = () => null;
  const data = await request.loadJSON();
  if (request.response.statusCode !== 200 || !data.box || data.box.length > 4200) throw Error();
  const [nonce, ciphertext] = data.box.split('.');
  const bytes = gcm(decode(key), decode(nonce)).decrypt(decode(ciphertext));
  return JSON.parse(Data.fromBytes(Array.from(bytes)).toRawString('UTF-8'));
}

function draw(view, message) {
  const widget = new ListWidget();
  widget.backgroundColor = new Color('#17191c');
  widget.setPadding(14, 17, 14, 17);
  widget.url = origin + (view ? '/' + encodeURIComponent(view.slug) + '/scratch' : '/');
  widget.refreshAfterDate = new Date(Date.now() + (view ? 15 : 5) * 60000);
  const header = widget.addStack();
  header.centerAlignContent();
  const title = header.addText('Scratch');
  title.font = Font.boldSystemFont(16);
  title.textColor = new Color('#8de9cb');
  if (view) {
    header.addSpacer();
    const date = new Date(view.at);
    const time = (date.getHours() % 12 || 12) + ':' + String(date.getMinutes()).padStart(2, '0') +
      (date.getHours() < 12 ? ' AM' : ' PM');
    const label = header.addText((date.getMonth()+1) + '/' + date.getDate() + '  ' + time);
    label.font = Font.systemFont(12);
    label.textColor = new Color('#a5acb6');
  }
  widget.addSpacer(6);
  const rows = view?.lines?.length ? view.lines : [message || 'Nothing in Scratch'];
  for (const line of rows.slice(0, 4)) {
    const text = widget.addText(line);
    text.font = Font.systemFont(15);
    text.textColor = new Color(view ? '#f7f9fa' : '#b5bcc6');
    text.lineLimit = 1;
    widget.addSpacer(3);
  }
  widget.addSpacer();
  return widget;
}

export async function main() {
  if (config.runsInWidget) {
    let widget;
    if (config.widgetFamily !== 'medium') {
      widget = draw(null, 'Choose Medium');
    } else if (!Keychain.contains(keyName)) {
      widget = draw(null, 'Run Scratch in Scriptable to pair');
    } else {
      try {
        widget = draw(await preview(Keychain.get(keyName)));
      } catch {
        widget = draw(null, 'Preview unavailable');
      }
    }
    Script.setWidget(widget);
  } else if (config.runsInApp) {
    const prompt = new Alert();
    prompt.title = 'Pair Scratch';
    prompt.message = 'Paste the private code from Noter → More → iPhone widget.';
    prompt.addSecureTextField('Pairing code', '');
    prompt.addAction('Pair');
    if (Keychain.contains(keyName)) prompt.addDestructiveAction('Forget code');
    prompt.addCancelAction('Cancel');
    const choice = await prompt.presentAlert();
    if (choice === 1) Keychain.remove(keyName);
    if (choice === 0) {
      try {
        const code = prompt.textFieldValue(0).trim();
        const view = await preview(code);
        Keychain.set(keyName, code);
        await draw(view).presentMedium();
      } catch {
        const error = new Alert();
        error.title = 'Couldn’t load Scratch';
        error.message = 'Check the pairing code and connection. If you just enabled it, try again in a minute.';
        error.addAction('OK');
        await error.presentAlert();
      }
    }
  }
  Script.complete();
}
