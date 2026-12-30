import type { Note } from '../types';
import type { Base } from '../utils/localStorage';

// Only merge when a common base identifies independent edits. Reordered,
// repeated, removed and formatted lines need more than position
// to establish identity. Preserve both versions if there's any ambiguity.
function lines(content: string) {
  const rows = content.match(/<p>[^<>\n\r]+<\/p>/g);
  return rows && rows.join('') === content && new Set(rows).size === rows.length ? rows : null;
}

export function mergeChanges(base: Base | undefined, local: Note, remote: Note) {
  if (!base || local.id !== remote.id || local.tabId !== remote.tabId || remote.deletedAt) return;
  const title = local.title === base.title ? remote.title : local.title;
  if (local.title !== base.title && remote.title !== base.title && local.title !== remote.title) return;
  if (base.content === local.content) return { ...remote, title };
  if (base.content === remote.content || local.content === remote.content) return { ...local, title };
  if (local.images.length || remote.images.length) return;
  const old = lines(base.content), left = lines(local.content), right = lines(remote.content);
  if (!old || !left || !right) return;
  const a = local.contentPlain.split('\n\n'), b = remote.contentPlain.split('\n\n');
  if (a.length !== left.length || b.length !== right.length) return;
  // Both devices appended whole, distinct paragraphs to the same unchanged
  // original. Keep the server order, then the offline additions. If the
  // original or either addition overlaps, preserve separate copies instead.
  if (left.length > old.length && right.length > old.length &&
      old.every((row, i) => left[i] === row && right[i] === row && a[i] === b[i])) {
    const combined = [...right, ...left.slice(old.length)];
    if (new Set(combined).size !== combined.length) return;
    return { ...remote, title, content: combined.join(''),
      contentPlain: [...b, ...a.slice(old.length)].join('\n\n') };
  }
  if (old.length !== left.length || old.length !== right.length) return;
  const originals = new Set(old);
  const html: string[] = [], text: string[] = [];
  for (let i = 0; i < old.length; i++) {
    const x = left[i] !== old[i], y = right[i] !== old[i];
    if ((x && originals.has(left[i])) || (y && originals.has(right[i]))) return;
    if (x && y && left[i] !== right[i]) return;
    html.push(x ? left[i] : right[i]);
    text.push(x ? a[i] : b[i]);
  }
  if (new Set(html).size !== old.length) return;
  return { ...local, title, content: html.join(''), contentPlain: text.join('\n\n') };
}
