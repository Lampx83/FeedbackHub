"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { withBase } from "@/lib/base-path";

type View = "loading" | "server-off" | "ios-install" | "unsupported" | "blocked" | "need-link" | "ready" | "on";
type InstallEvent = Event & { prompt: () => Promise<void> };

const LS_KEY = "fh_notify_k";
const LINK_RE = /^[\w-]{10,2000}\.[\w-]{10,2000}\.[\w-]{10,2000}$/;

const urlB64 = (b: string) => {
  const raw = atob((b + "=".repeat((4 - (b.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string | null) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* bỏ qua */ } };

/** Token liên kết: ưu tiên ?k= trên địa chỉ, rồi bản đã lưu. Chỉ đọc `exp`/`name` để hiển thị — việc xác thực thật do máy chủ làm. */
function readLink(): { token: string; name: string | null } | null {
  const fromUrl = new URLSearchParams(location.search).get("k");
  const token = fromUrl && LINK_RE.test(fromUrl) ? fromUrl : lsGet(LS_KEY);
  if (!token || !LINK_RE.test(token)) return null;
  try {
    const p = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof p.exp !== "number" || p.exp * 1000 < Date.now() + 30_000) { lsSet(LS_KEY, null); return null; }
    lsSet(LS_KEY, token);
    return { token, name: typeof p.name === "string" ? p.name.slice(0, 80) : null };
  } catch {
    return null;
  }
}

const supported = () => "serviceWorker" in navigator && typeof PushManager !== "undefined" && typeof Notification !== "undefined";
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;

const btn = "inline-flex w-full items-center justify-center rounded-lg bg-brand px-4 py-3 text-base font-semibold text-brand-fg disabled:opacity-60";
const btn2 = "inline-flex w-full items-center justify-center rounded-lg border border-line bg-surface px-4 py-3 text-base font-medium disabled:opacity-60";

/** Thiết lập thông báo đẩy cho người góp ý: hướng dẫn cài lên màn hình chính (iPhone) → xin quyền khi bấm → đăng ký thiết bị. */
export function NotifyClient({ hubName, enabled, vapidKey }: { hubName: string; enabled: boolean; vapidKey: string }) {
  const [view, setView] = useState<View>("loading");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  const token = useRef<string | null>(null);
  const installEvt = useRef<InstallEvent | null>(null);

  const registerOnServer = useCallback(async (sub: PushSubscription) => {
    const j = sub.toJSON();
    return fetch(withBase("/api/v1/push"), {
      method: "POST",
      headers: { Authorization: `Bearer ${token.current}`, "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: j.endpoint, keys: j.keys }),
    });
  }, []);

  const detect = useCallback(async () => {
    const link = readLink();
    token.current = link?.token ?? null;
    setName(link?.name ?? null);
    if (!enabled) return setView("server-off");
    if (isIos() && !isStandalone()) return setView("ios-install");
    if (!supported()) return setView("unsupported");
    if (Notification.permission === "denied") return setView("blocked");
    const reg = await navigator.serviceWorker.getRegistration(withBase("/"));
    const sub = await reg?.pushManager.getSubscription();
    if (sub && Notification.permission === "granted") {
      // Làm mới đăng ký phía máy chủ khi còn token (cùng thiết bị đăng ký lại không nhân đôi).
      if (token.current) await registerOnServer(sub).catch(() => {});
      return setView("on");
    }
    setView(token.current ? "ready" : "need-link");
  }, [enabled, registerOnServer]);

  useEffect(() => {
    // Gọi sau một vi tác vụ: việc dò thiết bị đọc API trình duyệt (bên ngoài React) rồi mới đặt trạng thái.
    void Promise.resolve().then(detect).catch(() => setView("unsupported"));
    const onInstall = (e: Event) => { e.preventDefault(); installEvt.current = e as InstallEvent; setCanInstall(true); };
    window.addEventListener("beforeinstallprompt", onInstall);
    return () => window.removeEventListener("beforeinstallprompt", onInstall);
  }, [detect]);

  async function enable() {
    setBusy(true);
    setMsg(null);
    try {
      // Xin quyền ngay trong lúc bấm (trình duyệt chỉ hiện hộp thoại khi có thao tác của người dùng).
      const perm = await Notification.requestPermission();
      if (perm === "denied") return setView("blocked");
      if (perm !== "granted") return setMsg("Bạn chưa bấm “Cho phép” ở hộp thoại của trình duyệt. Bấm lại nút để thử lần nữa.");
      await navigator.serviceWorker.register(withBase("/sw.js"), { scope: withBase("/") });
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(vapidKey) }));
      const r = await registerOnServer(sub);
      if (!r.ok) {
        const e = (await r.json().catch(() => null)) as { error?: string } | null;
        if (!existing) await sub.unsubscribe().catch(() => {}); // đừng để thiết bị nhận nửa vời: trình duyệt có đăng ký mà máy chủ không biết
        if (r.status === 401) { lsSet(LS_KEY, null); token.current = null; setView("need-link"); return; }
        return setMsg(e?.error ?? `Máy chủ từ chối đăng ký (mã ${r.status}).`);
      }
      setView("on");
    } catch (e) {
      setMsg(`Không bật được thông báo: ${(e as Error).message || "lỗi không rõ"}.`);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration(withBase("/"));
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        if (token.current) {
          await fetch(withBase("/api/v1/push"), {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token.current}`, "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint }),
          }).catch(() => {});
        }
      }
      setView(token.current ? "ready" : "need-link");
    } catch (e) {
      setMsg(`Không tắt được: ${(e as Error).message || "lỗi không rõ"}.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="space-y-1 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Thông báo khi có trả lời</h1>
        <p className="text-sm text-muted">{hubName}{name ? ` · ${name}` : ""}</p>
      </header>

      <section className="space-y-4 rounded-xl border border-line bg-surface p-5" aria-live="polite">
        {view === "loading" && <p className="text-sm text-muted">Đang kiểm tra thiết bị…</p>}

        {view === "server-off" && <p className="text-sm">Hệ thống chưa bật thông báo đẩy. Hãy báo quản trị viên.</p>}

        {view === "ios-install" && (
          <>
            <p className="text-sm">Trên iPhone/iPad, thông báo chỉ hoạt động khi ứng dụng được <b>thêm vào Màn hình chính</b> (cần iOS 16.4 trở lên). Làm lần lượt:</p>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>Mở trang này bằng <b>Safari</b> (không phải trình duyệt nhúng trong Zalo, Facebook…).</li>
              <li>Bấm nút <b>Chia sẻ</b> (ô vuông có mũi tên hướng lên) ở thanh dưới.</li>
              <li>Chọn <b>Thêm vào Màn hình chính</b>, rồi bấm <b>Thêm</b>.</li>
              <li>Mở ứng dụng <b>Góp ý</b> vừa xuất hiện ở Màn hình chính, rồi bấm <b>Bật thông báo</b>.</li>
            </ol>
            <p className="text-xs text-muted">Nếu ứng dụng báo liên kết hết hạn: mở lại trang góp ý (ví dụ iView), bấm nút Góp ý → “Bật thông báo” để lấy liên kết mới.</p>
          </>
        )}

        {view === "unsupported" && (
          <p className="text-sm">Trình duyệt này không hỗ trợ thông báo đẩy. Hãy dùng Chrome hoặc Edge (Android, máy tính), Firefox, hoặc Safari trên iPhone (iOS 16.4+, sau khi thêm vào Màn hình chính).</p>
        )}

        {view === "blocked" && (
          <>
            <p className="text-sm font-medium">Thông báo đang bị chặn cho trang này.</p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li><b>Android (Chrome):</b> bấm biểu tượng ổ khoá cạnh địa chỉ → Quyền / Cài đặt trang web → Thông báo → Cho phép.</li>
              <li><b>iPhone:</b> Cài đặt → Thông báo → Góp ý → bật Cho phép thông báo.</li>
              <li><b>Máy tính:</b> bấm biểu tượng ổ khoá cạnh địa chỉ → Thông báo → Cho phép.</li>
            </ul>
            <button type="button" className={btn2} onClick={() => location.reload()}>Tôi đã cho phép — tải lại trang</button>
          </>
        )}

        {view === "need-link" && (
          <>
            <p className="text-sm">Liên kết thiết lập đã hết hạn hoặc chưa có. Mở lại trang góp ý của ứng dụng (ví dụ iView), bấm nút <b>Góp ý</b> → <b>Bật thông báo</b> để lấy liên kết mới.</p>
          </>
        )}

        {view === "ready" && (
          <>
            <p className="text-sm">Bấm nút dưới, rồi chọn <b>Cho phép</b> khi trình duyệt hỏi. Từ đó, khi góp ý của bạn có trả lời, điện thoại sẽ báo ngay — kể cả khi bạn đã đóng trang.</p>
            <button type="button" className={btn} disabled={busy} onClick={() => void enable()}>{busy ? "Đang bật…" : "Bật thông báo"}</button>
          </>
        )}

        {view === "on" && (
          <>
            <p className="text-sm font-medium">✅ Đã bật thông báo trên thiết bị này.</p>
            <p className="text-sm text-muted">Bạn sẽ nhận tin khi góp ý của mình có trả lời mới, hoàn thành hoặc không được thực hiện. Thông báo chỉ nêu tiêu đề góp ý của bạn và vài chữ đầu của câu trả lời.</p>
            <button type="button" className={btn2} disabled={busy} onClick={() => void disable()}>{busy ? "Đang tắt…" : "Tắt thông báo trên thiết bị này"}</button>
          </>
        )}

        {msg && <p role="alert" className="text-sm text-danger">{msg}</p>}
      </section>

      {canInstall && (view === "ready" || view === "on") && (
        <button type="button" className={btn2} onClick={() => void installEvt.current?.prompt()}>Thêm biểu tượng vào màn hình chính</button>
      )}
    </div>
  );
}
