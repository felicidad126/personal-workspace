import { html, nothing, type TemplateResult } from "lit-html";
import type { ID } from "@/core/types";
import { projectOptions, type ProjectOption } from "@/modules/tasks";
import { select } from "@/shared/components/select";

/** Pilihan project sebuah catatan. */
export const projectSelect = (
  projectId: ID | undefined,
  projects: readonly ProjectOption[],
  onChange: (projectId: ID | undefined) => void,
): TemplateResult => html`
  <div class="note-project">
    ${select({
      label: "Project",
      options: [
        { value: "", label: "Tanpa project" },
        ...projectOptions(projects, projectId),
      ],
      value: projectId ?? "",
      onChange: (next) => {
        onChange(next || undefined);
      },
    })}
    ${projectId ? html`<a href="#/projects/${projectId}">Buka project</a>` : nothing}
  </div>
`;
