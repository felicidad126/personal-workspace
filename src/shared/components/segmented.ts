import { html, type TemplateResult } from "lit-html";

interface SegmentedProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** Memilih satu dari beberapa tampilan daftar. */
export const segmented = <T extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentedProps<T>): TemplateResult => html`
  <div class="segmented" role="group" aria-label=${label}>
    ${options.map(
      (option) => html`
        <button
          type="button"
          aria-pressed=${option.value === value}
          @click=${() => {
            onChange(option.value);
          }}
        >
          ${option.label}
        </button>
      `,
    )}
  </div>
`;
