import { withBase } from "@/lib/base-path";
import { hubName } from "@/lib/env";

export const dynamic = "force-dynamic";

const LINK_RE = /^[\w-]{10,2000}\.[\w-]{10,2000}\.[\w-]{10,2000}$/;

/**
 * Manifest riêng của trang /notify: biểu tượng "Góp ý" trên màn hình chính mở lại /notify kèm token liên kết (còn hạn ≤ 23 giờ).
 * `id` khác manifest của bảng điều khiển để hai ứng dụng cài riêng, không đè nhau.
 */
export function GET(req: Request) {
  const k = new URL(req.url).searchParams.get("k") ?? "";
  const start = withBase(`/notify${LINK_RE.test(k) ? `?k=${encodeURIComponent(k)}` : ""}`);
  const name = hubName();
  const body = {
    name: `Góp ý — ${name}`.slice(0, 45),
    short_name: "Góp ý",
    description: "Nhận thông báo khi góp ý của bạn có trả lời.",
    id: withBase("/notify"),
    start_url: start,
    scope: withBase("/"),
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#2a55e0",
    lang: "vi",
    icons: [
      { src: withBase("/icons/icon-192.png"), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: withBase("/icons/icon-512.png"), sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
