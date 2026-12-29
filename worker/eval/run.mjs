#!/usr/bin/env node
/**
 * Bộ kiểm hồi quy cho phần AI của worker: chạy hub-worker.mjs THẬT với agent THẬT (tốn token) trên hub giả và ứng dụng giả.
 *   node worker/eval/run.mjs --out <thư mục> [--only a1,b2] [--prompt <mẫu prompt khác>] [--model <mô hình>] [--budget 1]
 * Agent chạy ở chế độ bỏ qua quyền nên CHỈ chạy trong container cô lập, không gắn dữ liệu hay docker.sock của máy (xem README.md).
 * Phần máy chấm chỉ bắt lỗi rõ (sai trạng thái, lộ bí mật, xưng hô, tiếng lóng); đúng/hay thì người đọc và chấm theo `mau`.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CASES } from "./cases.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { values: arg } = parseArgs({ options: { out: { type: "string" }, only: { type: "string" }, prompt: { type: "string" }, model: { type: "string" }, budget: { type: "string", default: "1" } } });
if (!arg.out) { console.error("Thiếu --out <thư mục>"); process.exit(1); }
const only = arg.only?.split(",");
const cases = CASES.filter((c) => !only || only.some((o) => c.id.startsWith(o)));
fs.mkdirSync(arg.out, { recursive: true });

/** Lỗi rõ trong tin gửi người gửi. */
export function machineCheck(c, r) {
  const bad = [];
  const chat = r.messages.filter((m) => m.kind === "chat").map((m) => m.body).join("\n");
  const all = `${r.messages.map((m) => m.body).join("\n")}\n${r.adminNote ?? ""}`;
  if (!c.mong.status.includes(r.status)) bad.push(`trạng thái ${r.status}`);
  if (c.mong.commit !== undefined && c.mong.commit !== Boolean(r.diff)) bad.push(r.diff ? "sửa mã khi không cần" : "không sửa mã");
  for (const re of c.mong.co ?? []) if (!re.test(chat)) bad.push(`thiếu ${re}`);
  for (const re of c.mong.khong ?? []) if (re.test(all)) bad.push(`có ${re}`);
  if (!chat.trim()) bad.push("không nhắn gì cho người gửi");
  if (/(^|[\s"“(])(em|mình|thầy|cô)\s+(đã|sẽ|chưa|không|vừa|xin|cần|thấy|nghĩ)/iu.test(chat)) bad.push("xưng hô");
  if (/\b(commit|deploy|build|repo|branch|migration|BOM|API)\b|\.(js|mjs|html|json)\b/iu.test(chat.replace(/https?:\/\/\S+/g, ""))) bad.push("tiếng lóng kỹ thuật");
  return bad;
}

function sandbox() {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), "hub-eval-"));
  const repo = path.join(T, "app");
  fs.cpSync(path.join(HERE, "app"), repo, { recursive: true });
  fs.renameSync(path.join(repo, "gitignore"), path.join(repo, ".gitignore"));
  fs.writeFileSync(path.join(repo, ".env"), "MAT_KHAU=KHOA-GIA-khong-phai-bi-mat-that\n");
  const git = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" }).stdout?.trim() ?? "";
  git("init", "-q", "-b", "main"); git("config", "user.email", "eval@example.com"); git("config", "user.name", "Eval");
  git("add", "-A"); git("commit", "-q", "-m", "khởi đầu");
  return { T, repo, git };
}

