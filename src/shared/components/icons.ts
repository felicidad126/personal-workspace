import { svg, html, type TemplateResult } from "lit-html";

/** Ikon dekoratif 24×24; nama aksesibel selalu berasal dari teks di sebelahnya. */
const icon = (paths: TemplateResult<2>): TemplateResult => html`
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>
`;

export const dashboardIcon = icon(
  svg`<path d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z" />`,
);
export const notesIcon = icon(svg`<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />`);
export const tasksIcon = icon(
  svg`<path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17M11 6h10M11 12h10M11 18h10" />`,
);
export const projectsIcon = icon(svg`<path d="M3 6h6l2 2h10v11H3z" />`);
export const databasesIcon = icon(svg`<path d="M3 5h18v14H3zM3 10h18M9 10v9" />`);
export const settingsIcon = icon(
  svg`<path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" />`,
);
export const searchIcon = icon(
  svg`<circle cx="11" cy="11" r="6.500" /><path d="m16 16 4.500 4.500" />`,
);
export const plusIcon = icon(svg`<path d="M12 5v14M5 12h14" />`);
export const menuIcon = icon(svg`<path d="M4 7h16M4 12h16M4 17h16" />`);
export const sidebarIcon = icon(svg`<path d="M3 5h18v14H3zM9 5v14" />`);
export const moreIcon = icon(
  svg`<circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" />`,
);
export const chevronDownIcon = icon(svg`<path d="m7 10 5 5 5-5" />`);
export const chevronUpIcon = icon(svg`<path d="m7 14 5-5 5 5" />`);
export const chevronRightIcon = icon(svg`<path d="m10 7 5 5-5 5" />`);
export const offlineIcon = icon(
  svg`<path d="M7.500 18a4 4 0 0 1-.700-7.900A5.500 5.500 0 0 1 9.500 6.700M13 6a5.500 5.500 0 0 1 4.400 4.500 3.800 3.800 0 0 1 1.900 6.300M4 4l16 16" />`,
);
export const backIcon = icon(svg`<path d="m14 6-6 6 6 6" />`);
export const fileIcon = icon(svg`<path d="M6 3h8l4 4v14H6zM14 3v4h4" />`);
export const boldIcon = icon(
  svg`<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" />`,
);
export const italicIcon = icon(svg`<path d="M10 5h7M7 19h7M14 5l-4 14" />`);
export const strikeIcon = icon(
  svg`<path d="M4 12h16M16.5 7.5C16 6 14.500 5 12 5 9.500 5 7.500 6.200 7.500 8.500c0 1 .5 2 1.500 2.500M7.500 16c.5 2 2.200 3 4.500 3 2.500 0 4.500-1.200 4.500-3.500" />`,
);
export const codeIcon = icon(svg`<path d="m8 7-5 5 5 5M16 7l5 5-5 5" />`);
export const linkIcon = icon(
  svg`<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.300 1.300M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.300-1.300" />`,
);
export const bulletListIcon = icon(
  svg`<path d="M9 6h12M9 12h12M9 18h12" /><circle cx="4" cy="6" r=".5" /><circle cx="4" cy="12" r=".5" /><circle cx="4" cy="18" r=".5" />`,
);
export const orderedListIcon = icon(
  svg`<path d="M10 6h11M10 12h11M10 18h11M3 5l1.500-1v4M3 13.500c0-2 3-2 3-.5 0 1-3 1.500-3 3h3" />`,
);
export const quoteIcon = icon(svg`<path d="M4 5v14M9 7h11M9 12h11M9 17h7" />`);
export const checklistIcon = icon(svg`<path d="M4 4h16v16H4zM8 12l3 3 5-6" />`);
export const detailsIcon = icon(
  svg`<path d="m4 5 4 3-4 3zM11 8h10M11 13h10M11 18h10" />`,
);
export const headingIcon = icon(svg`<path d="M6 5v14M18 5v14M6 12h12" />`);
export const textIcon = icon(svg`<path d="M5 6h14M12 6v13" />`);
export const dividerIcon = icon(svg`<path d="M3 12h18M7 6h10M7 18h10" />`);
export const gripIcon = icon(
  svg`<circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" />`,
);
export const codeBlockIcon = icon(
  svg`<path d="M3 4h18v16H3zM9 9l-3 3 3 3M15 9l3 3-3 3" />`,
);
export const undoIcon = icon(svg`<path d="M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4" />`);
export const redoIcon = icon(svg`<path d="m16 5 4 4-4 4M20 9H10a5 5 0 0 0 0 10h4" />`);
export const detailIcon = icon(svg`<path d="M4 5h16v14H4zM14 5v14" />`);
export const closeIcon = icon(svg`<path d="m6 6 12 12M18 6 6 18" />`);
