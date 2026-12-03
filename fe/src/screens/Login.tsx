import { useState } from "react";
import { api, ApiError, errorText } from "../api.js";

const MESSAGES: Record<string, string> = {
  wrong_password: "Sai mật khẩu.",
  too_many_attempts: "Sai quá 5 lần. Thử lại sau 15 phút.",
  password_not_set: "Chưa đặt mật khẩu: chạy `pnpm --filter be set-password`.",
};

export function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(password);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? (MESSAGES[err.code] ?? errorText(err)) : errorText(err));
      setBusy(false);
    }
  };

  return (
    <main className="page center">
      <form className="surface login" onSubmit={submit}>
        <h1 className="brand-lg">Veyora</h1>
        <label className="field">
          <span>Mật khẩu</span>
          <input
            className="well"
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy || password === ""}>
          {busy ? "Đang vào…" : "Đăng nhập"}
        </button>
      </form>
    </main>
  );
}
