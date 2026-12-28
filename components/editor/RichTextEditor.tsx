'use client';

import { useEditor, EditorContent } from '@tiptap/react';
import { useEffect, useState, useRef } from 'react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { ImageResize } from './ImageResize';
import Link from '@tiptap/extension-link';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Underline from '@tiptap/extension-underline';
import Placeholder from '@tiptap/extension-placeholder';

interface RichTextEditorProps {
  content: string;
  onChange: (content: string, plainText: string) => void;
  placeholder?: string;
  onEditorReady?: (editor: any) => void;
  onCreateNote?: () => void;
  userId?: string;
  noteId?: string;
  onShowToolbar?: () => void;
}

export default function RichTextEditor({
  content,
  onChange,
  placeholder = 'Start typing...',
  onEditorReady,
  onCreateNote,
  userId,
  noteId,
  onShowToolbar,
}: RichTextEditorProps) {

  
  const editor = useEditor({
    immediatelyRender: false, // Fix SSR hydration warnings
    extensions: [
      StarterKit.configure({
        // Exclude codeBlock from StarterKit since we're not using it
        codeBlock: false,
        // Ensure bulletList and orderedList are enabled
        bulletList: {
          HTMLAttributes: {
            class: 'tiptap-bullet-list',
          },
        },
        orderedList: {
          HTMLAttributes: {
            class: 'tiptap-ordered-list',
          },
        },
      }),
      TextAlign.configure({
        types: ['heading', 'paragraph', 'taskItem'],
      }),
      TextStyle,
      Color,
      Highlight.configure({
        multicolor: true,
      }),
      Underline,
      ImageResize.configure({
        inline: true,
        allowBase64: false,
      }),
      Link.configure({
        openOnClick: false,
      }),
      Table.configure({
        resizable: true,
      }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Placeholder.configure({
        placeholder: placeholder || 'Start writing...',
        emptyEditorClass: 'is-editor-empty',
      }),
    ],
    content,
    onUpdate: ({ editor }) => onChange(editor.getHTML(), editor.getText()),
    editorProps: {
      attributes: {
        class: 'prose prose-invert max-w-none focus:outline-none min-h-[400px] text-text-primary',
      },
    },
  });

  // Expose editor to parent component
  useEffect(() => {
    if (editor && onEditorReady) {
      onEditorReady(editor);
    }
  }, [editor, onEditorReady]);



  useEffect(() => {
    if (!editor || !userId || !noteId) return;
    const area = editor.view.dom;
    const transfer = (event:ClipboardEvent|DragEvent) => {
      const source = 'clipboardData' in event ? event.clipboardData : event.dataTransfer;
      const file = Array.from(source?.files ?? []).find(f=>f.type.startsWith('image/'));
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      void import('@/lib/firebase/storage').then(m=>m.uploadImage(file,userId,noteId)).then(src=>{
        if (!editor.isDestroyed) editor.chain().focus().setImage({src}).run();
      }).catch(()=>alert('Could not add the photo. Connect and choose a JPEG or PNG under 25 MB.'));
    };
    area.addEventListener('drop',transfer,true);
    area.addEventListener('paste',transfer,true);
    return ()=>{
      area.removeEventListener('drop',transfer,true);
      area.removeEventListener('paste',transfer,true);
    };
  },[editor,userId,noteId]);

  if (!editor) {
    return null;
  }


  return (
    <div className="bg-bg-primary text-text-primary min-h-[50dvh]" data-content-font-size>
      <EditorToolbar editor={editor} onCreateNote={onCreateNote} userId={userId} noteId={noteId} />
      <div className="p-4">
        <EditorContent editor={editor} />
      </div>
      <style jsx global>{`
        .tiptap {
          color: var(--text-primary);
          cursor: text;
        }
        /* Make editor clickable in blank areas */
        .tiptap p {
          min-height: 1.5em;
        }
        .tiptap ul[data-type="taskList"] {
          list-style: none;
          padding: 0;
          margin: 0;
        }
        .tiptap ul[data-type="taskList"] li {
          display: flex;
          align-items: flex-start;
          margin: 0.25rem 0;
        }
        .tiptap ul[data-type="taskList"] li > label {
          flex: 0 0 auto;
          margin-right: 0.5rem;
          margin-top: 0.125rem;
          user-select: none;
          cursor: pointer;
        }
        .tiptap ul[data-type="taskList"] li > div {
          flex: 1 1 auto;
          width: 100%;
          min-width: 0;
        }
        .tiptap ul[data-type="taskList"] input[type="checkbox"] {
          cursor: pointer;
          margin: 0;
        }
        .tiptap ul[data-type="taskList"] p {
          margin: 0;
          display: block;
          width: 100%;
        }
        /* Ensure task list items respect text alignment */
        /* TipTap applies text-align style to the <p> element, ensure it works */
        .tiptap ul[data-type="taskList"] li > div > p[style*="text-align: center"] {
          text-align: center !important;
        }
        .tiptap ul[data-type="taskList"] li > div > p[style*="text-align: right"] {
          text-align: right !important;
        }
        .tiptap ul[data-type="taskList"] li > div > p[style*="text-align: justify"] {
          text-align: justify !important;
        }
        /* Bullet and ordered list styling */
        .tiptap ul:not([data-type="taskList"]) {
          list-style-type: disc;
          padding-left: 1.5rem;
          margin: 0.5rem 0;
        }
        .tiptap ul:not([data-type="taskList"]) li {
          margin: 0.25rem 0;
        }
        .tiptap ol {
          list-style-type: decimal;
          padding-left: 1.5rem;
          margin: 0.5rem 0;
        }
        .tiptap ol li {
          margin: 0.25rem 0;
        }
        .tiptap p.is-editor-empty:first-child::before {
          color: var(--text-secondary);
        }
        /* Image styling - default max-width for images without explicit width */
        .tiptap img {
          max-width: 100%;
          height: auto;
          cursor: pointer;
          display: block;
        }
        /* Images with explicit width (set via ImageResize) will override max-width via inline style */
        @media (max-width: 768px) {
          .tiptap img {
            position: relative;
          }
        }
      `}</style>
    </div>
  );
}

function EditorToolbar({ 
  editor, 
  onCreateNote, 
  userId, 
  noteId 
}: { 
  editor: any; 
  onCreateNote?: () => void;
  userId?: string;
  noteId?: string;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);

  if (!editor) {
    return null;
  }

  // Handle image upload
  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) {
      return;
    }

    if (!userId || !noteId) {
      console.error('Cannot upload image: userId or noteId missing');
      return;
    }

    setIsUploading(true);
    try {
      const { uploadImage } = await import('@/lib/firebase/storage');
      const imageUrl = await uploadImage(file, userId, noteId);
      
      // Insert image into editor at current cursor position
      editor.chain().focus().setImage({ src: imageUrl }).run();
    } catch (error) {
      console.error('Error uploading image:', error);
      alert('Could not add the photo. Connect and choose a JPEG or PNG under 25 MB.');
    } finally {
      setIsUploading(false);
      // Reset file input so same file can be selected again
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // Check alignment states
  const isCenterActive = editor.isActive({ textAlign: 'center' });
  const isRightActive = editor.isActive({ textAlign: 'right' });
  const isJustifyActive = editor.isActive({ textAlign: 'justify' });
  
  // Only show left as active if no other alignment is set
  // This prevents default left alignment from incorrectly showing as active
  // TipTap considers left as "active" by default, so we only show it if explicitly needed
  const isLeftActive = !isCenterActive && !isRightActive && !isJustifyActive && 
                       editor.isActive({ textAlign: 'left' }) &&
                       editor.getHTML().includes('style="text-align:left"');

  return (
    <div className="editor-toolbar flex items-center gap-1 px-2 py-1 border-b border-bg-secondary bg-bg-primary sticky top-[calc(57px+var(--noter-top))] z-10 overflow-x-auto"
      onMouseDown={(event) => event.preventDefault()}>
      <div className="flex items-center gap-1 flex-nowrap min-w-0 max-w-full">
      {/* Text Formatting */}
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).toggleBold().run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive('bold') 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400 font-semibold' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Bold"
      >
        <strong>B</strong>
      </button>
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).toggleItalic().run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive('italic') 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400 font-semibold' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Italic"
      >
        <em>I</em>
      </button>
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).toggleUnderline().run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive('underline') 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400 font-semibold' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Underline"
      >
        <u>U</u>
      </button>
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).toggleStrike().run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive('strike') 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400 font-semibold' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Strikethrough"
      >
        <s>S</s>
      </button>

      {/* Lists */}
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).toggleBulletList().run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive('bulletList') 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400 font-semibold' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Bullet List"
      >
        •
      </button>
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).toggleOrderedList().run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive('orderedList') 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400 font-semibold' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Numbered List"
      >
        1.
      </button>
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).toggleTaskList().run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive('taskList') 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400 font-semibold' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Task List"
      >
        ☑
      </button>

      {/* Image Upload - Removed from toolbar, now in title bar */}

      {/* Alignment */}
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).setTextAlign('left').run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          isLeftActive 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Align Left"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <path d="M2 2h12v1H2V2zm0 3h8v1H2V5zm0 3h12v1H2V8zm0 3h8v1H2v-1z"/>
        </svg>
      </button>
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).setTextAlign('center').run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive({ textAlign: 'center' }) 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Align Center"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <path d="M2 2h12v1H2V2zm2 3h8v1H4V5zm-2 3h12v1H2V8zm2 3h8v1H4v-1z"/>
        </svg>
      </button>
      <button
        onClick={(e) => {
          e.preventDefault();
          editor.chain().focus(undefined, { scrollIntoView: false }).setTextAlign('right').run();
        }}
        className={`px-2 py-1.5 rounded transition-all text-text-primary hover:text-text-primary shrink-0 ${
          editor.isActive({ textAlign: 'right' }) 
            ? 'bg-blue-600/20 border-2 border-blue-500 text-blue-400' 
            : 'border-2 border-transparent hover:bg-bg-primary/30'
        }`}
        title="Align Right"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <path d="M2 2h12v1H2V2zm4 3h8v1H6V5zm-4 3h12v1H2V8zm4 3h8v1H6v-1z"/>
        </svg>
      </button>
      </div>
    </div>
  );
}

