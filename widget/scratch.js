// Scriptable on iPhone. This script never downloads executable code.
import { drawLines } from './layout.js';
import { gcm } from '@noble/ciphers/aes.js';

const origin = 'https://noter.ryankrajniak.com';
const keyName = 'com.ryankrajniak.noter.scratch.v1';
const decode = text => Uint8Array.from(Data.fromBase64String(text).getBytes());

async function preview(code) {
  if (!/^[A-Za-z0-9+/]{43}=\.[A-Za-z0-9+/]{43}=$/.test(code)) throw Error();
  const [token, key] = code.split('.');
  const request = new Request(origin + '/api/widget?check=' + Date.now());
  request.headers = { 'X-Noter-Widget': token, 'Cache-Control': 'no-store' };
  request.timeoutInterval = 8;
  request.onRedirect = () => null;
  const data = await request.loadJSON();
  if (request.response.statusCode !== 200 || !data.box || data.box.length > 4200) throw Error();
  const [nonce, ciphertext] = data.box.split('.');
  const bytes = gcm(decode(key), decode(nonce)).decrypt(decode(ciphertext));
  return JSON.parse(Data.fromBytes(Array.from(bytes)).toRawString('UTF-8'));
}

// Match the saved Home Screen link when available, otherwise use
// the manifest ID. Only explicitly opt in to the named local shortcut.
// Never pass note contents, pairing data or arbitrary URLs to Shortcuts.
function appLink() {
  const parameter = (args.widgetParameter || '').trim();
  // Opt in separately. Never replace an already working shortcut.
  if (parameter.toLowerCase() === 'fast')
    return URLScheme.forRunningScript() + '&noterOpen=1';
  if (parameter.toLowerCase() === 'shortcut')
    return 'shortcuts://run-shortcut?name=Open%20Noter';
  const path = parameter.replace(/^https:\/\/noter\.ryankrajniak\.com/i, '');
  return 'webapp://noter.ryankrajniak.com' +
    (/^\/(?:[a-z0-9_-]+(?:\/[a-z0-9_-]+)?\/?)?$/i.test(path) ? path : '/');
}

function clock(date, seconds = false) {
  const pad = n => String(n).padStart(2, '0');
  return (date.getHours() % 12 || 12) + ':' + pad(date.getMinutes()) +
    (seconds ? ':' + pad(date.getSeconds()) : '') + (date.getHours() < 12 ? ' AM' : ' PM');
}

function draw(view, message) {
  const widget = new ListWidget();
  widget.backgroundColor = new Color('#17191c');
  widget.setPadding(1, 5, 5, 5);
  widget.spacing = 0;
  const launch = appLink();
  widget.url = launch;
  widget.refreshAfterDate = new Date(Date.now() + (view ? 10 : 5) * 60000);
  const header = widget.addStack();
  header.centerAlignContent();
  header.spacing = 0;
  header.addSpacer(9);
  const title = header.addText('Scratch');
  title.url = launch;
  title.font = Font.boldSystemFont(12);
  title.textColor = new Color('#8de9cb');
  header.addSpacer();
  const refresh = header.addStack();
  refresh.centerAlignContent();
  refresh.spacing = 0;
  refresh.setPadding(3, 5, 2, 9);
  if (view) {
    const now = new Date();
    const at = new Date(view.at);
    const when = now.toDateString() === at.toDateString() ? clock(at)
      : (at.getMonth()+1) + '/' + at.getDate() + ' ' + clock(at);
    const label = refresh.addText('Preview ' + when + '  ·  Checked ' + clock(now, true));
    label.font = Font.systemFont(10);
    label.textColor = new Color('#b6bec9');
    label.lineLimit = 1;
    label.minimumScaleFactor = 0.75;
  }
  if (!config.runsInWidget || config.widgetFamily === 'medium') {
    refresh.addSpacer(5);
    // Make the whole timestamp a reload target without the large system pill.
    if (typeof refresh.setAction === 'function') {
      const icon = refresh.addText('↻');
      icon.font = Font.boldSystemFont(14);
      icon.textColor = new Color('#8de9cb');
      refresh.setAction('Refresh Scratch', {id: 'refresh'});
    } else if (typeof refresh.addRefreshButton === 'function') {
      refresh.addRefreshButton('↻');
    }
  }
  if (view?.lines?.length) {
    const body = widget.addImage(drawLines(view));
    body.url = launch;
    body.resizable = true;
    body.applyFittingContentMode();
    body.centerAlignImage();
  } else {
    widget.addSpacer(3);
    const text = widget.addText(message || 'Nothing in Scratch');
    text.url = launch;
    text.font = Font.systemFont(12);
    text.textColor = new Color('#b5bcc6');
    widget.addSpacer();
  }
  return widget;
}

export async function main() {
  // A tap runs just this fixed launch action. Don't read the Keychain,
  // request the preview, or accept a URL from the caller.
  if (config.runsInApp && args.queryParameters?.noterOpen === '1') {
    Safari.open('webapp://noter.ryankrajniak.com/base/now');
    Script.complete();
    return;
  }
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
    // Updating an existing script preserves its Keychain entry. Run it
    // in the app to check the latest preview without pasting a code again.
    if (Keychain.contains(keyName)) {
      try {
        await draw(await preview(Keychain.get(keyName))).presentMedium();
        Script.complete();
        return;
      } catch {
        // If access was revoked, offer a replacement code or Forget.
      }
    }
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
