import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { z } from "zod";
import { parseTheme } from "./theme";
import { COPY_FEATURES, DEFAULT_WIDGET_FEATURES, matchPath, matchRule, PRESETS, widgetFeatureShape, type PageRule } from "./widget-config";

const features = z.object(widgetFeatureShape).partial();

const PATHS: [string, string, boolean][] = [
  ["/thi", "/thi", true], ["/thi", "/thi/12", true], ["/thi/", "/thi/12", true], ["/thi", "/thi-thu", false],
  ["/", "/", true], ["/", "/thi", false],
  ["/khoa/*/thi", "/khoa/abc/thi/1", true], ["/khoa/*/thi", "/khoa/abc/bai", false], ["/khoa/*", "/khoa", false], ["/khoa/*", "/khoa/", false],
];
const RULES: PageRule[] = [{ path: "/khoa" }, { path: "/khoa/*/thi" }, { path: "/khoa/abc/thi" }, { path: "/" }];

test("matchPath: tiền tố theo đoạn, * là một đoạn, / chỉ là trang chủ", () => {
  for (const [p, path, want] of PATHS) assert.equal(matchPath(p, path), want, `${p} ~ ${path}`);
});

test("matchRule: đường dẫn cụ thể nhất thắng, không phụ thuộc thứ tự", () => {
  for (const rules of [RULES, [...RULES].reverse()]) {
    assert.equal(matchRule(rules, "/khoa/abc/thi")?.path, "/khoa/abc/thi");
    assert.equal(matchRule(rules, "/khoa/xyz/thi")?.path, "/khoa/*/thi");
    assert.equal(matchRule(rules, "/khoa/xyz")?.path, "/khoa");
    assert.equal(matchRule(rules, "/khac"), null);
  }
});

test("widget.js khớp đường dẫn giống hệt bảng điều khiển", () => {
  const src = fs.readFileSync("public/widget.js", "utf8");
  const code = /\/\* <khop-duong-dan> \*\/([\s\S]*?)\/\* <\/khop-duong-dan> \*\//.exec(src)?.[1];
  assert.ok(code, "widget.js còn khối khớp đường dẫn");
  const w = new Function(`${code}; return { matchPath: matchPath, matchRule: matchRule };`)() as { matchPath: typeof matchPath; matchRule: typeof matchRule };
  for (const [p, path, want] of PATHS) assert.equal(w.matchPath(p, path), want, `${p} ~ ${path}`);
  for (const path of ["/", "/khoa/abc/thi", "/khoa/xyz/thi", "/khoa/xyz", "/khac"]) assert.equal(w.matchRule(RULES, path)?.path, matchRule(RULES, path)?.path);
});

test("mẫu dựng sẵn hợp lệ, không đụng phần riêng của từng ứng dụng", () => {
  for (const p of PRESETS) {
    assert.ok(parseTheme(p.theme).ok, p.id);
    assert.ok(features.strict().safeParse(Object.fromEntries(Object.entries(p.features).filter(([k]) => k !== "successCriteria"))).success, p.id);
    for (const k of ["hidePaths", "showPaths", "visibleRoles", "pageRules", "defaultType", "intro"]) assert.ok(!(k in p.features), `${p.id} không đổi ${k}`);
    for (const k of Object.keys(p.features)) assert.ok((COPY_FEATURES as readonly string[]).includes(k), k);
  }
});

test("cấu hình sai bị từ chối", () => {
  assert.ok(features.safeParse(DEFAULT_WIDGET_FEATURES).success);
  assert.ok(!features.safeParse({ typePicker: "radio" }).success);
  assert.ok(!features.safeParse({ showPaths: ["khoa"] }).success);
  assert.ok(!features.safeParse({ pageRules: [{ path: "/a", theme: { primary: "#000" } }] }).success, "chỉ khoá cho phép");
  assert.ok(!features.safeParse({ pageRules: [{ path: "/a" }, { path: "/a/" }] }).success, "trùng đường dẫn");
  assert.ok(!parseTheme({ display: "fullscreen" }).ok);
});
