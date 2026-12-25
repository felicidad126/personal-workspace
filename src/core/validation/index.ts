import { z } from "zod";

// Tanpa ini Zod menyusun kode dengan `new Function`, yang dilarang CSP di vite.config.ts.
// Harus terjadi sebelum skema pertama dibuat, jadi semua kode mengambil `z` dari sini.
z.config({ jitless: true });

export { z };
