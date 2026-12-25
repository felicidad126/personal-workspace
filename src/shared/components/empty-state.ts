import { html, type TemplateResult } from "lit-html";

interface EmptyStateProps {
  title: string;
  description: string;
  action?: TemplateResult;
}

export const emptyState = ({
  title,
  description,
  action,
}: EmptyStateProps): TemplateResult => html`
  <div class="empty-state">
    <h2>${title}</h2>
    <p>${description}</p>
    ${action}
  </div>
`;
