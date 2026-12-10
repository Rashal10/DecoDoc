import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, X } from "lucide-react";
import { apiUrl } from "../../lib/api-base";
import { useAuth } from "../../lib/auth-context";
import { FORGOT_PASSWORD_PATH, googleSignInPath, navigateTo } from "../../lib/auth-nav";
import { MIN_PASSWORD_LENGTH, validateEmail } from "../../lib/password-strength";
import { AuthAlert, AuthDivider, AuthPasswordField, AuthTextField, GoogleButton } from "./AuthFields";

type Mode = "sign-in" | "sign-up";
type Touched = { email: boolean; password: boolean };

type LoginRequiredModalProps = {
  open: boolean;
  onClose: () => void;
};

/** Shown when the free analyses run out. Signing in here resumes the analysis that was blocked. */
export function LoginRequiredModal({ open, onClose }: LoginRequiredModalProps) {
  const { login, register, googleEnabled } = useAuth();
  const [mode, setMode] = useState<Mode>("sign-up");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState<Touched>({ email: false, password: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const isSignUp = mode === "sign-up";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    panelRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  const emailError = touched.email ? validateEmail(email) : "";
  const passwordError = !touched.password
    ? ""
    : isSignUp && password.length < MIN_PASSWORD_LENGTH
      ? `Use at least ${MIN_PASSWORD_LENGTH} characters.`
      : !password
        ? "Enter your password."
        : "";

  const switchMode = (next: Mode) => {
    setMode(next);
    setError("");
    setTouched({ email: false, password: false });
  };

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setTouched({ email: true, password: true });
    if (validateEmail(email) || !password || (isSignUp && password.length < MIN_PASSWORD_LENGTH)) return;

    setBusy(true);
    try {
      if (isSignUp) await register(email.trim(), password);
      else await login(email.trim(), password);
      setPassword("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : isSignUp ? "Sign up failed." : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  }

  const here = `${window.location.pathname}${window.location.search}`;

  return (
    <div
      className="auth-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-required-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="auth-modal-panel" ref={panelRef}>
        <button type="button" className="auth-modal-close" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>

        <div className="mb-4 pr-8">
          <h2 id="login-required-title" className="font-dialogue text-xl font-semibold text-[var(--color-carbon-ink)]">
            {isSignUp ? "Create a free account" : "Sign in to continue"}
          </h2>
          <p className="mt-1 text-sm text-[var(--color-fossil-gray)]">
            You&apos;ve used your 3 free analyses. {isSignUp ? "An account gives you 10 a day." : "Welcome back."} Your
            analysis picks up where it left off.
          </p>
        </div>

        {error ? <AuthAlert>{error}</AuthAlert> : null}

        {googleEnabled ? (
          <>
            <GoogleButton onClick={() => (window.location.href = apiUrl(googleSignInPath(here)))} />
            <AuthDivider>or use email</AuthDivider>
          </>
        ) : null}

        <form className="auth2-form" onSubmit={handleSubmit} noValidate>
          <AuthTextField
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@university.edu"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            error={emailError}
            required
          />
          <AuthPasswordField
            key={mode}
            label="Password"
            name="password"
            autoComplete={isSignUp ? "new-password" : "current-password"}
            placeholder={isSignUp ? `At least ${MIN_PASSWORD_LENGTH} characters` : "Your password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            error={passwordError}
            showStrength={isSignUp}
            required
            labelAside={
              isSignUp ? undefined : (
                <button
                  type="button"
                  className="auth2-link auth2-link--small"
                  onClick={() => {
                    onClose();
                    navigateTo(FORGOT_PASSWORD_PATH);
                  }}
                >
                  Forgot password?
                </button>
              )
            }
          />
          <button type="submit" disabled={busy} className="auth2-submit">
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                {isSignUp ? "Creating account…" : "Signing in…"}
              </>
            ) : isSignUp ? (
              "Create account"
            ) : (
              "Sign in"
            )}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-[var(--color-fossil-gray)]">
          {isSignUp ? "Already have an account? " : "New to DecoDoc? "}
          <button type="button" className="auth2-link" onClick={() => switchMode(isSignUp ? "sign-in" : "sign-up")}>
            {isSignUp ? "Sign in" : "Create a free account"}
          </button>
        </p>
      </div>
    </div>
  );
}
