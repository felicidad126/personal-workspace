import { html, type TemplateResult } from "lit-html";

interface RadioGroupProps<T extends string> {
  name: string;
  legend: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

export const radioGroup = <T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
}: RadioGroupProps<T>): TemplateResult => html`
  <fieldset class="radio-group">
    <legend>${legend}</legend>
    ${options.map(
      (option) => html`
        <label>
          <input
            type="radio"
            name=${name}
            value=${option.value}
            .checked=${option.value === value}
            @change=${() => {
              onChange(option.value);
            }}
          />
          ${option.label}
        </label>
      `,
    )}
  </fieldset>
`;
