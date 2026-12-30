import type { Node } from '@tiptap/pm/model';

// A copy event can still work in a standalone web app when writeText fails.
// Supply only plain text, even if the editor's current selection spans lines.
function copyEvent(text: string) {
  let provided = false;
  function onCopy(event: ClipboardEvent) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.isTrusted || !event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    provided = true;
  }
  document.addEventListener('copy', onCopy, true);
  try {
    // WebKit returns false for a canceled default copy even when the browser
    // accepted the replacement text. Require an actual browser copy event.
    document.execCommand('copy');
    return provided;
  } catch {
    return false;
  } finally {
    document.removeEventListener('copy', onCopy, true);
  }
}

// Start in touchend while the browser still recognizes the user gesture.
// Never read back the user's clipboard to verify a write.
export async function copyLineText(node: Node) {
  const text = node.textBetween(0, node.content.size, '\n',
    leaf => leaf.type.name === 'hardBreak' ? '\n' : '');
  if (!text.trim()) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyEvent(text);
  }
}
