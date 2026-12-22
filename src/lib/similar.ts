/**
 * Tìm góp ý tương tự trong cùng dự án: so chữ (bỏ dấu, bỏ từ đệm), không gọi dịch vụ ngoài nên không tốn tiền và không đưa
 * nội dung góp ý ra khỏi hub. Chỉ để GỢI Ý cho người/AI xem lại, không tự gộp hay tự đóng gì.
 */
const STOP = new Set(
  "va la cua cho cac nhung mot nay do khi thi ma o tai trong ngoai voi de duoc bi khong co con den tu nhe a em anh chi ban toi minh thay phan muc yeu cau gop y chuc nang bo sung chinh sua them can cai thien".split(" "),
);

export function tokens(s: string | null | undefined): string[] {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

/** Hệ số Dice trên tập từ đơn và cặp từ liền nhau: cặp từ giữ được nghĩa của từ ghép tiếng Việt ("cau hoi" khác "hoi thoai"). */
export function dice(a: string[], b: string[]): number {
  const grams = (t: string[]) => new Set([...t, ...t.slice(1).map((x, i) => `${t[i]} ${x}`)]);
  const A = grams(a);
  const B = grams(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const x of A) if (B.has(x)) hit++;
  return (2 * hit) / (A.size + B.size);
}

export type SimilarInput = { title: string; body?: string | null; contentRef?: string | null; pageTarget?: string | null };
export const SIMILAR_MIN = 0.45;

/** 0..1. Tiêu đề và toàn văn mỗi thứ một nửa: tiêu đề chung chung ("Nhà thuốc thực hành") không đủ để coi là giống. */
export function similarity(a: SimilarInput, b: SimilarInput): number {
  const [ta, tb] = [tokens(a.title), tokens(b.title)];
  const full = (t: string[], x: SimilarInput) => [...t, ...tokens(x.body?.slice(0, 1500))];
  const text = 0.5 * dice(ta, tb) + 0.5 * dice(full(ta, a), full(tb, b));
  const same = (x?: string | null, y?: string | null) => Boolean(x) && x === y;
  const bonus = (same(a.contentRef, b.contentRef) ? 0.2 : 0) + (same(a.pageTarget, b.pageTarget) ? 0.15 : 0);
  return Math.min(1, text + bonus);
}

export function rankSimilar<T extends SimilarInput>(target: SimilarInput, pool: T[], limit = 5): (T & { score: number })[] {
  return pool
    .map((x) => ({ ...x, score: Math.round(similarity(target, x) * 100) / 100 }))
    .filter((x) => x.score >= SIMILAR_MIN)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
