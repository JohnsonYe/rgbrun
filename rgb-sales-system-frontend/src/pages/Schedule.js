import { useEffect, useState } from "react";
import { api, post } from "../api";
import { canManageStaffing } from "../roles";
import Dialog from "../components/Modal/Dialog";
import SlotEditor from "./SlotEditor";
import { addDays, formatDate, isoDay, timeRange, weekStart } from "./scheduleCalendar";
import "./Schedule.css";

const shortDate = { month: "short", day: "numeric" };
const fullDate = { weekday: "long", month: "long", day: "numeric" };
const minDate = "1970-01-07";
const maxDate = "9999-12-20";

function WeekTools({ date, first, change, refresh }) {
  const end = addDays(first, 6);
  const rangeStart = formatDate(first, first.slice(0,4) === end.slice(0,4) ? shortDate : {...shortDate, year:"numeric"});
  return <div className="week-tools">
    <div className="week-range">
      <button aria-label="Previous week" disabled={first <= minDate} onClick={() => change(addDays(first,-7))}>‹</button>
      <h2 aria-live="polite">{rangeStart} – {formatDate(end, {...shortDate, year:"numeric"})}</h2>
      <button aria-label="Next week" disabled={end >= maxDate} onClick={() => change(addDays(first,7))}>›</button>
    </div>
    <div className="week-jump">
      <button onClick={() => change(isoDay(Date.now()))}>Today</button>
      <input aria-label="Go to date" type="date" min={minDate} max={maxDate} value={date}
        onChange={e => e.target.value && e.target.validity.valid && change(e.target.value)} />
      <button aria-label="Refresh schedule" title="Refresh schedule" onClick={refresh}>↻</button>
    </div>
  </div>;
}

function DayColumn({ day, slots, manage, select, now }) {
  const title = formatDate(day, fullDate);
  return <section className="shift-day" aria-label={title}>
    <h3 aria-current={day === isoDay(now) ? "date" : undefined}>
      {formatDate(day, { weekday:"short" })} <span>{Number(day.slice(-2))}</span>
    </h3>
    <div className="day-list">
      {slots.map(slot => {
        const available = slot.open && slot.start > now;
        const style = "shift-card" + (available ? " vacant" : slot.mine ? " own" : "");
        const body = <>
          <strong>{slot.name}</strong>
          <span>{timeRange(slot)}</span>
          {slot.mine && <small>You</small>}
          {slot.open && <small>{available ? (manage ? "Unassigned" : "Pick up shift") : "Closed"}</small>}
        </>;
        return manage || available
          ? <button className={style} key={slot.id} onClick={() => select({ date:day, slot })}>{body}</button>
          : <div key={slot.id} className={style}>{body}</div>;
      })}
      {manage && day >= minDate && day <= maxDate
        ? <button className="day-add" aria-label={"Add shift on " + title} onClick={() => select({date:day})}>+ Add</button>
        : slots.length === 0 && <span className="day-empty">No shifts</span>}
    </div>
  </section>;
}

function ClaimShift({ slot, onClose, onClaim }) {
  const [busy, setBusy] = useState(false);
  return <Dialog title="Pick up shift" className="claim-dialog" busy={busy} onClose={onClose}>
    <p>{formatDate(slot.date, fullDate)}</p>
    <strong>{timeRange(slot)} · Pacific</strong>
    <div className="claim-actions">
      <button className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn-primary" disabled={busy} onClick={() => {
        setBusy(true);
        onClaim({action:"claim", id:slot.id, version:slot.version});
      }}>{busy ? "Saving…" : "I’ll work this shift"}</button>
    </div>
  </Dialog>;
}

