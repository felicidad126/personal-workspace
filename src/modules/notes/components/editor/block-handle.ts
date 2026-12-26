import type { Editor, EditorEvents } from "@tiptap/core";
import { html, nothing, type TemplateResult } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";
import { gripIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import {
  blockAt,
  blockItems,
  dropPosition,
  followBlock,
  moveBlock,
  type Block,
} from "./blocks";

const MENU_ID = "block-handle";
/** Gerakan yang lebih pendek dari ini adalah klik yang membuka menunya. */
const MIN_DISTANCE = 5;
/** Jarak dari tepi layar yang membuat halaman ikut bergulir, makin cepat makin ke tepi. */
const SCROLL_EDGE = 72;
/** Piksel per milidetik di tepi layar. */
const SCROLL_SPEED = 0.9;
/** Frame yang terlambat tidak boleh membuat halaman melompat. */
const MAX_FRAME_MS = 50;

interface Drag {
  block: Block;
  startX: number;
  startY: number;
  x: number;
  y: number;
  isMoving: boolean;
  target: number | undefined;
}

/** Pegangan di sebelah kiri blok yang ditunjuk: diseret untuk memindahkan, diklik untuk menu. */
export class BlockHandle {
  readonly #editor: Editor;
  readonly #host: HTMLElement;
  readonly #redraw: () => void;
  #hovered: Block | undefined;
  #drag: Drag | undefined;
  #wasDragged = false;
  #frame: number | undefined;
  #lastFrame: number | undefined;

  constructor(editor: Editor, host: HTMLElement, redraw: () => void) {
    this.#editor = editor;
    this.#host = host;
    this.#redraw = redraw;
    // Bukan `update`, yang tidak dikirim saat isinya datang dari perangkat atau tab lain.
    editor.on("transaction", this.#follow);
  }

  destroy(): void {
    this.#editor.off("transaction", this.#follow);
    this.#cancel();
  }

  /** Mengikuti blok di bawah penunjuk. Layar sentuh memakai menu “Blok” di toolbar. */
  readonly onPointerMove = (event: PointerEvent): void => {
    if (this.#drag || event.pointerType === "touch" || this.#isMenuOpen()) return;
    // Di atas pegangannya sendiri, bloknya tetap sama.
    if ((event.target as Element).closest(".block-handle")) return;
    this.#show(this.#blockAt(event.clientX, event.clientY));
  };

  readonly onPointerLeave = (): void => {
    if (!this.#drag && !this.#isMenuOpen()) this.#show(undefined);
  };

  template(): TemplateResult | typeof nothing {
    const block = this.#drag?.block ?? this.#hovered;
    const element = block && this.#elementOf(block.pos);
    if (!block || !element) return nothing;
    const area = this.#host.getBoundingClientRect();
    const { left, top } = element.getBoundingClientRect();
    // Kotak centang berada di dalam butirnya, sedangkan titik dan angka di sebelah kirinya.
    const hasMarker = element.matches("li:not([data-checked])");
    return html`
      <div
        class="block-handle"
        ?data-dragging=${this.#drag?.isMoving}
        style=${styleMap({
          "--handle-top": `${top - area.top + firstLineOffset(element)}px`,
          "--handle-left": `${left - area.left}px`,
          "--marker-space": hasMarker ? "var(--space-6)" : "0px",
        })}
        @pointerdown=${this.#start}
        @pointermove=${this.#move}
        @pointerup=${this.#drop}
        @pointercancel=${this.#cancel}
        @click=${{ capture: true, handleEvent: this.#ignoreClickAfterDrag }}
      >
        ${menuButton({
          id: MENU_ID,
          className: "block-grip",
          title: "Seret untuk memindahkan, klik untuk pilihan",
          content: html`${gripIcon}<span class="visually-hidden">Tindakan blok</span>`,
          items: () => blockItems(this.#editor, () => this.#hovered),
        })}
      </div>
      ${this.#marker(area)}
    `;
  }

  /** Garis di tempat blok akan jatuh. */
  #marker(area: DOMRect): TemplateResult | typeof nothing {
    const target = this.#drag?.target;
    if (target === undefined) return nothing;
    const { doc } = this.#editor.state;
    const isEnd = !doc.resolve(target).nodeAfter;
    const neighbour = isEnd
      ? target - (doc.resolve(target).nodeBefore?.nodeSize ?? 0)
      : target;
    const rect = this.#elementOf(neighbour)?.getBoundingClientRect();
    if (!rect) return nothing;
    return html`
      <div
        class="drop-marker"
        style=${styleMap({
          "inset-block-start": `${(isEnd ? rect.bottom : rect.top) - area.top}px`,
          "inset-inline-start": `${rect.left - area.left}px`,
          "inline-size": `${rect.width}px`,
        })}
      ></div>
    `;
  }

  readonly #start = (event: PointerEvent): void => {
    this.#wasDragged = false;
    if (event.button !== 0 || !this.#hovered) return;
    // Di tombolnya, karena klik dikirim ke elemen yang menangkap penunjuknya.
    (event.target as Element).closest("button")?.setPointerCapture(event.pointerId);
    const { clientX: x, clientY: y } = event;
    this.#drag = {
      block: this.#hovered,
      startX: x,
      startY: y,
      x,
      y,
      isMoving: false,
      target: undefined,
    };
    document.addEventListener("keydown", this.#cancelWithEscape, true);
  };

  readonly #move = ({ clientX, clientY }: PointerEvent): void => {
    const drag = this.#drag;
    if (!drag) return;
    Object.assign(drag, { x: clientX, y: clientY });
    const distance = Math.hypot(clientX - drag.startX, clientY - drag.startY);
    if (!drag.isMoving && distance < MIN_DISTANCE) return;
    drag.isMoving = true;
    this.#wasDragged = true;
    this.#findTarget(drag);
    this.#frame ??= requestAnimationFrame(this.#scrollAtEdge);
  };

  readonly #drop = (): void => {
    const drag = this.#drag;
    this.#cancel();
    if (drag?.target === undefined) return;
    moveBlock(this.#editor, drag.block, drag.target);
    this.#editor.commands.focus();
  };

  readonly #cancel = (): void => {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#frame = undefined;
    this.#lastFrame = undefined;
    document.removeEventListener("keydown", this.#cancelWithEscape, true);
    if (!this.#drag) return;
    this.#drag = undefined;
    this.#redraw();
  };

  readonly #cancelWithEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    this.#cancel();
  };

  /** Klik yang menyusul setelah menyeret tidak membuka menu. */
  readonly #ignoreClickAfterDrag = (event: Event): void => {
    if (!this.#wasDragged) return;
    this.#wasDragged = false;
    event.preventDefault();
    event.stopPropagation();
  };

  readonly #scrollAtEdge = (time: number): void => {
    this.#frame = undefined;
    const elapsed = Math.min(time - (this.#lastFrame ?? time), MAX_FRAME_MS);
    this.#lastFrame = undefined;
    const drag = this.#drag;
    if (!drag?.isMoving) return;
    const above = SCROLL_EDGE - drag.y;
    const below = drag.y - (window.innerHeight - SCROLL_EDGE);
    const depth = Math.min(Math.max(above, below), SCROLL_EDGE);
    if (depth <= 0) return;
    const by = (depth / SCROLL_EDGE) * SCROLL_SPEED * elapsed;
    window.scrollBy({ top: above > 0 ? -by : by, behavior: "instant" });
    this.#findTarget(drag);
    this.#lastFrame = time;
    this.#frame = requestAnimationFrame(this.#scrollAtEdge);
  };

  #findTarget(drag: Drag): void {
    const $target = this.#resolve(drag.x, drag.y);
    drag.target =
      $target &&
      dropPosition(this.#editor.state.doc, drag.block, $target, (pos) => {
        const rect = this.#elementOf(pos)?.getBoundingClientRect();
        return rect !== undefined && drag.y > rect.top + rect.height / 2;
      });
    this.#redraw();
  }

  /**
   * Isi berubah, jadi letak yang disimpan tidak berlaku lagi. Selama menunya terbuka,
   * bloknya diikuti, agar tindakan yang dipilih tidak mengenai blok lain.
   */
  readonly #follow = ({
    transaction,
    appendedTransactions,
  }: EditorEvents["transaction"]): void => {
    const transactions = [transaction, ...appendedTransactions];
    if (!transactions.some(({ docChanged }) => docChanged)) return;
    this.#cancel();
    let block = this.#isMenuOpen() ? this.#hovered : undefined;
    for (const { doc, mapping } of transactions) {
      block = block && followBlock(block, doc, mapping);
    }
    this.#show(block);
  };

  #show(block: Block | undefined): void {
    if (block?.pos === this.#hovered?.pos && block?.node === this.#hovered?.node) return;
    this.#hovered = block;
    this.#redraw();
  }

  #blockAt(x: number, y: number): Block | undefined {
    const $pos = this.#resolve(x, y);
    return $pos && blockAt($pos);
  }

  /** Letak di dokumen yang sebaris dengan titik ini, juga bila titiknya di luar isinya. */
  #resolve(x: number, y: number) {
    const { view, state } = this.#editor;
    const area = view.dom.getBoundingClientRect();
    const last = view.dom.lastElementChild?.getBoundingClientRect().bottom ?? area.bottom;
    const found = view.posAtCoords({
      left: Math.min(Math.max(x, area.left + 1), area.right - 1),
      top: Math.min(Math.max(y, area.top + 1), last - 1),
    });
    if (!found) return undefined;
    const isAtom = found.inside >= 0 && state.doc.nodeAt(found.inside)?.isAtom;
    return state.doc.resolve(isAtom ? found.inside : found.pos);
  }

  #elementOf(pos: number): HTMLElement | undefined {
    const element = this.#editor.view.nodeDOM(pos);
    return element instanceof HTMLElement ? element : undefined;
  }

  #isMenuOpen(): boolean {
    return document.getElementById(MENU_ID)?.matches(":popover-open") ?? false;
  }
}

/** Pegangan sejajar dengan baris pertama blok, bukan dengan bingkainya. */
function firstLineOffset(element: HTMLElement): number {
  const { lineHeight, paddingTop } = getComputedStyle(element);
  return (Number.parseFloat(paddingTop) || 0) + (Number.parseFloat(lineHeight) || 24) / 2;
}
