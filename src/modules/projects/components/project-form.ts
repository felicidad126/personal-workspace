import { html, nothing, render, type TemplateResult } from "lit-html";
import { openDialog } from "@/shared/components/dialog";
import { describeError } from "@/shared/error-message";
import { toDateInputValue } from "@/shared/format";
import {
  projectColorSchema,
  projectStatusSchema,
  type Project,
  type ProjectStatus,
} from "../model/project";
import type { ProjectInput } from "../services/project-service";
import { colorDot, COLORS, STATUSES } from "./project-ui";

interface Problems {
  name?: string | undefined;
  dueDate?: string | undefined;
  /** Kegagalan menyimpan, bukan kesalahan isian. */
  form?: string;
}

interface FormActions {
  submit: (event: SubmitEvent) => void;
  recheck: (event: Event) => void;
  close: () => void;
}

/** Isian form dapat kosong; yang kosong dihapus dari project. */
type ProjectFormValues = {
  [K in keyof Required<ProjectInput>]: Required<ProjectInput>[K] | undefined;
} & Pick<ProjectInput, "name" | "status">;

/**
 * Form untuk project baru, atau untuk mengubah `project`. Dialog baru menutup setelah
 * `onSubmit` berhasil, sehingga isian tidak hilang bila penyimpanan gagal.
 */
export async function openProjectForm(
  project: Project | undefined,
  onSubmit: (values: ProjectFormValues) => Promise<void>,
  initialName = project?.name ?? "",
): Promise<void> {
  await openDialog((dialog, close) => {
    let shown: Problems = {};
    const draw = (problems: Problems) => {
      shown = problems;
      render(
        formTemplate(project, initialName, problems, { submit, recheck, close }),
        dialog,
      );
    };
    /** Pesan hilang begitu isiannya diperbaiki; pesan baru hanya muncul saat dikirim. */
    const recheck = (event: Event) => {
      const { name, dueDate } = validate(
        readForm(event.currentTarget as HTMLFormElement),
      );
      draw({
        ...shown,
        ...(shown.name && { name }),
        ...(shown.dueDate && { dueDate }),
      });
    };
    const submit = (event: SubmitEvent) => {
      event.preventDefault();
      const values = readForm(event.currentTarget as HTMLFormElement);
      const problems = validate(values);
      draw(problems);
      if (Object.keys(problems).length > 0) {
        dialog.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        return;
      }
      onSubmit(values).then(
        () => {
          close();
        },
        (error: unknown) => {
          draw({ form: describeError(error) });
        },
      );
    };
    draw({});
  });
}

function readForm(form: HTMLFormElement): ProjectFormValues {
  const data = new FormData(form);
  const text = (name: string) => {
    const value = data.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const date = (name: string) => {
    const { valueAsNumber } = form.elements.namedItem(name) as HTMLInputElement;
    return Number.isNaN(valueAsNumber) ? undefined : valueAsNumber;
  };
  return {
    name: text("name"),
    description: text("description") || undefined,
    status: projectStatusSchema.parse(text("status")),
    color: projectColorSchema.safeParse(text("color")).data,
    startDate: date("startDate"),
    dueDate: date("dueDate"),
  };
}

export function validate({
  name,
  startDate,
  dueDate,
}: Pick<ProjectFormValues, "name" | "startDate" | "dueDate">): Problems {
  return {
    ...(!name && { name: "Isi nama project." }),
    ...(startDate !== undefined &&
      dueDate !== undefined &&
      dueDate < startDate && {
        dueDate: "Tenggat tidak boleh sebelum tanggal mulai.",
      }),
  };
}

const formTemplate = (
  project: Project | undefined,
  initialName: string,
  problems: Problems,
  { submit, recheck, close }: FormActions,
): TemplateResult => html`
  <h1>${project ? "Ubah project" : "Project baru"}</h1>
  <form novalidate @submit=${submit} @input=${recheck}>
    <div class="field">
      <label class="field">
        <span>Nama</span>
        <input
          class="input"
          type="text"
          name="name"
          value=${initialName}
          required
          maxlength="200"
          autofocus
          autocomplete="off"
          aria-invalid=${problems.name ? "true" : "false"}
          aria-describedby="project-name-hint"
        />
      </label>
      <p id="project-name-hint" class="field-hint" data-invalid>${problems.name}</p>
    </div>
    <label class="field">
      <span>Deskripsi (opsional)</span>
      <textarea class="input" name="description" rows="3">
${project?.description ?? ""}</textarea>
    </label>
    <label class="field">
      <span>Status</span>
      <select class="input" name="status">
        ${STATUSES.map(
          ({ value, label }) => html`
            <option value=${value} ?selected=${isInitialStatus(value, project)}>
              ${label}
            </option>
          `,
        )}
      </select>
    </label>
    <div class="field-row">
      ${dateField("startDate", "Tanggal mulai (opsional)", project?.startDate)}
      ${dateField("dueDate", "Tenggat (opsional)", project?.dueDate, problems.dueDate)}
    </div>
    <p id="project-dueDate-hint" class="field-hint" data-invalid>${problems.dueDate}</p>
    <fieldset class="color-options">
      <legend>Warna</legend>
      ${[{ value: "", label: "Tanpa warna" }, ...COLORS].map(
        ({ value, label }) => html`
          <label>
            <input
              type="radio"
              name="color"
              value=${value}
              ?checked=${value === (project?.color ?? "")}
            />
            ${value ? colorDot(value) : nothing} ${label}
          </label>
        `,
      )}
    </fieldset>
    <p role="alert" class="field-hint" data-invalid>${problems.form}</p>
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
        ${project ? "Simpan perubahan" : "Buat project"}
      </button>
    </div>
  </form>
`;

const isInitialStatus = (status: ProjectStatus, project: Project | undefined): boolean =>
  status === (project?.status ?? "active");

const dateField = (
  name: "startDate" | "dueDate",
  label: string,
  value: number | undefined,
  problem?: string,
): TemplateResult => html`
  <label class="field">
    <span>${label}</span>
    <input
      class="input"
      type="date"
      name=${name}
      value=${toDateInputValue(value)}
      min="1970-01-01"
      max="9999-12-31"
      aria-invalid=${problem ? "true" : "false"}
      aria-describedby=${problem ? `project-${name}-hint` : nothing}
    />
  </label>
`;