function Comparison({ data, manage, mine }) {
  const rows = new Map();
  function add(entry, group) {
    if (entry.open || ((!manage || mine) && !entry.mine)) return;
    const key = entry.date + "/" + (entry.email || "me");
    if (!rows.has(key)) rows.set(key, { key, name:entry.name, date:entry.date, planned:[], worked:[] });
    rows.get(key)[group].push(entry);
  }
  data.slots.forEach(slot => add(slot, "planned"));
  data.actual.forEach(period => add(period, "worked"));
  if (!rows.size) return null;
  const sorted = [...rows.values()].sort((a,b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return <section className="shift-comparison" aria-labelledby="comparison-title">
    <h2 id="comparison-title">Scheduled vs. actual{!manage || mine ? " · My hours" : ""}</h2>
    <div className="comparison-row comparison-head" aria-hidden="true">
      <span>Staff</span><span>Date</span><span>Scheduled</span><span>Clock in – clock out</span>
    </div>
    {sorted.map(row => <div className="comparison-row" key={row.key}>
      <strong>{row.name}</strong><span>{formatDate(row.date, { ...shortDate, weekday:"short" })}</span>
      <div><small>Scheduled</small>{row.planned.length ? row.planned.map(slot =>
        <span key={slot.id}>{timeRange(slot)}</span>) : "Unscheduled"}</div>
      <div><small>Clock in – clock out</small>{row.worked.length ? row.worked.map(period =>
        <span key={period.start}>{timeRange(period,true)}</span>) : "No punches"}</div>
    </div>)}
  </section>;
}

export default function Schedule({ user }) {
  const manage = canManageStaffing(user.role);
  const [date, setDate] = useState(() => isoDay(Date.now()));
  const [filter, setFilter] = useState("Team");
  const [selection, select] = useState(null);
  const [data, setData] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState(null);
  const first = weekStart(date);
  const refresh = () => setRevision(v => v + 1);
  const change = next => { setDate(next); setMessage(null); };

  useEffect(() => {
    const request = new AbortController();
    setError("");
    setData(null);
    api("/schedule?first=" + first, { signal:request.signal }).then(result => {
      if (!request.signal.aborted) setData(result);
    }).catch(err => { if (!request.signal.aborted) setError(err.message); });
    return () => request.abort();
  }, [first, revision]);

  useEffect(() => {
    if (selection) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [selection]);

  async function save(body) {
    try {
      await post("/schedule", body);
      const count = body.dates?.length;
      const labels = { edit:"Shift updated.", delete:"Shift removed.", claim:"Shift added to your schedule.",
        create:count > 1 ? count + " shifts created." : "Shift created." };
      setMessage({text:labels[body.action]});
      if (count) setDate(body.dates[0]);
      setFilter(body.action === "claim" ? "My shifts" : "Team");
    } catch (err) {
      if (body.action !== "claim") throw err;
      setMessage({text:err.message, failed:true});
    }
    select(null);
    refresh();
  }

  const visible = data?.slots.filter(slot => filter === "Team" ||
    (filter === "My shifts" ? slot.mine : slot.open && slot.start > data.now));
  return <div className="schedule">
    <div className="page-header">
      <div><h1 className="title">Schedule</h1><p className="subtitle">Tustin · Pacific time</p></div>
      {manage && <button className="btn-primary" disabled={!data} onClick={() => select({date})}>
        <span aria-hidden="true">+</span> New shift</button>}
    </div>
    <WeekTools {...{date, first, change, refresh}} />
    {message && <p className={message.failed ? "error-banner" : "shift-success"} role={message.failed ? "alert" : "status"}>{message.text}</p>}
    {error ? <div className="error-banner"><span role="alert">{error}</span> <button className="btn-secondary" onClick={refresh}>Retry</button></div>
      : !data ? <p role="status">Loading schedule…</p> : <>
        <div className="schedule-filters">
          {["Team", "My shifts", "Open shifts"].map(label => <button key={label}
            aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
        </div>
        <div className="shift-week">
          {Array.from({length:7}, (_,index) => {
            const day = addDays(first,index);
            return <DayColumn key={day} day={day} slots={visible.filter(slot => slot.date === day)}
              manage={manage} select={select} now={data.now} />;
          })}
        </div>
        {filter !== "Open shifts" && <Comparison data={data} manage={manage} mine={filter === "My shifts"} />}
      </>}
    {selection && (manage
      ? <SlotEditor {...selection} staff={data.staff} onClose={() => select(null)} onSave={save} />
      : <ClaimShift slot={selection.slot} onClose={() => select(null)} onClaim={save} />)}
  </div>;
}
