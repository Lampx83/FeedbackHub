/*
 * Bộ hình ngày lễ riêng của Feedback Hub: hòm thư góp ý. Dùng cùng le-hoi.js (tệp chung lo lịch bật tắt, thiệp, né nút).
 * Không treo dải trên đầu trang: chỉ một hòm thư đứng ở góc dưới, đổi áo theo từng dịp, và thư bay xuống.
 * Tên hub đội mũ (mỗi dịp một kiểu). Riêng Noel: trang đổi sang đỏ bưu điện, có tuyết đọng ở khung đăng nhập và đầu bảng điều khiển.
 * Bám vào data-hub-name, data-hub-head, data-login-card trong mã giao diện. Không đụng widget nhúng.
 */
window.LE_HOI_RIENG = function (L) {
  var f = L.f, BLUE = "#2a55e0", LIGHT = "#5b80f5", DEEP = "#16307f";

  function heart(x, y, r, c) {
    return "<path transform='translate(" + f(x) + " " + f(y) + ") scale(" + Math.round(r * 10) / 100 + ")' d='M0 9C-14-1-9-11-3.500-9.500-1.500-9-.5-7.500 0-6 .5-7.500 1.500-9 3.500-9.500 9-11 14-1 0 9z' fill='" + c + "'/>";
  }
  function mail(x, y, w, a, seal, cls) { // phong bì, tâm ở (x, y)
    var h = w * 0.66;
    return "<g transform='translate(" + f(x) + " " + f(y) + ") rotate(" + a + ")'><g" + (cls ? " class='" + cls + "'" : "") + "><path d='M" + f(-w / 2) + " " + f(-h / 2) + "h" + f(w) + "v" + f(h) + "h" + f(-w) + "z' fill='#fffaf0' stroke='#b9c4dc' stroke-width='" + f(Math.max(0.6, w * 0.035)) + "'/><path d='M" + f(-w / 2) + " " + f(-h / 2) + "L0 " + f(h * 0.12) + "L" + f(w / 2) + " " + f(-h / 2) + "' fill='#eef2fb' stroke='#b9c4dc' stroke-width='" + f(Math.max(0.6, w * 0.035)) + "' stroke-linejoin='round'/>" + heart(0, h * 0.1, w * 0.13, seal || "#e2434f") + "</g></g>";
  }
  function bubble(x, y, w, c, mark) { // bong bóng thoại
    var h = w * 0.7;
    return "<g transform='translate(" + f(x) + " " + f(y) + ")'><path d='M" + f(-w * 0.32) + " " + f(-h / 2) + "H" + f(w * 0.32) + "q" + f(w * 0.18) + " 0 " + f(w * 0.18) + " " + f(w * 0.18) + "V" + f(h / 2 - w * 0.18) + "q0 " + f(w * 0.18) + " " + f(-w * 0.18) + " " + f(w * 0.18) + "H" + f(-w * 0.06) + "L" + f(-w * 0.28) + " " + f(h / 2 + w * 0.2) + "V" + f(h / 2) + "q" + f(-w * 0.22) + " 0 " + f(-w * 0.22) + " " + f(-w * 0.18) + "V" + f(-h / 2 + w * 0.18) + "q0 " + f(-w * 0.18) + " " + f(w * 0.18) + " " + f(-w * 0.18) + "z' fill='" + c + "'/>" + (mark || "") + "</g>";
  }
  // Hòm thư trong khung 92x108: cửa mở bên trái, thư thò ra, cờ đỏ dựng. o: { snow, top, foot }
  function box(o) {
    var s = "<path d='M43 62h11v42H43z' fill='#8a5836'/><path d='M50 62h4v42h-4z' fill='#6c4127'/>";
    s += o.snow ? "<path d='M8 108q6-13 24-10 13-10 29-2 20-3 25 12z' fill='#f4f8fe'/><path d='M8 108q8-6 24-4 16-5 30-1 16-2 24 5z' fill='#cddcf0'/>" : "<path d='M12 108q5-9 21-8 13-7 27-1 17-2 22 9z' fill='#5f9a57'/><path d='M12 108q9-4 22-3 14-3 26 0 14-1 22 3z' fill='#47794a'/>";
    s += "<path d='M30 22H66q17 0 17 17V65H30z' fill='" + BLUE + "'/><path d='M30 57H83v8H30z' fill='#1f43ba'/><path d='M14 65V39a17 17 0 0 1 34 0V65z' fill='" + LIGHT + "'/><path d='M18 62V39a13 13 0 0 1 26 0V62z' fill='" + DEEP + "'/>";
    s += mail(33, 47, 21, -16, "#f0a93a") + mail(27, 52, 22, 9, "#e2434f", "thu");
    s += "<path d='M12 63h38l-5 11q-1 2-3 2H20q-2 0-3-2z' fill='" + LIGHT + "'/><path d='M12 63h38l-1 2.500H13z' fill='#8ba6fb'/>";
    s += bubble(66, 47, 19, "#fff", heart(0, 0.5, 4.6, "#e2434f"));
    s += "<path d='M78 45V16' stroke='#b3262f' stroke-width='2.600' stroke-linecap='round'/><path d='M78 15h12l-3 4.500 3 4.500H78z' fill='#e2434f'/>";
    if (o.snow) s += "<path d='M10 38q1-19 21-20h34q19 0 21 18-3 6-7 1-4 7-9 0-5 8-11 0-6 7-12-1-5-10-16-10-12 0-15 12-4 5-6 0z' fill='#fff'/><path d='M47 36q6 8 12 1 6 8 11 0 5 7 9 0' fill='none' stroke='#cddcf0' stroke-width='1.500' stroke-linecap='round'/>";
    return s + (o.top || "");
  }
  // Lá thư có cánh bay ngang trang rồi hạ xuống đúng hòm thư ở góc phải.
  function flying() {
    var wing = "<path d='M0 0q-6-19-25-21 3 5 9 7-9-1-13-4 3 8 13 10-7 2-12 0 7 9 28 8z' fill='#fff' stroke='#9fb0d4' stroke-width='1.200' stroke-linejoin='round'/>";
    return "<svg viewBox='0 0 84 56' aria-hidden='true'><g class='canh' style='transform-origin:44px 27px'><g transform='translate(50 25) scale(.8)' opacity='.75'>" + wing + "</g></g>" + mail(52, 34, 40, 8, "#e2434f") + "<g class='canh' style='transform-origin:40px 32px'><g transform='translate(42 31)'>" + wing + "</g></g></svg>";
  }
  function orn(o) { return function () { return "<svg viewBox='0 0 92 108' aria-hidden='true'>" + box(o) + "</svg>"; }; }

  // Cảnh trên thiệp: cùng chiếc hòm thư đó, đặt giữa khung cảnh của từng dịp. o thêm: { label, sky, stars, back, ground, front }
  function scene(o) {
    return function () {
      var s = L.sky(o.sky[0], o.sky[1], o.sky[2], "<radialGradient id='ha'><stop offset='0' stop-color='#ffe2a0' stop-opacity='.6'/><stop offset='1' stop-color='#ffe2a0' stop-opacity='0'/></radialGradient>");
      if (o.stars) s += L.stars(44, 170);
      s += "<ellipse cx='206' cy='206' rx='170' ry='128' fill='url(#ha)'/>" + (o.back || "");
      s += "<path d='M0 300q70-20 160-9t220-6v75H0z' fill='" + o.ground[0] + "'/><path d='M0 326q90-14 190-5t190-8v47H0z' fill='" + o.ground[1] + "'/>";
      // Thư bay thành một vòng cung vào hòm
      s += "<path d='M352 58Q250 20 150 92T96 176' fill='none' stroke='#fff' stroke-opacity='.5' stroke-width='2' stroke-dasharray='2 9' stroke-linecap='round'/>";
      s += mail(346, 62, 38, 14, "#e2434f") + mail(262, 50, 33, -10, "#f0a93a") + mail(176, 80, 30, -26, "#2f9e78") + mail(112, 134, 27, -44, "#e2434f");
      return L.pic(o.label, s + "<g transform='translate(104 126) scale(1.92)'>" + box(o) + "</g>" + (o.front || ""));
    };
  }

  function house(x, w, h, c, r, k) { return "<path d='M" + x + " 306v-" + h + "h" + w + "v" + h + "z' fill='" + c + "'/><path d='M" + (x - 7) + " " + (306 - h) + "l" + (w / 2 + 7) + "-30 " + (w / 2 + 7) + " 30z' fill='" + r + "'/>" + L.win(x + w * 0.18, 322 - h, w * 0.22, 18, "#ffd27a", k) + L.win(x + w * 0.58, 322 - h, w * 0.22, 18, "#ffbf57", k + 3); }
  function pine() { // cây thông treo bong bóng thoại
    var s = "", y = [168, 198, 232, 268], w = [26, 38, 50, 62];
    s += "<path d='M50 300h12v26H50z' fill='#6c4127'/>";
    for (var i = 3; i >= 0; i--) s += "<path d='M56 " + (y[i] - 26) + "L" + (56 + w[i]) + " " + (y[i] + 38) + "q-" + w[i] + " 10-" + 2 * w[i] + " 0z' fill='" + (i % 2 ? "#174a3a" : "#1f6049") + "'/><path d='M56 " + (y[i] - 26) + "l" + f(w[i] * 0.42) + " 26q-" + f(w[i] * 0.3) + "-5-" + f(w[i] * 0.42) + " 2-" + f(w[i] * 0.2) + "-8-" + f(w[i] * 0.42) + "-2z' fill='#eef5fc'/>";
    var B = [[52, 212, "#ffd27a"], [72, 238, "#ff8f86"], [36, 248, "#9db6ff"], [60, 272, "#fff3d6"], [88, 288, "#ffd27a"], [26, 290, "#ff8f86"]];
    B.forEach(function (b, k) { s += "<g class='w' style='--p:-" + k * 640 + "ms'>" + bubble(b[0], b[1], 17, b[2]) + "</g>"; });
    return s + heart(56, 140, 13, "#ff6b6b");
  }
  function robin(x, y) { return "<g transform='translate(" + x + " " + y + ")'><path d='M-15 3q-9 1-14 7 10 2 17-3z' fill='#5b4636'/><ellipse rx='15' ry='12' fill='#6f5644'/><path d='M4-10q14 2 11 13-3 9-13 9-6-10 2-22z' fill='#e8623c'/><circle cx='9' cy='-9' r='8' fill='#6f5644'/><circle cx='12' cy='-10' r='1.700' fill='#1d1512'/><path d='M16-10l7 2-7 3z' fill='#f0b33c'/><path d='M-2 11v7M4 11v7' stroke='#8a5836' stroke-width='1.600'/></g>"; }

  // Thư, trái tim, bong bóng thoại (và hoa hoặc tuyết của từng dịp) rơi xen nhau. i là thứ tự màu.
  function drop(g, c, i) {
    if (i < 2) { // phong bì
      g.fillStyle = "#fffaf0"; g.strokeStyle = "#8fa0c6"; g.lineWidth = 1.6; g.lineJoin = "round";
      g.beginPath(); g.rect(-16, -10.5, 32, 21); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(-16, -10.5); g.lineTo(0, 2.5); g.lineTo(16, -10.5); g.stroke();
      g.fillStyle = c; g.beginPath(); g.arc(0, 2, 3.6, 0, 6.3); g.fill(); return;
    }
    if (i === 2) { g.beginPath(); g.moveTo(0, 11); g.bezierCurveTo(-18, -1, -11, -14, -4, -11.5); g.quadraticCurveTo(-1, -10, 0, -7); g.quadraticCurveTo(1, -10, 4, -11.5); g.bezierCurveTo(11, -14, 18, -1, 0, 11); g.fill(); return; }
    g.beginPath(); g.arc(0, 0, 5.5, 0, 6.3); g.fill(); // hạt tuyết, cánh hoa nhỏ
  }
  function fall(a, b) { return { fall: { draw: drop, size: [15, 25], spin: 0.7 }, colors: ["#e2434f", "#f0a93a", "#e8566b", a, b || a] }; }
  function mix() { var o = {}; for (var i = 0; i < arguments.length; i++) for (var k in arguments[i]) o[k] = arguments[i][k]; return o; }
  function make(o, rest) { return mix({ orn: orn(o), scene: scene(o), nutMau: ["#ffd66b", "#14265e"] }, rest); }

  var peach = L.bloom(20, 20, 8, "#ff9db4", "#c8324f", 5, 10, 0.44) + L.bloom(33, 15, 9, "#ffc3d0", "#c8324f", 5, 40, 0.44) + L.bloom(47, 18, 7, "#ff9db4", "#c8324f", 5, 0, 0.44) + "<path d='M8 28Q30 16 60 20' stroke='#5b3323' stroke-width='2' fill='none'/>";
  // Bay ngang sát đầu trang, phía trên khung đăng nhập: không lướt qua ô nhập hay nút đăng nhập.
  var BAY = { kieu: "bay", svg: flying, w: 84, h: 56, wNho: 58, y: 0.06, doc: 0.04, giay: 11, song: 2, nhun: 8, sau: 1.5 };
  // Tuyết đọng. Mỗi trang chỉ có một trong ba chỗ này: khung đăng nhập, thanh đầu trang điện thoại, đầu cột trái máy tính.
  function dong(o, vao, h, hat) { return { kieu: "dong", lop: o === "chan" ? "nap" : "", o: o, vao: vao, w: 100, h: h, hNho: h, svg: function (g) { return L.tuyetDong(g, hat, false, o === "chan"); } }; }
  var TUYET = [dong("chan", "[data-login-card]", 24, 38), dong("dau", "[data-topbar][data-hub-head]", 11, 12), dong("dau", "aside [data-hub-head]", 11, 5)];
  // Đỏ bưu điện. Chỉ đổi biến màu; biểu đồ, trạng thái giữ nguyên. Nút chính đã đỏ nên báo lỗi và nút xóa chuyển cam nâu.
  var DO = ":root{--brand:#b01c2b;--ring:rgba(176,28,43,.4);--bg:#faf5f3;--surface-2:#f6ecea;--line:#eadcda;--danger:#8a4300}" +
    "[data-hub-head]{background:#861320;border-color:#861320}[data-hub-name]{position:relative}[data-hub-head]>[data-hub-name]{color:#fff}" +
    "[data-hub-head] button[aria-expanded]{color:#ffe3df}[data-hub-head] button[aria-expanded]:hover{color:#fff;background:rgba(255,255,255,.16)}[data-hub-head] button[aria-expanded]>span{background:#ffd66b;color:#4a0d15}" +
    ".bg-red-600{background:#8a4300}.bg-red-600:hover{background:#6f3600}[role=alert]{background:#fff0df;border-color:#e3b27a;color:#7a3b00}" +
    "@media (prefers-color-scheme:dark){:root{--brand:#ff9a96;--brand-fg:#3a070d;--ring:rgba(255,154,150,.5);--bg:#130e0f;--surface:#1d1618;--surface-2:#292022;--line:#3a2d30;--danger:#ffb36b}" +
    "[data-hub-head]{background:#7d1220;border-color:#7d1220}.bg-brand{background:#c4293a;color:#fff}.bg-red-600,.bg-red-600:hover{background:#ffb36b;color:#3b1d00}[role=alert]{background:rgba(255,179,107,.12);border-color:rgba(255,179,107,.45);color:#ffd0a3}}";
  var meadow = ["#6f9a55", "#4f7f45"];
  return {
    chung: {
      garland: false, lop: [BAY], logo: { vao: "[data-hub-name]", theo: 0.27, ax: 0, ay: 0.24, bx: 0.42, by: 0.66 }, nut: ["Thả thư bay", "Send letters flying"],
      css: ".l-dong{overflow:hidden}.nap{border-radius:12px}.mu svg{filter:drop-shadow(0 0 .8px rgba(255,255,255,.9)) drop-shadow(0 1px 1px rgba(0,0,0,.25))}.o{width:92px;height:108px;bottom:0}.o.left{left:8px}.o.right{right:8px}" +
        // Khi nép: chỉ thò ra trong lề trang (24px trở lên ở máy tính, 16px ở điện thoại), không chạm nội dung.
        ".o.right.nep{transform:translateX(78px)}.o.left.nep{transform:translateX(-78px)}" +
        ".thu{animation:tho 5s ease-in-out infinite}@keyframes tho{0%,70%,100%{transform:none}80%{transform:translate(-3px,-4px)}}" +
        ".canh{animation:vo .55s ease-in-out infinite alternate}@keyframes vo{from{transform:rotate(-7deg)}to{transform:rotate(20deg)}}" +
        "@media (max-width:640px){.o{width:64px;height:75px;bottom:0}.o.left{left:4px}.o.right{right:4px}.o.right.nep{transform:translateX(54px)}.o.left.nep{transform:translateX(-54px)}}.o.nep:hover,.o.nep:focus-visible{transform:none}" +
        "@media (prefers-reduced-motion:reduce){.thu,.canh{animation:none}}"
    },
    noel: make({
      snow: true, label: "Hòm thư góp ý đầy thư dưới tuyết đêm Giáng sinh, bên cây thông treo bong bóng thoại", sky: ["#0c1740", "#27428c", "#e2a06a"], stars: true, ground: ["#d5e3f3", "#f7fbff"],
      back: house(270, 46, 58, "#3a4a86", "#22305f", 1) + house(322, 52, 76, "#46569a", "#22305f", 5), front: pine() + robin(226, 150)
    }, mix(fall("#a9c1e6", "#c3d5ef"), {
      trang: DO, lop: [BAY].concat(TUYET), card: ["#7d1220", "#fbdfda"], nutMau: ["#ffd66b", "#4a0d15"],
      vi: { h: "Giáng sinh an lành", p: "Cảm ơn bạn đã đọc và trả lời từng góp ý. Chúc bạn một mùa lễ ấm áp." },
      en: { h: "Merry Christmas", p: "Thank you for reading and answering every message. Have a warm holiday." }
    })),
    tet: make({
      top: peach, label: "Hòm thư góp ý cài hoa đào ngày Tết", sky: ["#8f1f33", "#d9574b", "#ffc27a"], ground: meadow,
      front: L.lantern(40, 70, 20, "#d8232f", "#8f121d") + L.lantern(78, 46, 14, "#d8232f", "#8f121d") + "<path d='M40 0v40M78 0v25' stroke='#c89234' stroke-width='1.600'/>"
    }, mix(fall("#ff9db4", "#ffc3d0"), { card: ["#6b1524", "#f7d8c8"] })),
    "8-3": make({
      top: L.rose(20, 21, 7, "#e8566b", "#b9283f", "#fff0ea") + L.rose(33, 15, 8, "#f79aa8", "#b9283f", "#fff0ea") + L.rose(47, 18, 7, "#e8566b", "#b9283f", "#fff0ea"), label: "Hòm thư góp ý cài hoa hồng ngày 8 tháng 3", sky: ["#f7b7c0", "#fbd5cf", "#ffeccf"], ground: meadow
    }, mix(fall("#f48a9a", "#ffc1c8"), { card: ["#6b1f33", "#f6d6d6"] })),
    "2-9": make({
      top: L.flag(26, 2, 24, 0) + "<path d='M26 1v24' stroke='#8a6a3a' stroke-width='1.800'/>", label: "Hòm thư góp ý cắm cờ đỏ sao vàng ngày Quốc khánh", sky: ["#4f9bd0", "#a9d8ea", "#ffe3ae"], ground: meadow
    }, { fall: "fire", card: ["#7a1713", "#fbe0b8"] }),
    "trung-thu": make({
      top: "<path d='M32 22V6' stroke='#c89234' stroke-width='1.600'/>" + L.starLantern(32, 12, 11), label: "Hòm thư góp ý treo đèn ông sao dưới trăng rằm", sky: ["#0d1540", "#3c2a6b", "#c4604f"], stars: true, ground: ["#3a4a5e", "#2a3548"],
      back: "<circle cx='310' cy='120' r='42' fill='#fff0bd'/><g fill='#ecd894' opacity='.7'><circle cx='298' cy='110' r='8'/><circle cx='324' cy='130' r='10'/></g>"
    }, mix(fall("#f7d34a", "#f0a63a"), { card: ["#2b1b4e", "#e7d6ee"] })),
    "20-11": make({
      top: L.bloom(20, 20, 8, "#ffce3d", "#a5541a", 13, 0, 0.2) + L.bloom(33, 14, 9, "#ffb32e", "#a5541a", 13, 8, 0.2) + L.bloom(47, 18, 8, "#ffce3d", "#a5541a", 13, 16, 0.2), label: "Hòm thư góp ý cài hoa cúc vàng ngày Nhà giáo", sky: ["#f6d58d", "#f9c79a", "#ffe9c4"], ground: meadow
    }, mix(fall("#ffce3d", "#ffb32e"), { card: ["#4a2a1c", "#f2dfc2"] }))
  };
};
