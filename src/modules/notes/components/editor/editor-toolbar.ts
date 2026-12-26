import type { Editor } from "@tiptap/core";
import { html, nothing, type TemplateResult } from "lit-html";
import {
  boldIcon,
  bulletListIcon,
  checklistIcon,
  chevronDownIcon,
  codeBlockIcon,
  codeIcon,
  italicIcon,
  linkIcon,
  orderedListIcon,
  quoteIcon,
  redoIcon,
  strikeIcon,
  undoIcon,
} from "@/shared/components/icons";
import { menuButton, type MenuItem } from "@/shared/components/menu";
import { toolbar, toolbarButton } from "@/shared/components/toolbar";
import { HEADING_LEVELS, insertTable, type EditorActions } from "./block-types";
import { blockItems } from "./blocks";
import { insertDetails } from "./details";

const separator = html`
  <span class="toolbar-separator" role="separator" aria-orientation="vertical"></span>
`;

export const editorToolbar = (editor: Editor, actions: EditorActions): TemplateResult => {
  const run = () => editor.chain().focus();
  const level = HEADING_LEVELS.find((value) =>
    editor.isActive("heading", { level: value }),
  );

  return toolbar({
    label: "Format",
    className: "editor-toolbar",
    onEscape: () => editor.commands.focus(),
    content: html`
      ${toolbarButton({
        label: "Urungkan",
        isEntry: true,
        icon: undoIcon,
        disabled: !editor.can().undo(),
        onClick: () => run().undo().run(),
      })}
      ${toolbarButton({
        label: "Ulangi",
        icon: redoIcon,
        disabled: !editor.can().redo(),
        onClick: () => run().redo().run(),
      })}
      ${separator}
      ${menuButton({
        id: "block-style-menu",
        className: "toolbar-button toolbar-menu",
        within: "toolbar",
        content: html`
          <span class="visually-hidden">Gaya paragraf:</span>
          ${level ? `Judul ${level}` : "Teks"} ${chevronDownIcon}
        `,
        items: [
          {
            label: "Teks",
            checked: !level,
            onSelect: () => run().setParagraph().run(),
          },
          ...HEADING_LEVELS.map((value) => ({
            label: `Judul ${value}`,
            checked: value === level,
            onSelect: () => run().setHeading({ level: value }).run(),
          })),
        ],
      })}
      ${inlineButtons(editor, actions, false)} ${separator}
      ${toolbarButton({
        label: "Daftar butir",
        icon: bulletListIcon,
        pressed: editor.isActive("bulletList"),
        onClick: () => run().toggleBulletList().run(),
      })}
      ${toolbarButton({
        label: "Daftar bernomor",
        icon: orderedListIcon,
        pressed: editor.isActive("orderedList"),
        onClick: () => run().toggleOrderedList().run(),
      })}
      ${toolbarButton({
        label: "Checklist",
        icon: checklistIcon,
        pressed: editor.isActive("taskList"),
        onClick: () => run().toggleTaskList().run(),
      })}
      ${toolbarButton({
        label: "Kutipan",
        icon: quoteIcon,
        pressed: editor.isActive("blockquote"),
        onClick: () => run().toggleBlockquote().run(),
      })}
      ${toolbarButton({
        label: "Blok kode",
        icon: codeBlockIcon,
        pressed: editor.isActive("codeBlock"),
        onClick: () => run().toggleCodeBlock().run(),
      })}
      ${separator}
      ${menuButton({
        id: "insert-menu",
        className: "toolbar-button toolbar-menu",
        within: "toolbar",
        content: html`Sisipkan ${chevronDownIcon}`,
        items: [
          { label: "Gambar atau file…", onSelect: actions.pickFiles },
          { label: "Halaman baru di dalam", onSelect: actions.addPage },
          { label: "Tautan ke catatan…", onSelect: actions.pickPage },
          {
            label: "Blok lipat",
            onSelect: () => {
              insertDetails(editor);
            },
          },
          {
            label: "Tabel",
            disabled: editor.isActive("table"),
            onSelect: () => insertTable(editor),
          },
          { label: "Garis pemisah", onSelect: () => run().setHorizontalRule().run() },
        ],
      })}
      ${menuButton({
        id: "block-menu",
        className: "toolbar-button toolbar-menu",
        within: "toolbar",
        content: html`Blok ${chevronDownIcon}`,
        items: () => blockItems(editor),
      })}
      ${
        editor.isActive("table")
          ? menuButton({
              id: "table-menu",
              className: "toolbar-button toolbar-menu",
              within: "toolbar",
              content: html`Tabel ${chevronDownIcon}`,
              items: tableItems(run),
            })
          : nothing
      }
    `,
  });
};

/** Format teks dalam satu baris; dipakai toolbar utama dan toolbar di dekat pilihan. */
export const inlineButtons = (
  editor: Editor,
  { editLink }: Pick<EditorActions, "editLink">,
  hasEntry: boolean,
): TemplateResult => {
  const run = () => editor.chain().focus();
  return html`
    ${toolbarButton({
      label: "Tebal",
      icon: boldIcon,
      pressed: editor.isActive("bold"),
      isEntry: hasEntry,
      onClick: () => run().toggleBold().run(),
    })}
    ${toolbarButton({
      label: "Miring",
      icon: italicIcon,
      pressed: editor.isActive("italic"),
      onClick: () => run().toggleItalic().run(),
    })}
    ${toolbarButton({
      label: "Coret",
      icon: strikeIcon,
      pressed: editor.isActive("strike"),
      onClick: () => run().toggleStrike().run(),
    })}
    ${toolbarButton({
      label: "Kode",
      icon: codeIcon,
      pressed: editor.isActive("code"),
      onClick: () => run().toggleCode().run(),
    })}
    ${toolbarButton({
      label: "Tautan",
      icon: linkIcon,
      pressed: editor.isActive("link"),
      onClick: editLink,
    })}
  `;
};

const tableItems = (run: () => ReturnType<Editor["chain"]>): MenuItem[] => [
  { label: "Tambah baris di atas", onSelect: () => run().addRowBefore().run() },
  { label: "Tambah baris di bawah", onSelect: () => run().addRowAfter().run() },
  { label: "Tambah kolom di kiri", onSelect: () => run().addColumnBefore().run() },
  { label: "Tambah kolom di kanan", onSelect: () => run().addColumnAfter().run() },
  { label: "Baris judul", onSelect: () => run().toggleHeaderRow().run() },
  { label: "Hapus baris", danger: true, onSelect: () => run().deleteRow().run() },
  { label: "Hapus kolom", danger: true, onSelect: () => run().deleteColumn().run() },
  { label: "Hapus tabel", danger: true, onSelect: () => run().deleteTable().run() },
];
