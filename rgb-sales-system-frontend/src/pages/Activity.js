import { useEffect, useState } from "react";
import { api } from "../api";
import "./Management.css";

const labels = {
  "schedule.view": "Viewed schedule", "schedule.create": "Created shifts", "schedule.edit": "Edited shift",
  "schedule.email.failed": "Schedule email failed",
  "schedule.request": "Requested a shift change", "schedule.accept": "Accepted a shift change",
  "schedule.decline": "Declined a shift change", "schedule.cancel": "Withdrew a shift request",
  "schedule.claim": "Claimed shift", "schedule.delete": "Removed shift",
  "time.view": "Viewed hours", "time.in": "Clocked in", "time.out": "Clocked out", "time.edit": "Corrected shift",
  "time.remind": "Queued clock-out reminder", "time.reminder.failed": "Clock-out reminder failed",
  login: "Signed in", logout: "Signed out", "password.change": "Set password",
  "user.create": "Created employee", "user.reset": "Reset password", "user.role": "Changed role",
  "user.invite": "Invited staff", "invite.accept": "Accepted invitation", "invite.failed": "Delivery failed",
  "inventory.create": "Added item", "inventory.update": "Edited item", "inventory.delete": "Removed item",
  "inventory.view": "Viewed inventory", "users.view": "Viewed team", "audit.view": "Viewed activity",
  "sales.create": "Recorded sale", "sales.update": "Edited sale", "sales.view": "Viewed sales",
  "party.create": "Booked party", "party.update": "Edited booking", "party.view": "Viewed bookings",
};
const mailTypes = {
  assigned:"Assignment", open:"Open shifts", claimed:"Claim confirmation", removed:"Removal",
  updated:"Time change", requested:"Shift request", accepted:"Acceptance", declined:"Decline", cancelled:"Withdrawal",
};
const timestamp = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "medium",
});
const price = cents => "$" + (cents / 100).toFixed(2);

function Details({ event: { target, details, actor } }) {
  if (details?.kind && mailTypes[details.kind]) return <>{target} · {mailTypes[details.kind]}</>;
  const summary = slot => (slot.email || "Open shift") + " · " + timestamp.format(slot.start) + " – " + timestamp.format(slot.end);
  if (details?.offered) return <>
    <div>{target}</div>
    <div>Offered · {summary(details.offered)}</div>
    {details.other && <div>In return · {summary(details.other)}</div>}
    {details.after?.map(slot => <div key={slot.id}>Assigned · {summary(slot)}</div>)}
  </>;
  if (Array.isArray(details?.after)) {
    return <>
      {details.before && <div>Previous · {summary(details.before)}</div>}
      {details.after.map(slot => <div key={slot.id}>{summary(slot)}</div>)}
    </>;
  }
  if (details?.before && details.after) {
    const times = ({ start, end }) => timestamp.format(start) + " – " + (end ? timestamp.format(end) : "Open");
    return <>{target}<div>{times(details.before)} → {times(details.after)}</div>{details.reason}</>;
  }
  if (details?.items) return details.items.map(line => (
    <div key={line.id || line.name}>
      {line.quantity} × {line.name} at {price(line.unitPriceCents)}
      {line.reason && <> (regular {price(line.priceCents)}) · {line.reason}</>}
    </div>
  ));
  if (details?.name) return <>{details.name} · {details.stock} in stock · {price(details.priceCents)}</>;
  if (details?.role) return <>{target} · {details.role}</>;
  return target === actor ? "—" : target;
}

export default function Activity() {
  const [events, setEvents] = useState([]);
  const [next, setNext] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  async function load(cursor) {
    setBusy(true);
    setError("");
    try {
      const result = await api("/audit" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""));
      setEvents(current => cursor ? [...current, ...result.events] : result.events);
      setNext(result.cursor);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { load(); }, []);

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="title">Activity</h1>
          <p className="subtitle">Staff actions, newest first. Times are Pacific.</p>
        </div>
        <button className="btn-secondary" disabled={busy} onClick={() => load()}>Refresh</button>
      </div>
      {error && <div role="alert" className="error-banner">{error}</div>}
      {events.length > 0 && <div className="sales-table-wrapper staff">
        <table className="sales-table" aria-label="Staff activity">
          <thead><tr><th>Time</th><th>Staff member</th><th>Action</th><th>Details</th></tr></thead>
          <tbody>{events.map(event => <tr key={event.SK}>
            <td><time dateTime={event.at}>{timestamp.format(new Date(event.at))}</time></td>
            <td>{event.actor}</td>
            <td><strong>{labels[event.action] || event.action}</strong></td>
            <td><Details event={event} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <p role="status">{busy ? "Loading activity…" : !events.length && !error && "No activity yet."}</p>
      {next && <button className="btn-secondary" disabled={busy} onClick={() => load(next)}>Load more</button>}
    </>
  );
}
