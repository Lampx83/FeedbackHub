"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { api } from "@/components/api";
import { Alert, Button, Card, Field, Input, Spinner } from "@/components/ui/primitives";
import { withBase } from "@/lib/base-path";
import { countersLoaded } from "@/lib/view-counter";
import { GoogleButton } from "./GoogleButton";

export function LoginForm({ googleClientId }: { googleClientId?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function enterConsole() {
    // Mã đếm lượt xem của bên thứ ba chỉ được sống ở trang đăng nhập: nạp lại cả trang để bỏ nó trước khi vào bảng điều khiển.
    if (countersLoaded()) {
      window.location.replace(withBase("/"));
      return;
    }
    router.replace("/");
    router.refresh();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api("/api/admin/login", { body: { email: email.trim(), password } });
    if (!r.ok) {
      setError(r.error);
      setBusy(false);
      return;
    }
    enterConsole();
  }

  async function viaGoogle(credential: string) {
    setBusy(true);
    setError(null);
    const r = await api("/api/admin/google", { body: { credential } });
    if (!r.ok) {
      setError(r.error);
      setBusy(false);
      return;
    }
    enterConsole();
  }

  // Google chỉ phục vụ nút trên https hoặc localhost, chỉ trình duyệt mới biết chắc. Lúc dựng trên máy chủ là null (chưa biết):
  // vẫn giữ sẵn chỗ cho nút để khung đăng nhập không xê dịch khi nút hiện ra; chỉ bỏ chỗ khi chắc chắn không dùng được.
  const googleOk = useSyncExternalStore<boolean | null>(
    () => () => {},
    () => window.location.protocol === "https:" || window.location.hostname === "localhost",
    () => null,
  );

  return (
    <Card className="p-5">
      {googleClientId && googleOk !== false ? (
        <div className="mb-4 space-y-4">
          <GoogleButton clientId={googleClientId} enabled={googleOk === true} onCredential={(c) => void viaGoogle(c)} onError={setError} />
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" />
            hoặc dùng email và mật khẩu
            <span className="h-px flex-1 bg-line" />
          </div>
        </div>
      ) : null}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
        </Field>
        <Field label="Mật khẩu">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </Field>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button icon="login" type="submit" className="w-full" disabled={busy || !email || !password}>
          {busy ? <Spinner /> : null}
          Đăng nhập
        </Button>
      </form>
    </Card>
  );
}
