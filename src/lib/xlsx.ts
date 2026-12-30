/**
 * Đọc và ghi .xlsx tối thiểu, không thêm thư viện: hub chỉ cần chữ trong ô, không cần công thức hay biểu đồ.
 * Tệp tải lên là dữ liệu KHÔNG đáng tin: chặn dung lượng giải nén (bom nén), số ô, và quét thẻ một lượt (không lùi).
 * Khi ghi, mọi ô chữ là chuỗi (inlineStr) nên Excel không bao giờ chạy như công thức.
 */
import { deflateRawSync, inflateRawSync } from "node:zlib";

export type SheetData = { name: string; rows: string[][] };

export const XLSX_MAX_BYTES = 8 * 1024 * 1024;
const MAX_INFLATED = 80 * 1024 * 1024;
const MAX_CELLS = 400_000;
const MAX_COLS = 200;
const MAX_ROWS = 20_000;
/** Giới hạn của chính Excel cho một ô. */
const MAX_TEXT = 32_767;

export class XlsxError extends Error {}
const bad = (m: string) => new XlsxError(m);

/** Mở gói zip qua mục lục trung tâm (chịu được tệp có data descriptor). Chỉ giải nén tệp được hỏi tới. */
function openZip(buf: Buffer) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw bad("Tệp không phải .xlsx hợp lệ");
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const entries = new Map<string, { method: number; size: number; at: number }>();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw bad("Tệp .xlsx bị hỏng");
    const n = buf.readUInt16LE(p + 28);
    entries.set(buf.toString("utf8", p + 46, p + 46 + n).replace(/^\//, ""), { method: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), at: buf.readUInt32LE(p + 42) });
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  let left = MAX_INFLATED;
  return (name: string): string | null => {
    const e = entries.get(name);
    if (!e) return null;
    if (e.at + 30 > buf.length || buf.readUInt32LE(e.at) !== 0x04034b50) throw bad("Tệp .xlsx bị hỏng");
    const start = e.at + 30 + buf.readUInt16LE(e.at + 26) + buf.readUInt16LE(e.at + 28);
    const raw = buf.subarray(start, start + e.size);
    let out: Buffer;
    try {
      out = e.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, left) });
    } catch {
      throw bad("Tệp .xlsx quá lớn sau khi giải nén hoặc bị hỏng");
    }
    left -= out.length;
    if (left <= 0) throw bad("Tệp .xlsx quá lớn sau khi giải nén");
    return out.toString("utf8");
  };
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (m, hex, dec, name) => {
      if (name) return ENT[name.toLowerCase()];
      const c = hex ? parseInt(hex, 16) : Number(dec);
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m;
    })
    .replace(/_x000D_/g, "")
    .replace(/\r\n?/g, "\n");

