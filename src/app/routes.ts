import { html } from "lit-html";
import { pageHeader } from "@/shared/components/page-header";
import { mountStatic } from "@/shared/view";
import type { Route } from "./router";

export const NOT_FOUND: Omit<Route, "path"> = {
  title: "Halaman tidak ditemukan",
  mount: (outlet) =>
    mountStatic(
      outlet,
      html`
        <div class="page">
          ${pageHeader(
            "Halaman tidak ditemukan",
            "Alamat ini tidak mengarah ke halaman mana pun. Isinya mungkin sudah dihapus.",
          )}
          <p><a href="#/">Buka Dashboard</a></p>
        </div>
      `,
    ),
};
