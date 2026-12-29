import type { Metadata, Viewport } from "next";
import { HolidayPaint } from "@/components/HolidayPaint";
import { withBase } from "@/lib/base-path";
import { hubName } from "@/lib/env";
import { holidayScript, holidaySkip } from "@/lib/holiday";
import "./globals.css";

// Đọc tên lúc chạy (HUB_NAME), không đóng băng lúc dựng.
export const dynamic = "force-dynamic";
export function generateMetadata(): Metadata {
  const n = hubName();
  // appleWebApp: cho iPhone mở hub toàn màn hình khi cài lên màn hình chính (thông báo đẩy trên iOS cần cách mở này).
  return { title: { default: `${n} — Bảng điều khiển`, template: `%s — ${n}` }, appleWebApp: { capable: true, title: n.length > 12 ? "Góp ý" : n, statusBarStyle: "default" } };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2a55e0" };

// Trang trí ngày lễ: hình do public/le-hoi.js vẽ sau (tệp dùng chung nhiều hệ thống, đừng sửa ở đây; hình riêng của hub ở le-hoi-rieng.js);
// màu trang do script trong <head> gắn dấu data-mua trước lần vẽ đầu (src/lib/holiday.ts, màu ở globals.css) nên <html> cần suppressHydrationWarning.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: holidayScript() }} />
      </head>
      <body className="min-h-dvh">
        <HolidayPaint />
        {children}
        <script src={withBase("/le-hoi-rieng.js")} defer />
        <script src={withBase("/le-hoi.js")} defer data-skip={holidaySkip()} data-header="[data-topbar]" data-corner="right" />
      </body>
    </html>
  );
}