const attr = (a: string, name: string) => a.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`))?.[1] ?? null;

/** Quét thẻ tuần tự: mỗi bước cho tên thẻ, thuộc tính, có phải thẻ đóng/tự đóng, và đoạn chữ ngay sau. */
function* tags(xml: string, names: string) {
  const re = new RegExp(`<(/?)(?:[A-Za-z0-9]+:)?(${names})(?=[\\s/>])([^<>]*)>([^<]*)`, "g");
  for (let m; (m = re.exec(xml)); ) {
    const self = m[3].endsWith("/");
    yield { name: m[2], close: m[1] === "/", self, attrs: self ? m[3].slice(0, -1) : m[3], text: m[4] };
  }
}

function sharedStrings(xml: string | null): string[] {
  const out: string[] = [];
  if (!xml) return out;
  let cur = "";
  let phonetic = false;
  for (const t of tags(xml, "si|t|rPh")) {
    if (t.name === "si") {
      if (t.close || t.self) { out.push(decode(cur)); cur = ""; }
    } else if (t.name === "rPh") phonetic = !t.close && !t.self;
    else if (!t.close && !phonetic) cur += t.text;
  }
  return out;
}

const colIndex = (ref: string) => {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0) - 64;
    if (c < 1 || c > 26) break;
    n = n * 26 + c;
  }
  return n - 1;
};

export function readXlsx(buf: Buffer): SheetData[] {
  if (buf.length > XLSX_MAX_BYTES) throw bad("Tệp quá lớn (tối đa 8 MB)");
  const file = openZip(buf);
  const book = file("xl/workbook.xml");
  if (!book) throw bad("Tệp không phải sổ tính Excel (.xlsx)");
  const rels = new Map<string, string>();
  for (const t of tags(file("xl/_rels/workbook.xml.rels") ?? "", "Relationship")) {
    const id = attr(t.attrs, "Id"), target = attr(t.attrs, "Target");
    if (id && target) rels.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }
  const strings = sharedStrings(file("xl/sharedStrings.xml"));
  const sheets: SheetData[] = [];
  let cells = 0;
  for (const s of tags(book, "sheet")) {
    const path = rels.get(attr(s.attrs, "[A-Za-z0-9]+:id") ?? "");
    const xml = path ? file(path) : null;
    if (!xml) continue;
    const rows: string[][] = [];
    let r = -1, c = -1, type = "", raw = "", inline = "", phonetic = false;
    const commit = () => {
      if (c < 0 || c >= MAX_COLS || !Number.isInteger(r) || r < 0 || r >= MAX_ROWS) return;
      const v = type === "s" ? (strings[Number(raw)] ?? "") : type === "inlineStr" ? decode(inline) : type === "b" ? (raw === "1" ? "TRUE" : "FALSE") : decode(raw);
      if (!v) return;
      // Tính cả ô đệm: vài ô rải rác ở góc xa vẫn chiếm bộ nhớ như bảng đầy.
      cells += 1 + Math.max(0, r + 1 - rows.length) + Math.max(0, c - (rows[r]?.length ?? 0));
      if (cells > MAX_CELLS) throw bad("Tệp có quá nhiều ô");
      while (rows.length <= r) rows.push([]);
      const row = rows[r];
      while (row.length < c) row.push("");
      row[c] = v.slice(0, MAX_TEXT);
    };
    for (const t of tags(xml, "row|c|v|t|rPh")) {
      if (t.name === "row") {
        if (!t.close) { r = Number(attr(t.attrs, "r") ?? r + 2) - 1; c = -1; }
      } else if (t.name === "c") {
        if (t.close) commit();
        else {
          const ref = attr(t.attrs, "r");
          c = ref ? colIndex(ref) : c + 1;
          type = attr(t.attrs, "t") ?? "";
          raw = inline = "";
        }
      } else if (t.name === "rPh") phonetic = !t.close && !t.self;
      else if (!t.close && !phonetic) {
        if (t.name === "v") raw = t.text;
        else inline += t.text;
      }
    }
    sheets.push({ name: decode(attr(s.attrs, "name") ?? "Sheet"), rows });
  }
  if (!sheets.length) throw bad("Tệp không có trang tính nào");
  return sheets;
}

// ── Ghi ─────────────────────────────────────────────────────────────────────────────────────────

/** Kiểu ô có sẵn: thường, tiêu đề, và ba màu đánh dấu mà các nhóm đang dùng. */
export type CellStyle = "plain" | "head" | "yellow" | "red" | "green";
export type OutCell = string | number | null | undefined | { v: string | number | null; s: CellStyle };
export type OutSheet = { name: string; widths?: number[]; rows: OutCell[][] };

const STYLE_ID: Record<CellStyle, number> = { plain: 1, head: 2, yellow: 3, red: 4, green: 5 };
const FILLS = ["FFDCE6F1", "FFFFF2B3", "FFF8C9C4", "FFD5EBCB"];

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function zip(files: [string, string][]): Buffer {
  const parts: Buffer[] = [];
  const dir: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text, "utf8");
    const packed = deflateRawSync(data);
    const n = Buffer.from(name, "utf8");
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0x21, 12); // 01/01/1980: tệp cùng nội dung luôn giống nhau từng byte
    h.writeUInt32LE(crc32(data), 14);
    h.writeUInt32LE(packed.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(n.length, 26);
    const d = Buffer.alloc(46);
    d.writeUInt32LE(0x02014b50, 0);
    d.writeUInt16LE(20, 4);
    h.copy(d, 6, 4, 30);
    d.writeUInt32LE(at, 42);
    parts.push(h, n, packed);
    dir.push(d, n);
    at += 30 + n.length + packed.length;
  }
  const cd = Buffer.concat(dir);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(files.length, 8);
  e.writeUInt16LE(files.length, 10);
  e.writeUInt32LE(cd.length, 12);
  e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, e]);
}

const esc = (s: string) =>
  s
    // Ký tự điều khiển không hợp lệ trong XML 1.0 làm Excel báo tệp hỏng.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

/** Tên trang tính hợp lệ với Excel: tối đa 31 ký tự, không có : \ / ? * [ ], không trùng nhau. */
function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const base = raw.replace(/[:\\/?*[\]]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Trang";
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
    used.add(n.toLowerCase());
    return n;
  });
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';

export function writeXlsx(sheets: OutSheet[]): Buffer {
  const names = sheetNames(sheets.map((s) => s.name));
  const xf = (fill: number, font: number) => `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`;
  const side = (n: string) => `<${n} style="thin"><color rgb="FFBFC5CE"/></${n}>`;
  const files: [string, string][] = [
    ["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${HEAD}<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${HEAD}<styleSheet ${NS}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="${FILLS.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${FILLS.map((f) => `<fill><patternFill patternType="solid"><fgColor rgb="${f}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${xf(0, 0)}${xf(2, 1)}${xf(3, 0)}${xf(4, 0)}${xf(5, 0)}</cellXfs></styleSheet>`],
  ];
  sheets.forEach((s, i) => {
    const cols = s.widths?.length ? `<cols>${s.widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
    const rows = s.rows.map((row, r) => {
      const cs = row.map((cell, c) => {
        const o = cell !== null && typeof cell === "object" ? cell : { v: cell ?? null, s: (r === 0 ? "head" : "plain") as CellStyle };
        const ref = `r="${colName(c)}${r + 1}" s="${STYLE_ID[o.s]}"`;
        if (o.v === null || o.v === "") return `<c ${ref}/>`;
        if (typeof o.v === "number") return `<c ${ref}><v>${o.v}</v></c>`;
        return `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${esc(o.v.slice(0, 32_000))}</t></is></c>`;
      });
      return `<row r="${r + 1}">${cs.join("")}</row>`;
    });
    files.push([`xl/worksheets/sheet${i + 1}.xml`, `${HEAD}<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows.join("")}</sheetData></worksheet>`]);
  });
  return zip(files);
}
