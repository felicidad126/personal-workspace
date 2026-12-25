import { html, type TemplateResult } from "lit-html";
import { live } from "lit-html/directives/live.js";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string> {
  label: string;
  options: readonly SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

/** Tanpa label yang terlihat; untuk filter yang pilihannya sudah menjelaskan diri. */
export const select = <T extends string>({
  label,
  options,
  value,
  onChange,
}: SelectProps<T>): TemplateResult => html`
  <select
    class="input"
    aria-label=${label}
    @change=${({ currentTarget }: Event) => {
      onChange((currentTarget as HTMLSelectElement).value as T);
    }}
  >
    ${options.map(
      (option) => html`
        <option value=${option.value} .selected=${live(option.value === value)}>
          ${option.label}
        </option>
      `,
    )}
  </select>
`;

export const selectField = <T extends string>(
  props: SelectProps<T>,
): TemplateResult => html`
  <label class="field"><span>${props.label}</span>${select(props)}</label>
`;
