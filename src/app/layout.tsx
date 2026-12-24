import type { Metadata, Viewport } from "next";
import { BASE_PATH, withBase } from "@/lib/base-path";
import { hubName } from "@/lib/env";
import "./globals.css";

// Đọc tên lúc chạy (HUB_NAME), không đóng băng lúc dựng.
export const dynamic = "force-dynamic";
export function generateMetadata(): Metadata {
  const n = hubName();
  // appleWebApp: cho iPhone mở hub toàn màn hình khi cài lên màn hình chính (thông báo đẩy trên iOS cần cách mở này).
  return { title: { default: `${n} — Bảng điều khiển`, template: `%s — ${n}` }, appleWebApp: { capable: true, title: n.length > 12 ? "Góp ý" : n, statusBarStyle: "default" } };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2a55e0" };

// Trang trí ngày lễ (public/le-hoi.js, tệp dùng chung nhiều hệ thống, đừng sửa ở đây; hình riêng của hub ở le-hoi-rieng.js): để yên các màn hình trả lời góp ý và nhập liệu.
const HOLIDAY_SKIP = `^${BASE_PATH}/(inbox|board|keys|users|account|projects/[^/]+/settings)(/|$)`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body className="min-h-dvh">
        {children}
        <script src={withBase("/le-hoi-rieng.js")} defer />
        <script src={withBase("/le-hoi.js")} defer data-skip={HOLIDAY_SKIP} data-header="[data-topbar]" data-corner="right" />
      </body>
    </html>
  );
}
