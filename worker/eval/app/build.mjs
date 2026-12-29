// Dựng trang tĩnh: ghép dữ liệu vào mẫu trong src/pages rồi ghi ra dist/.
import fs from "node:fs";
import { bangDiem } from "./src/lib/diem.js";
import { lichHoc } from "./src/lib/lich.js";
import { xuatCsv } from "./src/lib/xuat-csv.js";

fs.mkdirSync("dist", { recursive: true });
const data = JSON.parse(fs.readFileSync("data/lop.json", "utf8"));
const vars = { bangDiem: bangDiem(data.sinhVien), lichHoc: lichHoc(data.buoiHoc) };
for (const f of fs.readdirSync("src/pages")) {
  const html = fs.readFileSync(`src/pages/${f}`, "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in vars)) throw new Error(`Thiếu biến ${k} ở ${f}`);
    return vars[k];
  });
  fs.writeFileSync(`dist/${f}`, html);
}
fs.writeFileSync("dist/bang-diem.csv", xuatCsv(data.sinhVien));
