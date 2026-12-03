/** `npm run test:unit` */
import assert from "node:assert/strict";
import { test } from "node:test";
import { countable, validGaId, validHistatsSid } from "./view-counter";

const LOGIN = "https://hub.example.com/feedbackhub/login";

test("countable: trang đăng nhập sạch thì đếm", () => {
  assert.equal(countable(LOGIN, ""), true);
  assert.equal(countable(LOGIN, "https://hub.example.com/"), true);
});

test("countable: có query, hash, email hay token thì không đếm", () => {
  for (const href of [`${LOGIN}?next=/inbox`, `${LOGIN}#x`, `${LOGIN}/a@b.com`, `${LOGIN}/a%40b.com`, "https://hub.example.com/token/abc"]) {
    assert.equal(countable(href, ""), false, href);
  }
  for (const ref of ["https://x.test/?email=a%40b.com", "https://x.test/?token=abc", "https://x.test/cb?code=abc", "https://x.test/u/a@b.com"]) {
    assert.equal(countable(LOGIN, ref), false, ref);
  }
});

test("mã bộ đếm: chỉ nhận đúng định dạng", () => {
  assert.equal(validHistatsSid("1234567"), "1234567");
  assert.equal(validHistatsSid("1,2"), "");
  assert.equal(validGaId("G-ABC123XYZ"), "G-ABC123XYZ");
  assert.equal(validGaId("G-ABC&x=1"), "");
});
