/** Tên miền (không có https://) từ danh sách origin; origin đã thấy thật được đưa lên đầu. */
export function integrationDomains(widgetOrigin: string | null, allowedOrigins: string[]): string[] {
  const host = (o: string) => { try { return new URL(o).host; } catch { return o.replace(/^https?:\/\//, "").replace(/\/.*$/, ""); } };
  const seen = widgetOrigin ? host(widgetOrigin) : null;
  const all = allowedOrigins.map(host).filter((h) => !/^localhost(:|$)|^127\./.test(h));
  return [...new Set([...(seen ? [seen] : []), ...all])];
}
