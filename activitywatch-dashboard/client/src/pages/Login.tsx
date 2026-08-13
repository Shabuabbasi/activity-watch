import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { ApiError } from "../lib/api";
import { ErrorBanner } from "../components/ui";
import logo from "../public/sterlings-logo.png";

export function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (user) return <Navigate to={user.role === "admin" ? "/admin" : "/"} replace />;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await login(email, password);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-[var(--color-bg)] p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <img src={logo} alt="Sterlings Works" className="h-11 w-11 shrink-0 rounded-xl object-contain" />
          <div>
            <h1 className="text-xl font-bold">
              Sterlings <span className="text-[var(--color-brand)]">Works</span>
            </h1>
            <p className="text-sm text-[var(--color-muted)]">Enterprise activity monitoring</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="card flex flex-col gap-4 shadow-theme-md">
          <h2 className="text-lg font-semibold">Sign in</h2>
          <ErrorBanner message={error} />
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-[var(--color-muted)]">Email</span>
            <input
              className="input"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-[var(--color-muted)]">Password</span>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <button className="btn-primary mt-2" type="submit" disabled={submitting}>
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
