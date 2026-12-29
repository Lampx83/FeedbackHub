import { BASE_PATH } from "./base-path";

/**
 * Màu trang theo dịp lễ, gắn TRƯỚC lần vẽ đầu để trang không nháy từ màu gốc sang màu lễ.
 *
 * Màu nằm trong globals.css dưới `html[data-mua="<dịp>"]`. Đoạn script nội tuyến ở đây (đặt trong <head>, chạy đồng bộ) quyết định có gắn
 * dấu `data-mua` hay không. Hình trang trí vẫn do public/le-hoi.js lo và hiện sau.
 *
 * Điều kiện phải khớp với public/le-hoi.js (khoảng ngày, trang bỏ qua, khoá tắt); holiday.test.ts so hai bên.
 */

/** Màn hình trả lời góp ý và nhập liệu thì để yên. Cũng là data-skip của le-hoi.js. */
export const holidaySkip = (base = BASE_PATH) => `^${base}/(inbox|board|keys|users|account|projects/[^/]+/settings)(/|$)`;

/** Danh sách bỏ qua mặc định (SKIP) của le-hoi.js, chép nguyên. */
export const DEFAULT_SKIP = "(^|\\/)(exams?|thi|vao-thi|phong-thi|lam-bai|quiz(zes)?|tests?|practice|luyen-tap|luyen-de|contests?|proctor(ing)?|embed|print|present|player|checkout|thanh-toan)(\\/|$)";

/** Dịp có đổi màu trang: [mã dịp trong le-hoi.js, ngày đầu, ngày cuối] dạng tháng*100+ngày, giờ Việt Nam; đầu > cuối là vắt qua năm mới. Thêm dịp thì thêm cả màu trong globals.css. */
export const PAINTED: [string, number, number][] = [["noel", 1215, 101]];

/** Tên hàm trên window để HolidayPaint xét lại khi chuyển trang mà không tải lại. */
export const HOLIDAY_FN = "__muaLe";

export function holidayScript(base = BASE_PATH): string {
  const j = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `(function(){var H=document.documentElement,F=(location.search.match(/[?&]le=([\\w-]+)/)||[])[1],S=[${j(DEFAULT_SKIP)},${j(holidaySkip(base))}].map(function(s){return new RegExp(s,"i")}),E=${j(PAINTED)};
function W(){var v="",o=null;try{var d=new Date(Date.now()+252e5),y=d.getUTCFullYear(),n=(d.getUTCMonth()+1)*100+d.getUTCDate(),p=location.pathname;
if(self===top&&!S.some(function(r){return r.test(p)}))E.forEach(function(e){var a=e[1],b=e[2],w=a>b;if(!v&&(F?F===e[0]:w?n>=a||n<=b:n>=a&&n<=b))v=e[0]+"-"+(w&&n<=b?y-1:y)});
try{o=localStorage.getItem(${j(`le-hoi-off:${base}/`)})}catch(e){}
v=v&&(F||o!==v)?v.replace(/-\\d+$/,""):""}catch(e){v=""}
if(v)H.setAttribute("data-mua",v);else H.removeAttribute("data-mua")}
W();window.${HOLIDAY_FN}=W;["click","storage","visibilitychange"].forEach(function(k){addEventListener(k,function(){setTimeout(W)})})})()`;
}
