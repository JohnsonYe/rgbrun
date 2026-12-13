import { useState } from "react";
import { post } from "../api";
import "./SignIn.css";

export default function SignIn({ user, invite, initialError, signedIn, signOut }) {
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(initialError);
  const setup = Boolean(user || invite);
  const title = invite ? "Join the team" : setup ? "Set your password" : "Staff sign in";
  const submitLabel = invite ? "Accept invitation" : setup ? "Save password" : "Sign in";

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const password = values.get("password");
    setBusy(true);
    setError("");
    try {
      const result = setup
        ? await post(invite ? "/accept" : "/password", { token: invite || undefined, newPassword: password })
        : await post("/login", { email: values.get("email").trim(), password });
      signedIn(result);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="arcade">
          <div className="wordmark"><span className="run-mark" aria-hidden="true" />RGB Run</div>
          <div className="tile-floor" aria-hidden="true">
            {Array.from({ length: 81 }, (_, i) => <span key={i} />)}
          </div>
          <p>Sales &amp; inventory</p>
        </div>
        <form className="auth-form" onSubmit={submit} method="post">
          <h1>{title}</h1>
          {setup && <p id="instructions">
            {user && <><strong>{user.email}</strong><br /></>}
            Choose a new password with 12 to 128 characters.
          </p>}
          {!setup && <>
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" required maxLength={254}
              autoComplete="username" spellCheck="false" autoCapitalize="none" />
          </>}
          <label htmlFor="password">{setup ? "New password" : "Password"}</label>
          <div className="password-field">
            <input id="password" name="password" type={visible ? "text" : "password"}
              minLength={setup ? 12 : undefined} maxLength={128} required
              aria-describedby={setup ? "instructions" : undefined}
              autoComplete={setup ? "new-password" : "current-password"} />
            <button type="button" aria-controls="password" onClick={() => setVisible(!visible)}>
              {visible ? "Hide" : "Show"}
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <button className="btn-primary" disabled={busy}>{busy ? "Please wait…" : submitLabel}</button>
          {setup && <button className="quiet" disabled={busy} type="button" onClick={signOut}>
            {invite ? "Back to sign in" : "Sign out"}
          </button>}
        </form>
      </div>
    </main>
  );
}
