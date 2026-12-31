// DrawContext doesn't expose text measurement. Budget points for the iOS
// system font and draw complete runs so the system handles kerning and emoji.
function advance(c, bold) {
  if (/[\u0300-\u036f\u200d\ufe0e\ufe0f]/u.test(c)) return 0;
  if (/[\u2e80-\u9fff\uac00-\ud7af\uff01-\uff60\u{1f000}-\u{1faff}]/u.test(c)) return 14;
  const width = /[ ilI.,:;'!|]/.test(c) ? 3.2 : /[jfrt()\-\/]/.test(c) ? 4.7 :
    /[MWm@%]/.test(c) ? 10.8 : /[A-Z0-9w#&]/.test(c) ? 8.2 : 6.9;
  return bold ? width + 0.45 : width;
}

function wrap(view, width, limit) {
  const rows = [];
  let completed = 0;
  for (let i = 0; i < view.lines.length; i++) {
    const marks = view.styles?.[i] || '';
    const chars = Array.from(view.lines[i], (text, index) => {
      const mark = Number(marks[index]) || 0;
      return {text, mark, width: advance(text, mark & 1)};
    });
    for (let start = 0; start < chars.length;) {
      let end = start, gap = start, used = 0;
      while (end < chars.length && used + chars[end].width <= width) {
        used += chars[end].width;
        if (chars[end].text === ' ') gap = end;
        end++;
      }
      if (end < chars.length && gap > start && chars[end].text !== ' ') end = gap;
      rows.push(chars.slice(start, end));
      if (rows.length > limit) return { rows, completed };
      start = end;
      while (chars[start]?.text === ' ') start++;
    }
    completed++;
  }
  return { rows, completed };
}

export function drawLines(view) {
  const wide = wrap(view, 340, 9);
  const narrow = wide.rows.length > 9 && wrap(view, 165, 18);
  const two = narrow && narrow.completed > wide.completed;
  const { rows } = two ? narrow : wide;
  const canvas = new DrawContext();
  canvas.size = new Size(350, 132);
  canvas.respectScreenScale = true;
  canvas.opaque = false;
  const white = new Color('#F5F7F8');
  const regular = Font.systemFont(12);
  const bold = Font.boldSystemFont(12);
  canvas.setTextColor(white);
  const height = two ? Math.min(9, Math.ceil(rows.length / 2)) : 9;
  const step = Math.min(17, 132 / Math.min(height, rows.length));
  if (two) {
    canvas.setFillColor(new Color('#3B4045'));
    canvas.fillRect(new Rect(174.5, 1, 0.8, 128));
  }
  canvas.setFillColor(white);
  for (let r = 0; r < Math.min(rows.length, two ? 18 : 9); r++) {
    const row = rows[r];
    const y = (r % height) * step;
    // The very bottom line needs a few more points for the rounded corner.
    let x = r >= height ? 179 : y > 114 ? 6 : 1;
    for (let i = 0; i < row.length;) {
      const mark = row[i].mark;
      let text = '', width = 0;
      while (i < row.length && row[i].mark === mark) {
        text += row[i].text;
        width += row[i++].width;
      }
      canvas.setFont(mark & 1 ? bold : regular);
      canvas.drawText(text, new Point(x, y));
      if (mark & 2) canvas.fillRect(new Rect(x, y + 13, width, 0.85));
      x += width;
    }
  }
  return canvas.getImage();
}
