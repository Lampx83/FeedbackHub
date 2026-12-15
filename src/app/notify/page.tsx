import type { Metadata } from "next";
import { withBase } from "@/lib/base-path";
import { hubName } from "@/lib/env";
import { pushConfigured, vapidPublicKey } from "@/lib/push";
import { NotifyClient } from "./NotifyClient";

export const dynamic = "force-dynamic";

const LINK_RE = /^[\w-]{10,2000}\.[\w-]{10,2000}\.[\w-]{10,2000}$/;

/**
 * Trang công khai để NGƯỜI GÓP Ý (sinh viên…) bật thông báo đẩy trên điện thoại/máy tính: cài hub lên màn hình chính
 * (bắt buộc trên iPhone) rồi bấm "Bật thông báo". Người góp ý không có tài khoản hub: trang nhận một token liên kết
 * ngắn hạn do widget cấp (?k=…), chỉ dùng được để đăng ký/huỷ thiết bị của chính họ. Manifest đi kèm token để biểu tượng
 * trên màn hình chính mở lại đúng trang này.
 */
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ k?: string | string[] }> }): Promise<Metadata> {
  const k = (await searchParams).k;
  const key = typeof k === "string" && LINK_RE.test(k) ? `?k=${encodeURIComponent(k)}` : "";
  return {
    title: "Thông báo trả lời góp ý",
    manifest: withBase(`/notify/manifest.webmanifest${key}`),
    robots: { index: false, follow: false },
    appleWebApp: { capable: true, title: "Góp ý", statusBarStyle: "default" },
  };
}

export default function NotifyPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-8">
      <NotifyClient hubName={hubName()} enabled={pushConfigured()} vapidKey={vapidPublicKey()} />
    </main>
  );
}
