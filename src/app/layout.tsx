import type { Metadata, Viewport } from "next";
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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
