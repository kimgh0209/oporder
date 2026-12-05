// OP ORDER 알림 수신용 서비스 워커
// 서버에서 "새 지시" 푸시가 오면 폰에 알림을 띄우고, 알림을 누르면 앱을 엽니다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  event.waitUntil(self.registration.showNotification(d.title || "OP ORDER", {
    body: d.body || "새 운전지시가 올라왔어요",
    icon: "icon.png",
    tag: "op-order-new",
    renotify: true,
    data: { url: d.url || self.registration.scope }
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) if ("focus" in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
