import { useEffect, useState } from "react";
import { api } from "../api";
import Dialog from "../components/Modal/Dialog";
import { addDays, formatDate, timeRange, weekStart } from "./scheduleCalendar";
import "./ShiftRequests.css";

const shortDay = date => formatDate(date, { weekday:"short", month:"short", day:"numeric" });
const shiftLabel = shift => shortDay(shift.date) + ", " + shift.date.slice(0,4) + " · " + timeRange(shift);
const identity = ({id, version}) => ({id, version});

function ShiftSummary({ label, shift }) {
  return <div className="request-shift">
    <strong>{label}</strong>
    <span>{shiftLabel(shift)}</span>
  </div>;
}

function TradePicker({ current, slot, coworkerId, selected, choose }) {
  const [date, setDate] = useState(slot.date);
  const first = weekStart(date);
  const sameWeek = first === weekStart(slot.date);
  const [week, setWeek] = useState(null);
  useEffect(() => {
    if (sameWeek) return;
    const request = new AbortController();
    api("/schedule?first=" + first, { signal:request.signal }).then(result => {
      if (!request.signal.aborted) setWeek({ ...result, first });
    }).catch(error => {
      if (!request.signal.aborted) setWeek({ first, error:error.message });
    });
    return () => request.abort();
  }, [first, sameWeek]);
  const report = sameWeek ? current : week?.first === first ? week : null;
  const options = report?.slots?.filter(item => item.coworkerId === coworkerId && item.start > report.now);
  return <>
    <label>Week of
      <input type="date" value={date} min="1970-01-07" max="9999-12-20" onChange={e => {
        if (e.target.value && e.target.validity.valid) {
          choose(null);
          if (weekStart(e.target.value) !== first) setWeek(null);
          setDate(e.target.value);
        }
      }} />
    </label>
    <p className="request-hint">{shortDay(first)} – {shortDay(addDays(first,6))} · Pacific time</p>
    {!report ? <p role="status">Loading shifts…</p>
      : report.error ? <p role="alert" className="error-banner">{report.error}</p>
      : options.length ? <label>Shift to trade for
        <select required value={selected?.id || ""} onChange={e => choose(options.find(item => item.id === e.target.value))}>
          <option value="">Choose a shift</option>
          {options.map(item => <option key={item.id} value={item.id}>{shiftLabel(item)}</option>)}
        </select>
      </label> : <p role="status" className="request-hint">No upcoming shifts for this coworker this week. Choose another week or coworker.</p>}
  </>;
}

export function RequestForm({ slot, data, onClose, onSave }) {
  const [trade, setTrade] = useState(false);
  const [coworkerId, setCoworker] = useState("");
  const [other, choose] = useState(null);
  const [busy, setBusy] = useState(false);
  const coworkers = data.coworkers || [];
  const ready = !busy && coworkerId && (!trade || other);

  function submit(event) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    onSave({action:"request", ...identity(slot), coworkerId, ...(trade && {other:identity(other)})});
  }

  return <Dialog title="Request a shift change" className="request-dialog" busy={busy} onClose={onClose}>
    <ShiftSummary label="Your shift · Pacific time" shift={slot} />
    {!coworkers.length ? <p>No coworkers are available to ask. Contact your manager for help.</p>
      : <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend>What do you need?</legend>
          <div className="request-options">
            {[false,true].map(value => <label key={String(value)}>
              <input type="radio" name="kind" checked={trade === value}
                onChange={() => { setTrade(value); choose(null); }} />
              {value ? "Trade shifts" : "Find coverage"}
            </label>)}
          </div>
          <label>Coworker
            <select required value={coworkerId} onChange={e => { setCoworker(e.target.value); choose(null); }}>
              <option value="">Choose a coworker</option>
              {coworkers.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          {trade && coworkerId && <TradePicker current={data} slot={slot} coworkerId={coworkerId}
            selected={other} choose={choose} />}
          {trade && other && <ShiftSummary label="You would take" shift={other} />}
          <p className="request-hint">{trade
            ? "If your coworker accepts, you’ll work their shift and they’ll work yours."
            : "If your coworker accepts, they’ll work this shift for you."} Until then, it’s still yours.</p>
          <div className="request-actions">
            <button className="btn-secondary" type="button" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={!ready}>{busy ? "Sending…" : "Send request"}</button>
          </div>
        </fieldset>
      </form>}
  </Dialog>;
}

export function RequestList({ requests, onClose, onSave }) {
  const [busy, setBusy] = useState(false);
  function respond(action, requestId) {
    if (busy) return;
    setBusy(true);
    onSave({action, requestId});
  }
  return <Dialog title="Shift requests" className="request-dialog" busy={busy} onClose={onClose}>
    {!requests.length ? <p>No pending requests. Select one of your upcoming shifts to ask a coworker for coverage or a trade.</p>
      : <p className="request-hint">All weeks · Pacific time. Accepting updates both schedules immediately.</p>}
    {requests.map(({ id, incoming, name, shift, other }) => (
      <article key={id} className="request-entry">
        <h2>{incoming ? name + " requests" : "You asked " + name + " for"} {other ? "a trade" : "coverage"}</h2>
        <ShiftSummary label={incoming ? "You take" : name + " takes"} shift={shift} />
        {other && <ShiftSummary label={incoming ? name + " takes" : "You take"} shift={other} />}
        <div className="request-actions">
          {incoming ? <>
            <button className="btn-secondary" disabled={busy} onClick={() => respond("decline",id)}>Decline</button>
            <button className="btn-primary" disabled={busy} onClick={() => respond("accept",id)}>Accept</button>
          </> : <button className="btn-secondary" disabled={busy} onClick={() => respond("cancel",id)}>Cancel request</button>}
        </div>
      </article>
    ))}
  </Dialog>;
}
