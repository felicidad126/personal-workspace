import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { html, nothing, type TemplateResult } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";
import { toolbar } from "@/shared/components/toolbar";
import { isSafeLink } from "../../model/link";
import type { EditorActions } from "./block-types";
import { inlineButtons } from "./editor-toolbar";

export interface BubbleActions extends Pick<EditorActions, "editLink"> {
  editAltText: () => void;
}

interface BubbleContent {
  buttons: TemplateResult;
  /** Seluruhnya juga ada di toolbar, sehingga boleh disembunyikan di layar sentuh. */
  isShortcut: boolean;
}

/** Tindakan untuk pilihan saat ini, ditampilkan di dekatnya. */
export function bubbleMenu(
  editor: Editor,
  host: HTMLElement,
  actions: BubbleActions,
): TemplateResult | typeof nothing {
  const content = contentFor(editor, actions);
  if (!content) return nothing;

  const { from, to } = editor.state.selection;
  const start = editor.view.coordsAtPos(from);
  const end = editor.view.coordsAtPos(to, -1);
  const origin = host.getBoundingClientRect();
  const isOneLine = start.top === end.top;

  return html`
    <div
      class="bubble"
      ?data-shortcut=${content.isShortcut}
      style=${styleMap({
        "--selection-top": `${start.top - origin.top}px`,
        "--selection-height": `${end.bottom - start.top}px`,
        "--selection-left": `${isOneLine ? start.left - origin.left : 0}px`,
        "--selection-width": isOneLine ? `${end.left - start.left}px` : "100%",
      })}
    >
      <div class="bubble-anchor"></div>
      ${toolbar({
        label: "Format pilihan",
        className: "bubble-menu",
        content: content.buttons,
        onEscape: () => editor.commands.focus(),
      })}
    </div>
  `;
}

function contentFor(editor: Editor, actions: BubbleActions): BubbleContent | undefined {
  const { selection } = editor.state;
  if (selection instanceof NodeSelection) {
    if (selection.node.type.name !== "attachmentImage") return undefined;
    return {
      buttons: textButton("Teks alternatif…", actions.editAltText),
      isShortcut: false,
    };
  }
  if (editor.isActive("codeBlock")) return undefined;
  if (!selection.empty) {
    return { buttons: inlineButtons(editor, actions, true), isShortcut: true };
  }
  if (!editor.isActive("link")) return undefined;

  const href = editor.getAttributes("link").href as string;
  return {
    buttons: html`
      <a
        class="bubble-link"
        href=${isSafeLink(href) ? href : nothing}
        target="_blank"
        rel="noopener noreferrer"
      >
        ${href}
      </a>
      ${textButton("Ubah", actions.editLink)}
    `,
    isShortcut: false,
  };
}

const textButton = (label: string, onClick: () => void): TemplateResult => html`
  <button
    class="toolbar-button toolbar-menu"
    type="button"
    data-toolbar-item
    tabindex="0"
    @click=${onClick}
  >
    ${label}
  </button>
`;
