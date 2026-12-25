// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createErrorReporter, installGlobalErrorHandlers } from "@/app/error-reporting";
import { QuotaError } from "@/core/errors";
import { createStore } from "@/core/utilities";
import { mountToaster } from "@/shared/components/toaster";
import { menuButton } from "@/shared/components/menu";
import { createView, mountView } from "@/shared/view";

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("mountView", () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.append(root);
  });

  it("menggabungkan beberapa perubahan menjadi satu render dan mempertahankan elemen", async () => {
    const store = createStore({ count: 0 });
    const template = vi.fn(({ count }: { count: number }) => html`<p>${count}</p>`);
    mountView(root, store, template);
    const paragraph = document.querySelector("p");

    store.set({ count: 1 });
    store.set({ count: 2 });
    await nextFrame();

    expect(template).toHaveBeenCalledTimes(2);
    expect(document.querySelector("p")).toBe(paragraph);
    expect(paragraph?.textContent).toBe("2");
  });

  it("berhenti me-render setelah dilepas", async () => {
    const store = createStore({ count: 0 });
    const unmount = mountView(root, store, ({ count }) => html`<p>${count}</p>`);

    store.set({ count: 1 });
    unmount();
    store.set({ count: 2 });
    await nextFrame();

    expect(document.querySelector("p")).toBeNull();
  });
});

describe("createView", () => {
  it("me-render langsung saat diminta, tanpa mengulanginya di frame berikutnya", async () => {
    const root = document.createElement("div");
    const store = createStore({ count: 0 });
    const template = vi.fn(({ count }: { count: number }) => html`<p>${count}</p>`);
    const afterDraw = vi.fn();
    const view = createView(root, store, template, afterDraw);

    store.set({ count: 1 });
    view.flush();
    expect(root.textContent).toBe("1");
    await nextFrame();
    expect(template).toHaveBeenCalledTimes(2);
    expect(afterDraw).toHaveBeenCalledTimes(2);

    view.unmount();
    expect(root.textContent).toBe("");
  });
});

describe("menuButton", () => {
  it("menghitung isinya setiap kali dibuka bila berupa fungsi", () => {
    const items = vi
      .fn()
      .mockReturnValueOnce([{ label: "Pertama", onSelect: vi.fn() }])
      .mockReturnValueOnce([{ label: "Kedua", onSelect: vi.fn() }]);
    render(
      menuButton({ id: "menu", content: html`Menu`, className: "button", items }),
      document.body,
    );
    const menu = document.querySelector("#menu");
    const toggle = (newState: string) =>
      menu?.dispatchEvent(Object.assign(new Event("beforetoggle"), { newState }));

    expect(items).not.toHaveBeenCalled();
    toggle("open");
    expect(menu?.textContent.trim()).toBe("Pertama");
    toggle("closed");
    toggle("open");
    expect(menu?.textContent.trim()).toBe("Kedua");
    expect(items).toHaveBeenCalledTimes(2);
  });
});

describe("toaster", () => {
  const toasts = () =>
    [...document.querySelectorAll(".toast p")].map((element) => element.textContent);

  it("tidak menggandakan pesan yang masih tampil dan dapat ditutup", () => {
    const toaster = mountToaster(document.body);

    toaster.show("Pertama");
    toaster.show("Kedua");
    toaster.show("Pertama");
    expect(toasts()).toEqual(["Pertama", "Kedua"]);

    document.querySelector<HTMLElement>(".toast-close")?.click();
    expect(toasts()).toEqual(["Kedua"]);
  });

  it("memindahkan fokus ke toast berikutnya, lalu ke elemen semula", () => {
    const origin = document.createElement("button");
    document.body.append(origin);
    const toaster = mountToaster(document.body);
    toaster.show("Pertama");
    toaster.show("Kedua");
    origin.focus();

    document.querySelector<HTMLElement>(".toast-close")?.focus();
    (document.activeElement as HTMLElement).click();
    expect(document.activeElement?.closest(".toast")?.textContent).toContain("Kedua");

    (document.activeElement as HTMLElement).click();
    expect(document.activeElement).toBe(origin);
  });
});

describe("handler error global", () => {
  it("mencatat error dan menampilkan pesan yang sesuai", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    installGlobalErrorHandlers(createErrorReporter(mountToaster(document.body)));
    const error = new QuotaError("penuh");

    window.dispatchEvent(
      Object.assign(new Event("unhandledrejection"), { reason: error }),
    );

    expect(consoleError).toHaveBeenCalledWith(error);
    expect(document.querySelector(".toast p")?.textContent).toContain(
      "Penyimpanan perangkat penuh",
    );
  });
});
