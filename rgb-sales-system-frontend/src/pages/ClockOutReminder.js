import { useId, useState } from "react";
import { post } from "../api";
import Dialog from "../components/Modal/Dialog";
import "./ClockOutReminder.css";

const pacific = { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", timeZoneName: "short" };
const clockIn = new Intl.DateTimeFormat("en-US", { ...pacific, month: "short", day: "numeric" });
const availableAt = new Intl.DateTimeFormat("en-US", pacific);

export function ReminderButton({ punch, now, onClick }) {
  const waiting = punch.remindAfter > now;
  const recipient = useId();
  return <>
    <span id={recipient} hidden>For {punch.name || punch.email}</span>
    <button type="button" className="clock-remind" onClick={onClick} disabled={waiting}
      aria-haspopup="dialog" aria-describedby={recipient}>
      {waiting ? "Remind again at " + availableAt.format(punch.remindAfter) : "Remind to clock out"}
    </button>
  </>;
}

export function EarlierPunch({ punch, now, onClick }) {
  return <div className="earlier-punch">
    <span><strong dir="auto">{punch.name || punch.email}</strong> · Still clocked in since {clockIn.format(punch.start)}</span>
    <ReminderButton punch={punch} now={now} onClick={onClick} />
  </div>;
}

export function ReminderDialog({ punch, onClose, onQueued }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { name, email, id, start } = punch;

  async function send() {
    setBusy(true);
    setError("");
    try {
      const { remindAfter } = await post("/time", { action: "remind", email, id });
      onQueued(remindAfter, "Reminder queued for " + (name || email) + ".");
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return <Dialog title="Send clock-out reminder?" className="remind-dialog" busy={busy} onClose={onClose}>
    <p><strong dir="auto">{name || email}</strong> clocked in on {clockIn.format(start)}.</p>
    <p>We’ll email {email} a reminder to clock out. This won’t change their hours.</p>
    {error && <p role="alert" className="error-banner">{error}</p>}
    <div className="remind-actions">
      <button className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      <button className="btn-primary" disabled={busy} onClick={send}>{busy ? "Sending…" : "Send reminder"}</button>
    </div>
  </Dialog>;
}
