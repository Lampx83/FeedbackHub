/**
 * Bộ đếm lượt xem (Histats + Google Analytics 4) — TẮT theo mặc định, chỉ bật khi người vận hành đặt
 * HUB_HISTATS_SID / HUB_GA_ID. Chỉ gắn ở trang đăng nhập: bảng điều khiển (trang quản trị) không được
 * tải mã của bên thứ ba, nên sau khi đăng nhập trang phải được nạp lại toàn bộ (xem LoginForm).
 */
export type CounterIds = { histatsSid?: string; gaId?: string };

export const validHistatsSid = (v: string) => (/^\d{4,12}$/.test(v) ? v : "");
export const validGaId = (v: string) => (/^G-[A-Z0-9]{4,20}$/.test(v) ? v : "");

const SENSITIVE = /@|%40|token|secret|passw|session|jwt|credential|[?&#](code|key)=/i;

/** Chỉ đếm địa chỉ "sạch": không query/hash, và cả địa chỉ lẫn trang dẫn tới không mang email hay token. */
export function countable(href: string, referrer: string): boolean {
  const u = new URL(href);
  if (u.search || u.hash) return false;
  return !SENSITIVE.test(href) && !SENSITIVE.test(referrer);
}

type CounterWindow = Window & {
  _Hasync?: string[][];
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  __viewCounters?: boolean;
};

/** Mã đếm của bên thứ ba đã được nạp vào tài liệu hiện tại chưa. */
export const countersLoaded = () => typeof window !== "undefined" && Boolean((window as CounterWindow).__viewCounters);

function addScript(id: string, src: string) {
  document.getElementById(id)?.remove();
  const s = document.createElement("script");
  s.id = id;
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

/** Ghi đúng một lượt xem cho lần hiển thị trang này. */
export function countPageView({ histatsSid, gaId }: CounterIds) {
  if ((!histatsSid && !gaId) || !countable(window.location.href, document.referrer)) return;
  const w = window as CounterWindow;
  w.__viewCounters = true;
  if (histatsSid) {
    // Chuyển trang phía trình duyệt rồi quay lại: phải gán lại hàng đợi và chèn lại script thì Histats mới đếm.
    w._Hasync = [["Histats.start", `1,${histatsSid},4,0,0,0,00010000`], ["Histats.fasi", "1"], ["Histats.track_hits", ""]];
    addScript("view-counter-histats", "https://s10.histats.com/js15_as.js");
  }
  // GA4 tự đếm các lần đổi địa chỉ sau đó, nên chỉ nạp và cấu hình một lần.
  if (gaId && !document.getElementById("view-counter-ga")) {
    const queue = (w.dataLayer ??= []);
    w.gtag = function gtag() {
      // gtag.js đòi đúng đối tượng `arguments`, không nhận mảng.
      // eslint-disable-next-line prefer-rest-params
      queue.push(arguments);
    };
    w.gtag("js", new Date());
    w.gtag("config", gaId);
    addScript("view-counter-ga", `https://www.googletagmanager.com/gtag/js?id=${gaId}`);
  }
}
