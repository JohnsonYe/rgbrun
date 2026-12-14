import { useState } from "react";
import Dialog from "../components/Modal/Dialog";
import { api } from "../api";
import "./ShiftDialog.css";

const timeZone = "America/Los_Angeles";
const inputTime = new Intl.DateTimeFormat("en-US", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const displayTime = new Intl.DateTimeFormat("en-US", {
  timeZone, month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
});

function wallTime(ms) {
  if (ms == null) return "";
  const parts = Object.fromEntries(inputTime.formatToParts(ms).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// Pacific clock changes can give a wall time zero, one, or two matching instants.
function instants(value) {
  if (!value) return [];
  const utc = Date.parse(value + "Z");
  if (!Number.isFinite(utc)) return [];
  const candidates = window.Temporal?.ZonedDateTime
    ? ["earlier", "later"].map(disambiguation =>
      window.Temporal.ZonedDateTime.from(`${value}[${timeZone}]`, { disambiguation }).epochMilliseconds)
    // Older browsers use the two modern Pacific offsets. Verify both against the actual zone.
    : [utc + 7 * 3600000, utc + 8 * 3600000];
  return [...new Set(candidates)].filter(ms => wallTime(ms) === value);
}

function PunchField({ field, label, initial, required }) {
  const [value, setValue] = useState(wallTime(initial));
  const options = instants(value);
  const previous = options.findIndex(ms => initial >= ms && initial < ms + 60000);
  return (
    <div className="form-group">
      <label htmlFor={field}>{label}</label>
      <input type="datetime-local" id={field} name={field} required={required}
        value={value} onChange={event => setValue(event.target.value)} />
      {options.length === 2 && <>
        <label htmlFor={field + "-fold"}>{label} occurrence</label>
        <select key={value} id={field + "-fold"} name={field + "-fold"} required
          defaultValue={previous === -1 ? "" : String(previous)}>
          <option value="">Choose a time</option>
          <option value="0">First (PDT)</option>
          <option value="1">Second (PST)</option>
        </select>
      </>}
    </div>
  );
}

function readPunch(fields, field, initial) {
  const value = fields.get(field);
  if (!value && initial == null) return null;
  const ms = instants(value)[Number(fields.get(field + "-fold"))];
  if (ms == null) throw new Error("That time does not exist in Pacific time. Choose another time.");
  // Unedited inputs only show minutes. Retain the server's sub-minute precision.
  return initial >= ms && initial < ms + 60000 ? initial : ms;
}

function PunchDetails({ label, evidence, original }) {
  if (!evidence) return null;
  const { ip, userAgent, location } = evidence;
  return (
    <section>
      <h2>{label}</h2>
      <dl>
        <dt>Recorded</dt><dd>{displayTime.format(original)}</dd>
        <dt>Network IP</dt><dd>{ip || "Unavailable"}</dd>
        <dt>Device</dt><dd>{userAgent || "Unavailable"}</dd>
        {location && <>
          <dt>Location</dt><dd>{location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</dd>
          <dt>Distance</dt><dd>{(location.distanceMeters / 1609.344).toFixed(2)} mi from work</dd>
          <dt>Accuracy</dt><dd>±{Math.round(location.accuracy)} m</dd>
        </>}
      </dl>
    </section>
  );
}

export default function ShiftDialog({ person, shift, onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { id, version, lastEdit, email } = shift;
  const open = shift.end == null;

  async function submit(event) {
    event.preventDefault();
    if (busy || !event.currentTarget.reportValidity()) return;
    const fields = new FormData(event.currentTarget);
    try {
      const reason = fields.get("reason").trim();
      if (!reason) throw new Error("Enter a reason for the change.");
      const start = readPunch(fields, "start", shift.start);
      const end = readPunch(fields, "end", shift.end);
      if (end !== null && end <= start) throw new Error("Clock out must be after clock in.");
      if (start === shift.start && end === shift.end) throw new Error("Change a time before saving.");
      setError("");
      setBusy(true);
      await api("/time", {
        method: "PUT", body: JSON.stringify({ email, id, version, start, end, reason }),
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
      return;
    }
    onSaved();
  }

  return (
    <Dialog className="shift-dialog" title="Shift details" busy={busy} onClose={onClose}>
      <div className="shift-identity">
        <div><strong dir="auto">{person.name || email}</strong>{person.name && <span>{email}</span>}</div>
        <span>{open ? "On the clock" : "Completed"}</span>
      </div>
      <form onSubmit={submit} method="post">
        <p className="shift-hint">All times are Pacific.{open && " Leave clock out blank to keep this shift open."}</p>
        <fieldset disabled={busy}>
          <div className="shift-punches">
            <PunchField field="start" label="Clock in" initial={shift.start} required />
            <PunchField field="end" label="Clock out" initial={shift.end} required={!open} />
          </div>
          <div className="form-group">
            <label htmlFor="shift-reason">Reason for change</label>
            <textarea name="reason" id="shift-reason" rows={2} required maxLength={500}
              placeholder="Why does this time need correcting?" />
          </div>
        </fieldset>
        {lastEdit && <div className="shift-edit-note">
          <strong>Last edit</strong> by {lastEdit.by} · {displayTime.format(lastEdit.at)}
          <div>{lastEdit.reason}</div>
        </div>}
        <details>
          <summary>Device and location</summary>
          <PunchDetails label="Clock in" evidence={shift.clockIn} original={shift.originalStart ?? shift.start} />
          <PunchDetails label="Clock out" evidence={shift.clockOut} original={shift.originalEnd ?? shift.end} />
          {!open && !shift.clockOut && <p>Clock out was added by an admin.</p>}
        </details>
        {error && <div role="alert" className="error-banner">{error}</div>}
        <div className="shift-dialog-actions">
          <button className="btn-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        </div>
      </form>
    </Dialog>
  );
}
