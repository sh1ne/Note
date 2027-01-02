'use client';

import { revealCaret, useEditorViewport, useTextTap } from './viewport';
import { useEditor, EditorContent, useEditorState, type Editor } from '@tiptap/react';
import { AllSelection, Selection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import PhotoViewer from './PhotoViewer';
import LineControls from './LineControls';
import { TaskFields } from './taskFields';
import { EditSteps, mobileReturn } from './editSteps';
import { listKeyDown, listBeforeInput } from './numberedBackspace';
import { useEffect } from 'react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import { ImageResize } from './ImageResize';
import Link from '@tiptap/extension-link';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Underline from '@tiptap/extension-underline';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

interface RichTextEditorProps {
  content: string;
  onChange: (content: string, plainText: string) => void;
  placeholder?: string;
  photoButton: React.ReactNode;
  onEditorReady?: (editor: Editor) => void;
  onPhoto: (file: File) => Promise<void>;
}

export default function RichTextEditor({
  content,
  onChange,
  placeholder = 'Start writing...',
  onEditorReady,
  onPhoto,
  photoButton,
}: RichTextEditorProps) {

  
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    extensions: [
      TaskFields,
      EditSteps,
      StarterKit.configure({
        history: { depth: 200, newGroupDelay: Number.MAX_SAFE_INTEGER },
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
    ],
    content,
    onUpdate: ({ editor }) => onChange(editor.getHTML(), editor.getText()),
    editorProps: {
      handleScrollToSelection: revealCaret,
      handleKeyDown: listKeyDown,
      handleDOMEvents: {
        keydown: mobileReturn,
        beforeinput: listBeforeInput,
      },
      // Only a single empty paragraph needs a hint. Avoid scanning every row.
      decorations({ doc }) {
        const first = doc.firstChild;
        if (doc.childCount !== 1 || first?.type.name !== 'paragraph' || first.content.size) return null;
        return DecorationSet.create(doc, [
          Decoration.node(0, first.nodeSize, { 'data-placeholder': placeholder }),
        ]);
      },
      attributes: {
        class: 'prose prose-invert max-w-none focus:outline-none text-text-primary',
      },
    },
  });

  useEditorViewport(editor);
  useTextTap(editor);

  // Expose editor to parent component
  useEffect(() => {
    if (editor && onEditorReady) {
      onEditorReady(editor);
    }
  }, [editor, onEditorReady]);



  useEffect(() => {
    if (!editor) return;
    const area = editor.view.dom;
    const transfer = (event:ClipboardEvent|DragEvent) => {
      const source = 'clipboardData' in event ? event.clipboardData : event.dataTransfer;
      const file = Array.from(source?.files ?? []).find(f=>f.type.startsWith('image/'));
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      void onPhoto(file);
    };
    area.addEventListener('drop',transfer,true);
    area.addEventListener('paste',transfer,true);
    return ()=>{
      area.removeEventListener('drop',transfer,true);
      area.removeEventListener('paste',transfer,true);
    };
  },[editor, onPhoto]);

  if (!editor) {
    return null;
  }


  return (
    <div className="editor-document w-full max-w-4xl mx-auto bg-bg-primary text-text-primary" data-content-font-size>
      <EditorToolbar editor={editor} photoButton={photoButton} />
      <PhotoViewer editor={editor} />
      <div className="editor-scroll">
        <div className="writing-surface pt-3 pl-[3px]">
          <EditorContent editor={editor} />
          <LineControls editor={editor} />
        </div>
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
        .tiptap ul:not([data-type="taskList"]) {
          list-style: disc outside;
          padding-inline-start: 1.1em;
          margin: 0;
        }
        .tiptap ol {
          list-style: none;
          font-variant-numeric: tabular-nums;
          --number-width: 1ch;
          --gutter: calc(var(--number-width) + .6em);
          padding-inline-start: var(--gutter);
          margin: 0;
        }
        /* Native outside markers are right-aligned with a browser-specific
           offset. Pin the actual ordinal to the same edge as a plain line.
           Keep the built-in list counter so pasted starts and nesting work. */
        .tiptap ol > li { position: relative; }
        .tiptap ol > li::before {
          content: counter(list-item) ".";
          position: absolute;
          inset-inline-start: calc(-1 * var(--gutter));
          top: 0;
          user-select: none;
          -webkit-user-select: none;
        }
        .tiptap :is(ol,ul:not([data-type="taskList"])) > li {
          margin: 0;
          padding: 0;
        }
        /* Image styling - default max-width for images without explicit width */
        .tiptap img {
          max-width: 100%;
          height: auto;
          cursor: zoom-in;
          -webkit-touch-callout: none;
          -webkit-user-drag: none;
          -webkit-user-select: none;
          user-select: none;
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

const tools = [
  ['Bold', 'bold', 'toggleBold', <strong key="b">B</strong>],
  ['Italic', 'italic', 'toggleItalic', <em key="i">I</em>],
  ['Underline', 'underline', 'toggleUnderline', <u key="u">U</u>],
  ['Strikethrough', 'strike', 'toggleStrike', <s key="s">S</s>],
  ['Bullet List', 'bulletList', 'toggleBulletList', '•'],
  ['Numbered List', 'orderedList', 'toggleOrderedList', '1.'],
  ['Task List', 'taskList', 'toggleTaskList', <svg key="check" width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="2" width="16" height="16" rx="3"/><path d="m6 10 3 3 5-6"/></svg>],
] as const;
const alignments = ['Left', 'Center', 'Right'] as const;

function EditorToolbar({ editor, photoButton }: { editor: Editor; photoButton: React.ReactNode }) {
  // Read both the current selection and the marks queued at a collapsed caret.
  const pressed = useEditorState({
    editor,
    selector: ({editor: ed}) => [
      ...tools.map(([, name]) => ed.isFocused && ed.isActive(name)),
      ...alignments.map((name) => ed.isFocused && ed.isActive({ textAlign: name.toLowerCase() })),
    ],
  });
  function step() {
    // Start a separate undo group even for two rapid formatting taps.
    return editor.chain().command(({tr}) => { closeHistory(tr); return true; });
  }
  return (
    <div className="editor-toolbar flex items-center gap-1 px-2 py-1 border-b border-bg-secondary bg-bg-primary shrink-0 z-10 overflow-x-auto"
      onMouseDown={event => event.preventDefault()} role="group" aria-label="Text formatting">
      {tools.map(([label, name, command, icon], index) => (
        <button key={name} type="button" title={label} aria-label={label} aria-pressed={pressed[index]}
          onClick={() => {
            const action = step();
            const { doc, selection } = editor.state;
            // A document-wide selection starts outside the list. Use the
            // actual item range when toggling a whole list back to plain lines.
            if (selection instanceof AllSelection && doc.childCount === 1 && doc.firstChild?.type.name === name &&
                ['bulletList', 'orderedList', 'taskList'].includes(name)) {
              action.setTextSelection({ from: Selection.atStart(doc).from, to: Selection.atEnd(doc).to });
            }
            action[command]().run();
            editor.view.focus();
          }}>
          {icon}
        </button>
      ))}
      {alignments.map((name, index) => (
        <button type="button" key={name} title={'Align ' + name} aria-label={'Align ' + name}
          aria-pressed={pressed[tools.length + index]}
          onClick={() => {
            step().setTextAlign(name.toLowerCase()).run();
            editor.view.focus();
          }}>
          <svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d={`M2 2h12v1.5H2zM${2+index*2} 5h8v1.5h-8zM2 8h12v1.5H2zM${2+index*2} 11h8v1.5h-8z`}/>
          </svg>
        </button>
      ))}
      {photoButton}
    </div>
  );
}
