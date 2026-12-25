import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttachmentService } from "@/modules/attachments/services/attachment-service";
import { AttachmentUrls } from "@/modules/attachments/services/attachment-urls";

let active: Set<string>;
const getBlob = vi.fn<(id: string) => Promise<Blob | undefined>>();
const createUrls = () => new AttachmentUrls({ getBlob } as unknown as AttachmentService);

beforeEach(() => {
  active = new Set();
  getBlob.mockReset().mockResolvedValue(new Blob(["isi"]));
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:${active.size + 1}`;
    active.add(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    active.delete(url);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("membuat satu URL untuk lampiran yang diminta berkali-kali", async () => {
  const urls = createUrls();

  expect(await Promise.all([urls.resolve("a"), urls.resolve("a")])).toEqual([
    "blob:1",
    "blob:1",
  ]);
  expect(getBlob).toHaveBeenCalledOnce();
});

it("menjawab kosong untuk lampiran yang isinya hilang", async () => {
  getBlob.mockResolvedValue(undefined);

  expect(await createUrls().resolve("a")).toBeUndefined();
  expect(active).toHaveLength(0);
});

it("melepas semua URL saat ditutup, termasuk yang masih dimuat", async () => {
  const urls = createUrls();
  await urls.resolve("a");
  let finish: (blob: Blob) => void = () => undefined;
  getBlob.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const late = urls.resolve("b");

  urls.dispose();
  finish(new Blob(["terlambat"]));

  expect(await late).toBeUndefined();
  await vi.waitFor(() => {
    expect(active).toHaveLength(0);
  });
});
