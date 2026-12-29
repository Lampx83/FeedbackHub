"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect } from "react";
import { HOLIDAY_FN } from "@/lib/holiday";

/** Chuyển trang không tải lại: xét lại màu ngày lễ trước khi vẽ. Lần tải đầu do script trong <head> lo (src/lib/holiday.ts). */
export function HolidayPaint() {
  const path = usePathname();
  useLayoutEffect(() => {
    (window as unknown as Record<string, (() => void) | undefined>)[HOLIDAY_FN]?.();
  }, [path]);
  return null;
}
