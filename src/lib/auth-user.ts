import type { Project } from "@prisma/client";
import { SignJWT, decodeJwt, jwtVerify } from "jose";
import { withCors } from "./cors";
import { decrypt } from "./crypto";
import { fail } from "./http";
import { prisma } from "./prisma";

export type HubUser = { uid: string; name: string; role: string | null; email: string | null };

export type UserAuth =
  | { ok: true; project: Project; user: HubUser }
  | { ok: true; project: Project; user: null; anonymous: true }
  | { ok: false; response: ReturnType<typeof fail> };

export const TOKEN_AUDIENCE = "feedback-hub";
/**
 * Token "liên kết thông báo": hub tự ký (bằng khoá của dự án) để trang /notify xác nhận người góp ý khi đăng ký thiết bị.
 * Khác `aud` với token thường nên CHỈ dùng được cho /api/v1/push — không đọc/gửi góp ý được. Sống tối đa 23 giờ.
 */
export const NOTIFY_LINK_AUDIENCE = "feedback-hub-notify";
export const NOTIFY_LINK_TTL_SECONDS = 23 * 3600;

/** Ghi nhận "ứng dụng đã tích hợp": gọi sau khi token đã qua kiểm chữ ký. Chỉ ghi nếu mốc cũ hơn 5 phút. */
function touchWidget(project: Project, req: Request) {
  const prev = project.widgetSeenAt?.getTime() ?? 0;
  let origin = req.headers.get("origin") || "";
  if (!origin) {
    try { origin = new URL(req.headers.get("referer") || "").origin; } catch { origin = ""; }
  }
  origin = origin.slice(0, 200);
  if (Date.now() - prev < 5 * 60_000 && (!origin || origin === project.widgetOrigin)) return;
  void prisma.project
    .update({ where: { id: project.id }, data: { widgetSeenAt: new Date(), ...(origin ? { widgetOrigin: origin } : {}) } })
    .catch(() => {});
}

/**
 * Xác thực người dùng cuối của một ứng dụng. Ứng dụng chủ ký một token ngắn hạn (HS256) bằng
 * khoá của dự án; hub tự tra dự án từ claim `prj` rồi kiểm chữ ký. Không có token thì chỉ cho
 * qua (ẩn danh) khi dự án bật `anonymousSubmit` và gọi kèm header X-Hub-Project.
 */
export async function authenticateUser(req: Request, audience: string = TOKEN_AUDIENCE): Promise<UserAuth> {
  const url = new URL(req.url);
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : url.searchParams.get("t");

  if (token) {
    let slug: string | undefined;
    try {
      slug = decodeJwt(token).prj as string | undefined;
    } catch {
      return { ok: false, response: fail(401, "Token không hợp lệ") };
    }
    if (!slug) return { ok: false, response: fail(401, "Token thiếu claim prj (mã dự án)") };
    const project = await prisma.project.findUnique({ where: { slug } });
    if (!project) return { ok: false, response: fail(401, "Dự án không tồn tại") };
    // Kèm CORS ở phản hồi lỗi: thiếu nó trình duyệt giấu mã 401, widget tưởng "lỗi mạng" và không xin token mới.
    const deny = (error: string) => ({ ok: false as const, response: withCors(req, project.allowedOrigins, fail(401, error)) });
    try {
      const secret = new TextEncoder().encode(decrypt(project.signingSecretEnc));
      const { payload } = await jwtVerify(token, secret, {
        algorithms: ["HS256"],
        audience,
        clockTolerance: 30,
      });
      if (!payload.exp) return deny("Token phải có thời hạn (exp)");
      if (payload.exp - Math.floor(Date.now() / 1000) > 24 * 3600) {
        return deny("Token sống quá lâu (tối đa 24 giờ)");
      }
      const uid = typeof payload.uid === "string" ? payload.uid : "";
      const name = typeof payload.name === "string" ? payload.name : "";
      if (!uid || !name) return deny("Token thiếu uid hoặc name");
      // Chỉ token do ứng dụng chủ ký mới là bằng chứng "widget đã tích hợp"; token liên kết đi từ trang /notify của chính hub (Origin = hub).
      if (audience === TOKEN_AUDIENCE) touchWidget(project, req);
      return {
        ok: true,
        project,
        user: {
          uid: uid.slice(0, 200),
          name: name.slice(0, 120),
          role: typeof payload.role === "string" ? payload.role.slice(0, 60) : null,
          email: typeof payload.email === "string" ? payload.email.slice(0, 200) : null,
        },
      };
    } catch {
      return deny("Chữ ký token không hợp lệ hoặc đã hết hạn");
    }
  }

  const slug = req.headers.get("x-hub-project") || url.searchParams.get("project");
  if (!slug) return { ok: false, response: fail(401, "Thiếu token") };
  const project = await prisma.project.findUnique({ where: { slug } });
  if (!project || !project.anonymousSubmit) return { ok: false, response: fail(401, "Cần đăng nhập để góp ý") };
  return { ok: true, project, user: null, anonymous: true };
}

export const isProjectAdmin = (p: Project, u: HubUser | null) =>
  !!u && !!u.role && p.adminRoles.includes(u.role);

export const canSubmit = (p: Project, u: HubUser | null) =>
  p.submitRoles.length === 0 || (!!u && !!u.role && p.submitRoles.includes(u.role));

/** Cấp token liên kết thông báo cho người đã xác thực (xem NOTIFY_LINK_AUDIENCE). */
export async function mintNotifyLink(project: Project, user: HubUser): Promise<string> {
  const secret = new TextEncoder().encode(decrypt(project.signingSecretEnc));
  return new SignJWT({ prj: project.slug, uid: user.uid, name: user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(NOTIFY_LINK_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${NOTIFY_LINK_TTL_SECONDS}s`)
    .sign(secret);
}

/** Đọc `aud` của token (chưa kiểm chữ ký) chỉ để chọn cách kiểm; việc xác thực thật vẫn do authenticateUser làm. */
export function bearerAudience(req: Request): string | null {
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : new URL(req.url).searchParams.get("t");
  if (!token) return null;
  try {
    const aud = decodeJwt(token).aud;
    return Array.isArray(aud) ? (aud[0] ?? null) : (aud ?? null);
  } catch {
    return null;
  }
}
