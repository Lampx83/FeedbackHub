"use client";

import { useEffect } from "react";
import { countPageView, type CounterIds } from "@/lib/view-counter";

/** Đếm một lượt xem khi trang hiện ra. Không đặt mã nào thì không làm gì. Chỉ dùng ở trang công khai. */
export function ViewCounter({ histatsSid, gaId }: CounterIds) {
  useEffect(() => {
    // Hoãn một nhịp để Strict Mode (chạy effect hai lần khi phát triển) không đếm đôi.
    const t = setTimeout(() => countPageView({ histatsSid, gaId }), 0);
    return () => clearTimeout(t);
  }, [histatsSid, gaId]);

  return histatsSid ? <div hidden><div id="histats_counter" /></div> : null;
}
