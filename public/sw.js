/* Service worker của Feedback Hub: nhận thông báo đẩy (Web Push) và mở đúng góp ý khi bấm vào. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = {}; }
  const title = typeof d.title === "string" ? d.title.slice(0, 120) : "Thông báo";
  // Biểu tượng đặt cạnh sw.js (cùng đường dẫn gốc của hub, kể cả khi hub chạy dưới một tiền tố như /feedbackhub).
  const asset = (p) => new URL(p, self.registration.scope).href;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof d.body === "string" ? d.body.slice(0, 600) : "",
      tag: typeof d.tag === "string" ? d.tag.slice(0, 100) : undefined,
      icon: asset("icons/icon-192.png"),
      badge: asset("icons/badge-96.png"),
      timestamp: Date.now(),
      data: { url: typeof d.url === "string" ? d.url : "", app: d.app === true },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  // Mặc định chỉ mở địa chỉ cùng nguồn (chống thông báo giả dẫn sang trang khác). Riêng thông báo gửi người góp ý
  // (cờ app, do hub đặt trong nội dung đã mã hoá) được mở trang của ứng dụng chủ, kể cả khác nguồn — nhưng chỉ http(s).
  let target = self.registration.scope;
  try {
    const u = new URL(data.url, self.location.origin);
    if (u.origin === self.location.origin || (data.app === true && (u.protocol === "https:" || u.protocol === "http:"))) target = u.href;
  } catch { /* dùng mặc định */ }
  const strip = (h) => h.split("#")[0];
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      // Ưu tiên tab đang mở đúng trang đó (khác nhau ở phần #): chuyển phần # để widget mở đúng góp ý, không tải lại trang.
      const same = list.find((c) => strip(c.url) === strip(target));
      // navigate() chỉ chạy với tab do service worker này kiểm soát; tab của ứng dụng chủ thì bị từ chối → mở tab mới.
      if (same && "navigate" in same) return same.navigate(target).then((c) => (c || same).focus()).catch(() => self.clients.openWindow(target));
      if (data.app === true) return self.clients.openWindow(target);
      const open = list.find((c) => c.url.startsWith(self.registration.scope));
      if (open && "navigate" in open) return open.navigate(target).then((c) => c && c.focus());
      return self.clients.openWindow(target);
    }),
  );
});
