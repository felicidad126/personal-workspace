import { html, nothing } from "lit-html";
import type { ID } from "@/core/types";
import { createStore } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { selectField } from "@/shared/components/select";
import { describeError } from "@/shared/error-message";
import { createView } from "@/shared/view";
import {
  validateDraft,
  type PropertyDraft,
  type PropertyDraftProblems,
} from "../model/property-change";
import {
  hasOptions,
  type DatabaseProperty,
  type PropertyType,
  type WorkspaceDatabase,
} from "../model/workspace-database";
import type { SchemaService } from "../services/schema-service";
import { PROPERTY_TYPES } from "./database-ui";
import {
  optionFields,
  optionRow,
  type OptionActions,
  type OptionRow,
} from "./option-fields";
import { confirmChange } from "./schema-confirm";

interface FormState {
  name: string;
  type: PropertyType;
  options: readonly OptionRow[];
  problems: PropertyDraftProblems & { form?: string };
}

/**
 * Form untuk kolom baru, atau untuk mengubah `property`. Perubahan yang menyentuh isi
 * record baru dijalankan setelah pengguna melihat dampaknya dan setuju.
 */
export async function openPropertyForm(
  schema: SchemaService,
  database: WorkspaceDatabase,
  property?: DatabaseProperty,
): Promise<void> {
  const others = database.properties.filter(({ id }) => id !== property?.id);
  const store = createStore<FormState>({
    name: property?.name ?? "",
    type: property?.type ?? "text",
    options: property?.options?.map((option) => optionRow(option, option)) ?? [
      optionRow(),
    ],
    problems: {},
  });
  const draftOf = ({ name, type, options }: FormState): PropertyDraft => ({
    name,
    type,
    options: hasOptions(type) ? options : [],
  });

  const save = async (draft: PropertyDraft): Promise<boolean> => {
    if (!property) {
      await schema.add(database.id, draft);
      return true;
    }
    const impact = await schema.preview(database.id, property.id, draft);
    if (!(await confirmChange(property, draft, impact))) return false;
    await schema.change(database.id, property.id, draft);
    return true;
  };

  await openDialog((dialog, close) => {
    /** Pesan hilang begitu isiannya diperbaiki; pesan baru hanya muncul saat dikirim. */
    const update = (patch: Partial<FormState>) => {
      const next = { ...store.get(), ...patch };
      const { name, options } = validateDraft(draftOf(next), others);
      store.set({
        ...patch,
        problems: {
          ...(next.problems.name && name && { name }),
          ...(next.problems.options && options && { options }),
        },
      });
    };
    const submit = (event: SubmitEvent) => {
      event.preventDefault();
      const draft = draftOf(store.get());
      const problems = validateDraft(draft, others);
      store.set({ problems });
      if (problems.name ?? problems.options) {
        view.flush();
        dialog.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        return;
      }
      save(draft).then(
        (isSaved) => {
          if (isSaved) close();
        },
        (error: unknown) => {
          store.set({ problems: { form: describeError(error) } });
        },
      );
    };
    const focusOption = (key: ID) => {
      view.flush();
      dialog.querySelector<HTMLElement>(`#option-${key}`)?.focus();
    };
    const optionActions: OptionActions = {
      add: (after) => {
        const { options } = store.get();
        const added = optionRow();
        const index = after
          ? options.findIndex(({ key }) => key === after.key) + 1
          : options.length;
        update({ options: options.toSpliced(index, 0, added) });
        focusOption(added.key);
      },
      rename: (option, name) => {
        const { options } = store.get();
        update({
          options: options.map((item) =>
            item.key === option.key ? { ...item, name } : item,
          ),
        });
      },
      raise: (option) => {
        const { options } = store.get();
        const index = options.findIndex(({ key }) => key === option.key);
        const current = options[index] ?? option;
        update({ options: options.toSpliced(index, 1).toSpliced(index - 1, 0, current) });
      },
      remove: (option) => {
        update({
          options: store.get().options.filter((item) => item.key !== option.key),
        });
      },
    };

    const view = createView(
      dialog,
      store,
      (state) => html`
        <h1>${property ? "Ubah kolom" : "Kolom baru"}</h1>
        <form novalidate @submit=${submit}>
          <div class="field">
            <label class="field">
              <span>Nama</span>
              <input
                class="input"
                type="text"
                .value=${state.name}
                required
                autofocus
                autocomplete="off"
                aria-invalid=${state.problems.name ? "true" : "false"}
                aria-describedby="property-name-hint"
                @input=${({ currentTarget }: Event) => {
                  update({ name: (currentTarget as HTMLInputElement).value });
                }}
              />
            </label>
            <p id="property-name-hint" class="field-hint" data-invalid>
              ${state.problems.name}
            </p>
          </div>
          ${selectField({
            label: "Tipe",
            options: PROPERTY_TYPES,
            value: state.type,
            onChange: (type) => {
              update({ type });
            },
          })}
          ${
            hasOptions(state.type)
              ? optionFields(state.options, state.problems.options, optionActions)
              : nothing
          }
          <p role="alert" class="field-hint" data-invalid>${state.problems.form}</p>
          <div class="dialog-actions">
            <button
              class="button"
              type="button"
              @click=${() => {
                close();
              }}
            >
              Batal
            </button>
            <button class="button" data-variant="primary" type="submit">
              ${property ? "Simpan perubahan" : "Tambah kolom"}
            </button>
          </div>
        </form>
      `,
    );
    dialog.addEventListener("close", view.unmount);
  });
}
