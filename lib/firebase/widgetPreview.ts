// Read rich text in an inert template. Only visible characters and two style
// bits are shared. No HTML, link targets, image data or private note IDs.
export function widgetPreview(html: string, slug: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const lines: string[] = [], styles: string[] = [];
  const chars: string[] = [];
  let marks = '';
  function flush() {
    while (chars.length && !chars.at(-1)!.trim()) chars.pop();
    if (chars.length && lines.length < 18) {
      lines.push(chars.join(''));
      styles.push(marks.slice(0, chars.length).replace(/0+$/, ''));
    }
    chars.length = 0;
    marks = '';
  }
  function visit(node: Node, style = 0, marker?: { value: string }) {
    if (lines.length >= 18) return;
    if (node.nodeType === Node.TEXT_NODE) {
      for (const c of node.nodeValue ?? '') {
        if (c === '\n') { flush(); if (lines.length >= 18) break; }
        else if (chars.length < 405 && (c.trim() || chars.length)) {
          if (marker?.value) {
            chars.push(...marker.value);
            marks += '0'.repeat(marker.value.length);
            marker.value = '';
          }
          chars.push(c.trim() ? c : ' ');
          marks += style;
        }
      }
      return;
    }
    const tag = node.nodeName;
    if (/^(IMG|SCRIPT|STYLE|TEMPLATE|INPUT|IFRAME|OBJECT|SVG)$/.test(tag)) return;
    if (tag === 'BR') { flush(); return; }
    const block = /^(P|DIV|LI|H[1-6]|TR|PRE)$/.test(tag);
    if (block) flush();
    if (/^(STRONG|B|H[1-6])$/.test(tag)) style |= 1;
    if (tag === 'U') style |= 2;
    // Browser list markers aren't text nodes. Follow each list's own
    // counter and prefix only the first visible text of each item.
    let next = tag === 'OL' ? (node as HTMLOListElement).start : 1;
    for (const child of node.childNodes) {
      if (child.nodeName === 'LI' && tag === 'OL') {
        const item = child as HTMLLIElement;
        if (item.hasAttribute('value')) next = item.value;
        visit(child, style, { value: next++ + '. ' });
      } else visit(child, style, marker);
      if (lines.length >= 18) break;
    }
    if (block) flush();
  }
  visit(template.content);
  flush();
  const encoder = new TextEncoder();
  const at = Date.now();
  // Preserve the existing size limit for older installed scripts, including
  // worst-case UTF-8 and JSON escaping. Trim only the end of the preview.
  for (;;) {
    const bytes = encoder.encode(JSON.stringify({ lines, styles, slug, at }));
    if (bytes.length <= 3000) return bytes;
    if (!lines.length) throw Error('Invalid widget address');
    lines.pop();
    styles.pop();
  }
}
