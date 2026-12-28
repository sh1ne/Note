'use client';

import Image from '@tiptap/extension-image';
import { photoID, pictureURL } from '@/lib/firebase/storage';

const size = (value: unknown) =>
  ['100px', '150px', '300px', '500px', '100%'].includes(String(value)) ? String(value) : 'auto';
export const ImageResize = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-noter-photo'),
        renderHTML: (attrs) => ({ 'data-noter-photo': attrs.src }),
      },
      width: {
        default: 'auto',
        parseHTML: (element) => size(element.getAttribute('width') || element.style.width),
        renderHTML: (attrs) => ({ width: size(attrs.width) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'img[data-noter-photo^="noter-photo:"]' }];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('img');
      dom.alt = 'Loading picture…';
      dom.style.cssText = 'max-width:100%;height:auto;display:block;width:' + size(node.attrs.width);
      const id = photoID(String(node.attrs.src));
      let active = true;
      let url = '';
      const read = async () => {
        if (!id || url || !active) return;
        try {
          const next = await pictureURL(id);
          if (!active || url) {
            URL.revokeObjectURL(next);
            return;
          }
          url = next;
          dom.src = url;
          dom.alt = 'Note picture';
        } catch {
          dom.alt = 'Picture unavailable. Reconnect and reopen the note.';
        }
      };
      window.addEventListener('online', read);
      void read();
      return {
        dom,
        destroy() {
          active = false;
          window.removeEventListener('online', read);
          if (url) URL.revokeObjectURL(url);
        },
      };
    };
  },
});
