/**
 * Dinaikkan bila server dan aplikasi versi lama tidak dapat lagi saling memahami, termasuk
 * bila versi lama akan membuang isi yang belum dikenalnya saat menyimpan. Terpisah dari
 * `protocol.ts` karena juga dibaca saat aplikasi dibangun.
 *
 * - 2: halaman bertingkat, checklist, dan blok lipat.
 */
export const SYNC_PROTOCOL = 2;
