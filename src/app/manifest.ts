import type { MetadataRoute } from "next";
import { withBase } from "@/lib/base-path";
import { hubName } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * Cho phép cài hub lên màn hình chính điện thoại như một ứng dụng (PWA). Bắt buộc trên iPhone: thông báo đẩy chỉ
 * hoạt động khi hub được mở từ biểu tượng trên màn hình chính (iOS 16.4 trở lên). Đường dẫn đi qua withBase()
 * vì hub có thể chạy dưới một đường dẫn con (vd. /feedbackhub).
 */
export default function manifest(): MetadataRoute.Manifest {
  const name = hubName();
  return {
    name,
    short_name: name.length > 12 ? "Góp ý" : name,
    description: "Hộp góp ý dùng chung: nhận và xử lý góp ý từ các ứng dụng.",
    id: withBase("/"),
    start_url: withBase("/"),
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
}
