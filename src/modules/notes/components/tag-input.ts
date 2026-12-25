import { html, type TemplateResult } from "lit-html";
import { closeIcon } from "@/shared/components/icons";
import { normalizeTag } from "../model/page";

interface TagInputProps {
  tags: readonly string[];
  suggestions: readonly string[];
  onChange: (tags: string[]) => void;
}

/** Daftar tag dengan saran dari catatan lain. Enter, koma, atau keluar dari kolom menambah. */
export const tagInput = ({
  tags,
  suggestions,
  onChange,
}: TagInputProps): TemplateResult => {
  const add = (input: HTMLInputElement) => {
    const added = input.value
      .split(",")
      .map(normalizeTag)
      .filter((tag) => tag && !tags.includes(tag));
    input.value = "";
    if (added.length > 0) onChange([...tags, ...new Set(added)]);
  };

  return html`
    <div class="tag-input">
      <ul aria-label="Tag">
        ${tags.map(
          (tag) => html`
            <li class="tag">
              #${tag}
              <button
                type="button"
                @click=${({ currentTarget }: Event) => {
                  // Tombol ini akan hilang; kolom tag adalah tempat fokus terdekat.
                  (currentTarget as Element)
                    .closest(".tag-input")
                    ?.querySelector("input")
                    ?.focus();
                  onChange(tags.filter((other) => other !== tag));
                }}
              >
                ${closeIcon}<span class="visually-hidden">Hapus tag ${tag}</span>
              </button>
            </li>
          `,
        )}
      </ul>
      <input
        type="text"
        aria-label="Tambah tag"
        placeholder="Tambah tag"
        list="tag-suggestions"
        autocomplete="off"
        autocapitalize="none"
        @keydown=${(event: KeyboardEvent) => {
          if ((event.key !== "Enter" && event.key !== ",") || event.isComposing) return;
          event.preventDefault();
          add(event.currentTarget as HTMLInputElement);
        }}
        @change=${({ currentTarget }: Event) => {
          add(currentTarget as HTMLInputElement);
        }}
      />
      <datalist id="tag-suggestions">
        ${suggestions
          .filter((tag) => !tags.includes(tag))
          .map((tag) => html`<option value=${tag}></option>`)}
      </datalist>
    </div>
  `;
};
