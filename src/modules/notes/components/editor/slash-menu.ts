import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { styleMap } from "lit-html/directives/style-map.js";
import { BLOCK_TYPES, type BlockType, type EditorActions } from "./block-types";

const ID = "slash-menu";
const MAX_QUERY = 24;
/** Tinggi menu bila tempatnya cukup, sama dengan `max-block-size` di CSS. */
const PREFERRED_HEIGHT = 320;
const GAP = 8;

interface SlashState {
  /** Letak garis miringnya. */
  from: number;
  query: string;
  active: number;
}

interface SlashOptions {
  actions: EditorActions;
}

const key = new PluginKey<SlashState | undefined>(ID);

/** Garis miring di awal kata, tepat sebelum kursor, beserta yang diketik setelahnya. */
function findSlash({ selection }: EditorState): Omit<SlashState, "active"> | undefined {
  const { $from, empty } = selection;
  if (!empty || !["paragraph", "heading"].includes($from.parent.type.name)) return;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  const at = before.lastIndexOf("/");
  const query = before.slice(at + 1);
  if (at < 0 || /\S/.test(before.charAt(at - 1))) return;
  if (/^\s/.test(query) || query.length > MAX_QUERY) return;
  return { from: $from.start() + at, query };
}

function matchesOf(state: EditorState, { query }: SlashState): readonly BlockType[] {
  const wanted = query.trim().toLowerCase();
  const { $from } = state.selection;
  const isInTable = Array.from({ length: $from.depth }, (_, depth) =>
    $from.node(depth),
  ).some(({ type }) => type.name === "table");
  return BLOCK_TYPES.filter(
    ({ label, keywords }) =>
      !(isInTable && label === "Tabel") &&
      ` ${label} ${keywords}`.toLowerCase().includes(` ${wanted}`),
  );
}

function choose(editor: Editor, type: BlockType, actions: EditorActions): void {
  const slash = key.getState(editor.state);
  if (!slash) return;
  editor
    .chain()
    .focus()
    .deleteRange({ from: slash.from, to: editor.state.selection.from })
    .run();
  type.apply(editor, actions);
}

/** Mengetik `/` menawarkan bentuk blok; yang diketik setelahnya menyaring pilihannya. */
export const SlashMenu = Extension.create<SlashOptions>({
  name: "slashMenu",
  // Panah dan Enter lebih dulu milik menu ini, sebelum daftar dan tabel.
  priority: 1000,

  addProseMirrorPlugins() {
    const { editor, options } = this;
    return [
      new Plugin<SlashState | undefined>({
        key,
        state: {
          init: () => undefined,
          apply(tr, current, _, state) {
            const change = tr.getMeta(key) as number | "close" | undefined;
            const slash = findSlash(state);
            if (!slash || change === "close") return undefined;
            if (current && tr.mapping.map(current.from) === slash.from) {
              const isSame = current.query === slash.query;
              return { ...slash, active: change ?? (isSame ? current.active : 0) };
            }
            // Hanya untuk yang baru diketik, bukan saat kursor melewati teks yang sudah ada.
            const isTyped =
              tr.docChanged && !tr.getMeta("paste") && !tr.getMeta("preventUpdate");
            return isTyped && slash.query === "" ? { ...slash, active: 0 } : undefined;
          },
        },
        props: {
          attributes(state): Record<string, string> {
            const slash = key.getState(state);
            return slash && matchesOf(state, slash).length > 0
              ? {
                  "aria-controls": ID,
                  "aria-activedescendant": `${ID}-${slash.active}`,
                }
              : {};
          },
          handleKeyDown(view, event) {
            const slash = key.getState(view.state);
            if (!slash || event.isComposing) return false;
            const matches = matchesOf(view.state, slash);
            const chosen = matches[slash.active];
            if (!chosen) return false;
            const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (move !== undefined) {
              const next = (slash.active + move + matches.length) % matches.length;
              view.dispatch(view.state.tr.setMeta(key, next));
            } else if (event.key === "Escape") {
              view.dispatch(view.state.tr.setMeta(key, "close"));
            } else if (event.key === "Enter" || event.key === "Tab") {
              choose(editor, chosen, options.actions);
            } else return false;
            return true;
          },
        },
      }),
    ];
  },
});

/** Daftar pilihannya, di dekat garis miring. */
export function slashMenu(
  editor: Editor,
  host: HTMLElement,
  actions: EditorActions,
): TemplateResult | typeof nothing {
  const slash = key.getState(editor.state);
  const matches = slash ? matchesOf(editor.state, slash) : [];
  if (!slash || matches.length === 0) return nothing;

  return html`
    <div
      id=${ID}
      class="slash-menu"
      role="listbox"
      tabindex="0"
      aria-label="Bentuk blok"
      style=${styleMap(placeAt(editor, host, slash.from))}
      @mousedown=${(event: Event) => {
        // Fokus, dan papan ketik di ponsel, tetap di editor.
        event.preventDefault();
      }}
    >
      ${matches.map(
        (type, index) => html`
          <div
            id="${ID}-${index}"
            class="slash-item"
            role="option"
            aria-selected=${index === slash.active ? "true" : "false"}
            @click=${() => {
              choose(editor, type, actions);
            }}
            ${index === slash.active ? ref(scrollIntoList) : nothing}
          >
            ${type.icon} ${type.label}
          </div>
        `,
      )}
    </div>
  `;
}

/** Hanya menggulir daftarnya, bukan halamannya. */
function scrollIntoList(option: Element | undefined): void {
  const list = option?.parentElement;
  if (!(option instanceof HTMLElement) || !list) return;
  const { offsetTop, offsetHeight } = option;
  if (offsetTop < list.scrollTop) list.scrollTop = offsetTop;
  else if (offsetTop + offsetHeight > list.scrollTop + list.clientHeight) {
    list.scrollTop = offsetTop + offsetHeight - list.clientHeight;
  }
}

/** Di bawah barisnya, atau di atasnya bila lebih lega, misalnya karena papan ketik ponsel. */
function placeAt(editor: Editor, host: HTMLElement, position: number) {
  const line = editor.view.coordsAtPos(position);
  const area = host.getBoundingClientRect();
  const { offsetTop, height } = window.visualViewport ?? {
    offsetTop: 0,
    height: window.innerHeight,
  };
  const below = offsetTop + height - line.bottom - 2 * GAP;
  // Bilah format menempel di atas dan harus tetap dapat diklik.
  const toolbar = host.closest(".note-page")?.querySelector(".editor-toolbar");
  const top = Math.max(offsetTop, toolbar?.getBoundingClientRect().bottom ?? 0);
  const above = line.top - top - 2 * GAP;
  const isAbove = below < PREFERRED_HEIGHT && above > below;
  return {
    "--slash-left": `${line.left - area.left}px`,
    "max-block-size": `${Math.min(PREFERRED_HEIGHT, isAbove ? above : below)}px`,
    ...(isAbove
      ? { "inset-block-end": `${area.bottom - line.top + GAP / 2}px` }
      : { "inset-block-start": `${line.bottom - area.top + GAP / 2}px` }),
  };
}
