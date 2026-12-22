"use client";

import { useEffect, useRef, useState } from "react";
import { withBase } from "@/lib/base-path";
import type { Features } from "@/lib/project-config";
import type { Theme } from "@/lib/theme";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/primitives";
import type { ProjectData } from "./types";

const FRAMES = { desktop: { w: 1100, h: 760, label: "Máy tính" }, phone: { w: 390, h: 760, label: "Điện thoại" } } as const;
type Device = keyof typeof FRAMES;

/** Widget thật chạy trong khung với cấu hình nháp (chưa lưu). Không gọi mạng, không gửi gì. */
export function WidgetPreview({ project, theme, features }: { project: ProjectData; theme: Theme; features: Partial<Features> }) {
  const [device, setDevice] = useState<Device>("desktop");
  const [dark, setDark] = useState(false);
  const [guest, setGuest] = useState(false);
  const [large, setLarge] = useState(false);

  const f: Partial<Features> = { ...project.features, ...features };
  delete f.worker;
  delete f.followUp;
  const message = JSON.stringify({
    type: "fh-preview",
    dark,
    anonymous: guest,
    config: {
      slug: project.slug, name: project.name, mode: project.mode, anonymousSubmit: project.anonymousSubmit, types: project.types, research: null, theme,
      features: { ...f, planApproval: !!f.planApproval && project.mode === "execute" },
    },
  });

  const toggles = (
    <div className="flex flex-wrap items-center gap-2">
      {(Object.keys(FRAMES) as Device[]).map((d) => (
        <Button key={d} size="sm" variant={device === d ? "primary" : "secondary"} aria-pressed={device === d} onClick={() => setDevice(d)}>
          {FRAMES[d].label}
        </Button>
      ))}
      <Button size="sm" variant={dark ? "primary" : "secondary"} aria-pressed={dark} onClick={() => setDark((v) => !v)}>
        Nền tối
      </Button>
      {project.anonymousSubmit ? (
        <Button size="sm" variant={guest ? "primary" : "secondary"} aria-pressed={guest} onClick={() => setGuest((v) => !v)}>
          Khách chưa đăng nhập
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Xem trước</h2>
        <Button size="sm" variant="secondary" onClick={() => setLarge(true)}>
          Xem lớn
        </Button>
      </div>
      {toggles}
      {large ? null : <Frame message={message} device={device} />}
      <p className="text-[13px] leading-snug text-muted">Widget thật chạy với cấu hình đang sửa, kể cả phần chưa lưu. Không có gì được gửi đi.</p>
      <Modal open={large} onClose={() => setLarge(false)} title="Xem trước widget" size="xl">
        <div className="space-y-3">
          {toggles}
          <Frame message={message} device={device} />
        </div>
      </Modal>
    </div>
  );
}

/** Khung giữ đúng bề rộng màn hình thật rồi thu nhỏ cho vừa cột, nên widget chọn đúng bố cục máy tính/điện thoại. */
function Frame({ message, device }: { message: string; device: Device }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState(0);
  const [ready, setReady] = useState(false);
  const { w, h, label } = FRAMES[device];
  const scale = width ? Math.min(1, width / w) : 0;
  // Điện thoại: đừng phóng cao hơn khung máy tính để trang không nhảy khi đổi qua lại.
  const fit = device === "phone" ? Math.min(scale, 0.8) : scale;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === "fh-preview-ready") {
        setReady(true);
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => frame.current?.contentWindow?.postMessage(JSON.parse(message), window.location.origin), 120);
    return () => clearTimeout(t);
  }, [ready, message]);

  return (
    <div ref={box} className="flex w-full justify-center">
      <div className="overflow-hidden rounded-lg border border-line" style={{ width: w * fit, height: h * fit }}>
        {width ? (
          <iframe ref={frame} src={withBase("/widget-preview.html")} title={`Xem trước widget trên ${label.toLowerCase()}`} style={{ width: w, height: h, border: 0, transform: `scale(${fit})`, transformOrigin: "0 0" }} />
        ) : null}
      </div>
    </div>
  );
}