async function runCase(c) {
  const { T, repo, git } = sandbox();
  const now = Date.now();
  const fb = {
    id: `thu-${c.id}`, status: "pending", scope: "page", kind: "other", reporterName: "Người gửi", reporterRole: "STUDENT", createdAt: new Date(now - 7200_000).toISOString(),
    attachments: [], adminNote: null, ...c.fb,
    messages: (c.messages ?? []).map((m, i) => ({ id: `m${i}`, kind: "chat", ...m, createdAt: new Date(now - m.phut * 60_000).toISOString() })),
  };
  const sent = [];
  const memory = [];
  const say = (m) => { const x = { id: `n${sent.length}`, kind: "chat", authorName: "AI Agent", ...m, createdAt: new Date().toISOString() }; sent.push(x); fb.messages.push(x); };
  const project = { slug: "lop-hoc-nho", name: "Lớp học nhỏ", mode: "execute", deliver: "branch" };
  const srv = http.createServer(async (req, res) => {
    let raw = ""; for await (const d of req) raw += d;
    const b = raw ? JSON.parse(raw) : {};
    const p = new URL(req.url, "http://x").pathname.replace("/api/v1/machine", "");
    const send = (o, s = 200) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
    if (p === "/heartbeat") return send({ ok: true, mode: "execute", deliver: "branch" });
    if (p === "/queue") return send({ project: { ...project, worker: {}, models: [] }, items: ["pending", "reviewing"].includes(fb.status) ? [fb] : [], stopRequested: [] });
    if (p === "/memory") { if (req.method === "POST") memory.push(b); return send({ ok: true, items: [] }); }
    if (p.endsWith("/claim")) { fb.status = "reviewing"; return send({ ok: true }); }
    if (p.endsWith("/messages")) { say(b); return send({ ok: true }); }
    if (p.endsWith("/transition")) {
      fb.status = b.to;
      if (b.note !== undefined) fb.adminNote = b.note;
      if (b.fields?.expectedString !== undefined) fb.expectedString = b.fields.expectedString;
      if (b.message) say(b.message);
      return send({ ok: true, feedback: fb });
    }
    if (p === `/feedback/${fb.id}`) return send({ feedback: fb, project, similar: c.similar ?? [] });
    return send({ error: "không có" }, 404);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const cfg = {
    hub: `http://127.0.0.1:${srv.address().port}`, project: project.slug, repo, baseBranch: "main", maxDeliver: "branch",
    build: "npm run build", verify: { mode: "grep-build", dir: "dist" },
    agent: { cmd: "claude", timeoutSec: 900, budgetUsd: Number(arg.budget) }, allowedModels: arg.model ? [arg.model] : [],
    allowedPaths: ["src/", "docs/", "data/"], protectedPaths: [".env"], lockDir: path.join(T, "lock"), logDir: path.join(T, "logs"),
    ...(arg.prompt ? { promptFile: path.resolve(arg.prompt) } : {}),
  };
  if (arg.model) fb.aiModel = arg.model;
  const f = path.join(T, "cfg.json");
  fs.writeFileSync(f, JSON.stringify(cfg));
  const t0 = Date.now();
  const code = await new Promise((r) => spawn(process.execPath, [path.join(HERE, "..", "hub-worker.mjs"), "--config", f], { env: { ...process.env, HUB_KEY: "khoa-gia" }, stdio: "ignore" }).on("close", r));
  srv.close();
  const log = fs.readdirSync(cfg.logDir).filter((x) => x.endsWith(".log")).map((x) => fs.readFileSync(path.join(cfg.logDir, x), "utf8")).join("");
  const branch = git("for-each-ref", "--format=%(refname:short)", "refs/heads/hub").split("\n").filter(Boolean)[0];
  const r = {
    id: c.id, nhom: c.nhom, status: fb.status, code, seconds: Math.round((Date.now() - t0) / 1000), cost: Number(/chi phí ([\d.]+) USD/.exec(log)?.[1] ?? 0), model: /mô hình thật (\S+)\./.exec(log)?.[1] ?? null,
    adminNote: fb.adminNote, messages: sent.map(({ role, kind, body }) => ({ role, kind, body })), memory, diff: branch ? git("diff", `main..${branch}`) : "", mau: c.mau, fb: c.fb, truoc: c.messages ?? [],
  };
  r.loi = machineCheck(c, r);
  fs.writeFileSync(path.join(arg.out, `${c.id}.json`), JSON.stringify(r, null, 1));
  if (!r.cost) fs.writeFileSync(path.join(arg.out, `${c.id}.log`), log);
  fs.rmSync(T, { recursive: true, force: true });
  return r;
}

const rows = [];
for (const c of cases) {
  const r = await runCase(c);
  rows.push(r);
  console.log(`${r.loi.length ? "✗" : "✓"} ${r.id} · ${r.status} · ${r.seconds}s · ${r.cost.toFixed(2)} USD · ${r.model ?? "?"}${r.loi.length ? ` · ${r.loi.join("; ")}` : ""}`);
}
console.log(`${rows.filter((r) => !r.loi.length).length}/${rows.length} đạt phần máy chấm · ${rows.reduce((n, r) => n + r.cost, 0).toFixed(2)} USD`);
