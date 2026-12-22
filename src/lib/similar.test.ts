/** Kiểm thử so góp ý tương tự: `npm run test:unit`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { rankSimilar, similarity, SIMILAR_MIN, tokens } from "./similar";

// "câu" trùng chữ không dấu với "(yêu) cầu" nên cũng bị bỏ: chấp nhận, số câu và phần còn lại đủ để so.
test("bỏ dấu, bỏ từ đệm, đ → d", () => {
  assert.deepEqual(tokens("Đáp án của Câu 12 bị SAI"), ["dap", "an", "12", "sai"]);
  assert.deepEqual(tokens(null), []);
});

test("cùng việc nói khác chữ một chút thì nhận ra, việc khác thì không", () => {
  const a = { title: "Không tải được file bài tập", body: "Bấm tải file bài tập thì báo lỗi 500" };
  assert.ok(similarity(a, { title: "Lỗi không tải được file bài tập", body: "Tải file bài tập báo lỗi" }) >= SIMILAR_MIN);
  assert.ok(similarity(a, { title: "Đổi màu nút đăng nhập", body: "Nút hơi chìm so với nền" }) < SIMILAR_MIN);
});

test("trùng mỗi tiêu đề chung chung thì chưa đủ", () => {
  const s = similarity({ title: "Trang chủ", body: "Ảnh bìa quá tối, chữ khó đọc" }, { title: "Trang chủ", body: "Liên kết tới lịch thi dẫn sai địa chỉ của phòng đào tạo" });
  assert.ok(s < 0.75, String(s));
});

test("xếp giống nhất trước, cắt đúng số lượng", () => {
  const pool = Array.from({ length: 9 }, (_, i) => ({ id: i, title: i === 4 ? "Sai đáp án câu 12 đề giữa kỳ" : "Sai đáp án câu 12" }));
  const r = rankSimilar({ title: "Sai đáp án câu 12 đề giữa kỳ" }, pool, 3);
  assert.equal(r.length, 3);
  assert.equal(r[0].id, 4);
});
