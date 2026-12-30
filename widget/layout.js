// The medium widget uses a single wide column unless reading down two
// columns would fit more complete entries. Count emoji as two cells.
function wrap(view, width) {
  const rows = [];
  let completed = 0;
  for (let i = 0; i < view.lines.length; i++) {
    const marks = view.styles?.[i] || '';
    const chars = Array.from(view.lines[i], (text, index) => ({
      text, mark: Number(marks[index]) || 0,
      width: /[\u0300-\u036f\u200d\ufe0e\ufe0f]/u.test(text) ? 0 :
        /[\u2e80-\u9fff\uac00-\ud7af\uff01-\uff60\u{1f000}-\u{1faff}]/u.test(text) ? 2 : 1,
    }));
    for (let start = 0; start < chars.length;) {
      let end = start, gap = start, used = 0;
      while (end < chars.length && used + chars[end].width <= width) {
        used += chars[end].width;
        if (chars[end].text === ' ') gap = end;
        end++;
      }
      if (end < chars.length && gap > start && chars[end].text !== ' ') end = gap;
      rows.push(chars.slice(start, end));
      if (rows.length > (width === 45 ? 9 : 18)) return { rows, completed };
      start = end;
      while (chars[start]?.text === ' ') start++;
    }
    completed++;
  }
  return { rows, completed };
}

export function drawLines(view) {
  const wide = wrap(view, 45);
  const narrow = wide.rows.length > 9 && wrap(view, 21);
  const two = narrow && narrow.completed > wide.completed;
  const { rows } = two ? narrow : wide;
  const canvas = new DrawContext();
  canvas.size = new Size(336, 132);
  canvas.respectScreenScale = true;
  canvas.opaque = false;
  const white = new Color('#F5F7F8');
  const regular = Font.regularMonospacedSystemFont(12);
  const bold = Font.boldMonospacedSystemFont(12);
  canvas.setTextColor(white);
  canvas.setFillColor(white);
  const height = two ? Math.min(9, Math.ceil(rows.length / 2)) : 9;
  const step = Math.min(17, 132 / Math.min(height, rows.length));
  if (two) {
    canvas.setFillColor(new Color('#3B4045'));
    canvas.fillRect(new Rect(167, 2, 1, 126));
    canvas.setFillColor(white);
  }
  for (let r = 0; r < Math.min(rows.length, two ? 18 : 9); r++) {
    const row = rows[r];
    let x = r < height ? 2 : 177;
    const y = (r % height) * step;
    // WidgetText has no underline attribute. Paint each run and its line
    // together, using the same cell width in regular and bold.
    for (let i = 0; i < row.length;) {
      const mark = row[i].mark;
      let text = '', cells = 0;
      while (i < row.length && row[i].mark === mark) {
        text += row[i].text;
        cells += row[i++].width;
      }
      canvas.setFont(mark & 1 ? bold : regular);
      canvas.drawText(text, new Point(x, y));
      if (mark & 2) canvas.fillRect(new Rect(x, y + 13, cells * 7.23, 0.9));
      x += cells * 7.23;
    }
  }
  return canvas.getImage();
}
